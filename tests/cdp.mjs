// Minimal Chrome DevTools Protocol driver using only Node built-ins (Node 22+ has a global WebSocket).
// Starts headless Chrome on a free port with a throwaway profile, opens one page and lets you send commands.
//   const b = await openBrowser(); const page = b.page;
//   await page.send('Page.navigate', { url }); ... await b.close();
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_PATHS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function openBrowser({ port = 9300 + Math.floor(Math.random() * 500) } = {}) {
  const exe = CHROME_PATHS.find(p => existsSync(p));
  if (!exe) throw new Error('No Chrome/Edge found; set CHROME=/path/to/chrome');
  const profile = mkdtempSync(join(tmpdir(), 'qf-cdp-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let n = 0; n < 100 && !targets; n++) {
    await sleep(100);
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { /* not up yet */ }
  }
  if (!targets) { proc.kill(); throw new Error('Chrome did not start'); }
  const target = targets.find(t => t.type === 'page');
  const page = await connect(target.webSocketDebuggerUrl);
  return {
    page,
    async close() {
      try { page.ws.close(); } catch { /* ignore */ }
      proc.kill();
      await sleep(300);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
    },
  };
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0; const pending = new Map(), listeners = [];
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      } else if (msg.method) for (const l of listeners) l(msg.method, msg.params);
    };
    ws.onerror = reject;
    ws.onopen = () => resolve({
      ws,
      send(method, params = {}) {
        return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
      },
      on(fn) { listeners.push(fn); },
      waitFor(method, timeout = 10000) {
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('timeout waiting for ' + method)), timeout);
          listeners.push((m, p) => { if (m === method) { clearTimeout(t); res(p); } });
        });
      },
      async eval(expr) {
        const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
        return r.result.value;
      },
    });
  });
}

// Collects console errors, warnings and uncaught exceptions from a page.
export function collectErrors(page) {
  const errors = [];
  page.on((method, p) => {
    if (method === 'Runtime.exceptionThrown') errors.push('exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    else if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning' || p.type === 'assert'))
      errors.push(`console.${p.type}: ` + p.args.map(a => a.value ?? a.description ?? '').join(' '));
    else if (method === 'Log.entryAdded' && (p.entry.level === 'error')) errors.push('log: ' + p.entry.text);
  });
  return errors;
}

export async function setViewport(page, width, height, { mobile = false, dpr = 1, touch = mobile } = {}) {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile,
    screenOrientation: width >= height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
  await page.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
}

export { sleep };
