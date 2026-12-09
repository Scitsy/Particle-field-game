// Deterministic game harness on top of cdp.mjs (Node built-ins + headless Chrome only).
//
// The page runs with a VIRTUAL CLOCK: requestAnimationFrame callbacks and performance.now() are driven by the test
// (`game.frames(n)`), and Math.random is a seeded generator, so a run is repeatable and does not depend on how fast
// the machine is. Input goes through the real browser input pipeline (CDP Input.dispatchMouseEvent / TouchEvent),
// so the game's own pointer handlers are what gets tested.
//
//   const game = await openGame({ width: 1280, height: 800, file: 'index.html', seed: 1 });
//   await game.eval('gotoLevel(0)'); await game.frames(60); ... await game.close();
import { openBrowser, collectErrors, setViewport, sleep } from './cdp.mjs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ROOT = resolve(import.meta.dirname, '..');

const CLOCK = seed => `(() => {
  let vt = 1000, s = ${seed >>> 0} || 1;
  const q = [];
  performance.now = () => vt;
  window.requestAnimationFrame = cb => { q.push(cb); return q.length; };
  // mulberry32
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  window.__qfTick = (n, ms) => { for (let i = 0; i < n; i++) { vt += ms; const cbs = q.splice(0); for (const cb of cbs) cb(vt); } return vt; };
  window.__qfReseed = v => { s = v >>> 0 || 1; };
})();`;

export async function openGame({ width = 1280, height = 800, mobile = false, dpr = 1, touch = mobile, seed = 1,
  file = 'index.html', hash = '', clock = true, storage = null } = {}) {
  const b = await openBrowser();
  const page = b.page;
  const errors = collectErrors(page);
  await page.send('Page.enable'); await page.send('Runtime.enable'); await page.send('Log.enable');
  await setViewport(page, width, height, { mobile, dpr, touch });
  if (clock) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK(seed) });
  if (storage) {   // pre-seed localStorage before the game script runs (to test saved progress / migration)
    const js = `(() => { try { localStorage.clear(); const s = ${JSON.stringify(storage)}; for (const k in s) localStorage.setItem(k, s[k]); } catch (e) {} })();`;
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: js });
  }
  const url = pathToFileURL(resolve(ROOT, file)).href + (hash ? '#' + hash : '');
  const loaded = page.waitFor('Page.loadEventFired', 20000);
  await page.send('Page.navigate', { url });
  await loaded;
  await sleep(150);
  let touchId = 0;
  const game = {
    page, errors, width, height,
    eval: expr => page.eval(expr),
    async frames(n, ms = 1000 / 60) {   // run n animation frames of virtual time, in chunks so CDP stays responsive
      while (n > 0) { const c = Math.min(n, 30); await page.eval(`__qfTick(${c}, ${ms})`); n -= c; }
    },
    // physical game coordinates -> CSS pixels (uses the game's own transform)
    screen: (x, y) => page.eval(`QF.toScreen(${x}, ${y})`),
    async mouse(type, X, Y, buttons = 1) {
      const t = { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[type];
      await page.send('Input.dispatchMouseEvent', { type: t, x: X, y: Y, button: type === 'move' && !buttons ? 'none' : 'left',
        buttons: type === 'up' ? 0 : buttons, clickCount: type === 'move' ? 0 : 1, pointerType: 'mouse' });
    },
    async touch(type, points) {   // points: [[X, Y], ...] in CSS pixels
      const t = { down: 'touchStart', move: 'touchMove', up: 'touchEnd', cancel: 'touchCancel' }[type];
      await page.send('Input.dispatchTouchEvent', { type: t,
        touchPoints: type === 'up' || type === 'cancel' ? [] : points.map(([x, y], i) => ({ x, y, id: i + touchId, radiusX: 4, radiusY: 4, force: 1 })) });
    },
    // A drag in physical coordinates from A to B, taking `steps` moves and `framesPerStep` frames per move.
    async drag(A, B, { steps = 8, framesPerStep = 0, kind = 'mouse', hold = 0 } = {}) {
      const [X0, Y0] = await game.screen(...A), [X1, Y1] = await game.screen(...B);
      if (kind === 'touch') await game.touch('down', [[X0, Y0]]); else await game.mouse('down', X0, Y0);
      if (hold) await game.frames(hold);
      for (let s = 1; s <= steps; s++) {
        const X = X0 + (X1 - X0) * s / steps, Y = Y0 + (Y1 - Y0) * s / steps;
        if (kind === 'touch') await game.touch('move', [[X, Y]]); else await game.mouse('move', X, Y);
        if (framesPerStep) await game.frames(framesPerStep);
      }
      if (kind === 'touch') { await game.touch('up', []); touchId += 1; } else await game.mouse('up', X1, Y1, 0);
    },
    async tap([x, y], { kind = 'mouse' } = {}) {
      const [X, Y] = await game.screen(x, y);
      if (kind === 'touch') { await game.touch('down', [[X, Y]]); await game.touch('up', []); touchId += 1; }
      else { await game.mouse('down', X, Y); await game.mouse('up', X, Y, 0); }
    },
    async key(key, code = key) {
      const vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27, ' ': 32 }[key] || 0;
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key.length === 1 ? key : undefined, windowsVirtualKeyCode: vk });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    },
    async click(selector) {      // click a DOM element through real input at its centre
      const r = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
        const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      if (!r) throw new Error('no element ' + selector);
      await game.mouse('down', r[0], r[1]); await game.mouse('up', r[0], r[1], 0);
    },
    async shot(path) {
      const { writeFileSync } = await import('node:fs');
      const s = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, Buffer.from(s.data, 'base64'));
    },
    close: () => b.close(),
  };
  return game;
}

export { sleep, join };
