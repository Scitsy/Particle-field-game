'use strict';
// Rendering invariants that the performance work must keep: the field's pixels follow the documented tone mapping,
// and the pixel pass is skipped only when nothing it depends on has changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./harness.js');

// Count calls to renderField by wrapping it inside the game (render() looks it up by name every frame).
function countRenders(g) {
  g.eval('var __renders = 0; { const orig = renderField; renderField = function () { __renders++; return orig(); }; }');
  return () => g.get('__renders');
}

// The colour of one cell, computed straight from the formula in renderField's comments, in the game's own realm
// so Math and the Uint8 clamping behave identically.
const EXPECT = `(k, phase) => {
  let r = 0, g = 0, b = 0, hh = 0;
  for (const p of particles) {
    if (!p.active) continue;
    const a = p.re[k], c = p.im[k], dd = a * a + c * c;
    if (dd < 1e-13) continue;
    const I = 1 - Math.exp(-Math.sqrt(dd * (1 / DY)) * GAIN);
    hh += I;
    if (phase) {
      const h = ((Math.atan2(c, a) / (2 * Math.PI) + 1) % 1 * 256) | 0;
      r += HUE[h * 3] * I; g += HUE[h * 3 + 1] * I; b += HUE[h * 3 + 2] * I;
    } else {
      const m = I * (0.74 + 0.26 * a / Math.sqrt(dd)), hot = I * I * 70;
      r += p.col[0] * m + hot; g += p.col[1] * m + hot; b += p.col[2] * m + hot;
    }
  }
  return [...Uint8ClampedArray.of(r, g, b, 255), Math.fround(Math.min(1.4, hh))];
}`;

test('field pixels and 3D heights follow the tone mapping, in normal and phase view', () => {
  const g = loadGame({ seed: 9 });
  g.eval(`clearAllNow();
    addWave(particles[0], 90, 60, 0.6, 0.2, 8); addWave(particles[0], 150, 70, -0.5, 0.1, 8);
    addWave(particles[2], 120, 50, 0.1, -0.4, 10, 10, 0, 1); addWave(particles[5], 110, 80, 0, 0, 5);`);
  for (const phase of [false, true]) {
    g.eval(`phaseView = ${phase}; renderField()`);
    const bad = g.eval(`(() => { const want = ${EXPECT}, d = fimg.data, bad = [];
      for (let k = 0; k < N; k += 37) {
        const w = want(k, ${phase}), got = [d[4 * k], d[4 * k + 1], d[4 * k + 2], d[4 * k + 3], Hgt[k]];
        if (got.some((v, i) => v !== w[i])) bad.push({ k, got, w });
      }
      return JSON.stringify(bad.slice(0, 3)); })()`);
    assert.equal(bad, '[]', `phase view ${phase}`);
  }
});

test('the pixel pass is skipped while nothing changes, and redone after anything that changes ψ or the view', () => {
  const g = loadGame({ seed: 3 });
  const renders = countRenders(g);
  g.frames(10);
  assert.equal(renders(), 10, 'running: every frame');
  g.click('#pauseBtn');
  let n = renders();
  g.frames(10);
  assert.ok(renders() - n <= 1, 'paused: at most once to take the checksum');
  const fresh = () => {                              // what a full render gives right now
    const before = Array.from(g.eval('fimg.data.slice()'));
    g.eval('renderField()');
    return [before, Array.from(g.eval('fimg.data.slice()'))];
  };
  const changes = {
    'a step back': () => g.eval('tlStepBack()'),
    'seeking the timeline': () => g.eval('tlSeek(0)'),
    'a click (measurement)': () => { g.pointer('pointerdown', 120, 60); g.pointer('pointerup', 120, 60); },
    'phase view': () => g.key('p'),
    'a throw': () => { g.pointer('pointerdown', 60, 50); g.pointer('pointermove', 100, 50); g.pointer('pointerup', 100, 50); },
    'Observe all': () => g.key(' '),
    'a scene change': () => g.eval('setScene("trap"); paused = true'),
    'Measure energy': () => g.click('#energyBtn'),
    'Clear': () => g.key('c'),
  };
  for (const [name, change] of Object.entries(changes)) {
    n = renders();
    change();
    g.frames(5);
    assert.equal(renders() - n, 1, name);
    const [shown, full] = fresh();
    assert.deepEqual(shown, full, `${name}: the picture on show is up to date`);
    n = renders(); g.frames(3);
    assert.equal(renders(), n, `${name}: then skipped again`);
  }
  // 3D and resizing reuse the same picture
  n = renders();
  g.key('d'); g.frames(3); g.key('d'); g.frames(3);
  assert.equal(renders(), n);
  // an empty scene that keeps running doesn't redraw an empty field either
  g.click('#pauseBtn');
  g.frames(3); n = renders(); g.frames(10);
  assert.equal(renders(), n);
  assert.deepEqual(g.errors(), []);
});

test('a particle that fades out while paused-in-time still disappears from the picture', () => {
  const g = loadGame({ seed: 5 });
  const renders = countRenders(g);
  g.click('#pauseBtn'); g.frames(3);
  g.eval('particles[0].scale(0.1)');                // below the 1.5% that renderField clears
  g.frames(3);
  assert.equal(g.get('particles[0].active'), false);
  assert.ok(renders() >= 2);
  assert.equal(g.eval('fimg.data.every((v, i) => i % 4 === 3 || v === 0)'), true);
});

test('3D: heights come from the tone-mapped field, and walls and materials stand up as low strips', () => {
  for (const size of [{}, { width: 420, height: 860 }]) {
    const g = loadGame({ seed: 2, ...size });
    g.eval(`setScene('stadium'); tool = 'amp'; paint(100, 90, 160, 90); tool = 'gate'; paint(30, 100, 60, 120); tool = 'play';
      view3D = true; layout(); renderField();`);
    const r = JSON.parse(g.eval(`(() => { let bad = 0, walls = 0, mats = 0;
      for (let k = 0; k < N; k += 3) {
        const i = k % NX, j = (k / NX) | 0, h = heightAt(i + 0.5, (j + 0.5) * DY), V = Vwall[k], G = Gwall[k];
        const strip = V >= 3 ? 0.16 : (V > 0 || G !== 0) ? 0.07 : 0;
        if (h !== Math.max(Hgt[k], strip)) bad++;
        if (V >= 3 && h >= 0.16) walls++; else if (strip && h >= 0.07) mats++;
      }
      drawRidges();
      return JSON.stringify({ bad, walls, mats }); })()`));
    assert.equal(r.bad, 0);
    assert.ok(r.walls > 50 && r.mats > 20, JSON.stringify(r));
    assert.equal(g.eval('view3D = false; heightAt(100, 50)'), 0, '2D has no heights');
    assert.deepEqual(g.errors(), []);
  }
});
