'use strict';
// Other pure logic: timeline bookkeeping, the music sequencer, tempo limits and particle/colour bookkeeping.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./harness.js');

// ---------------------------------------------------------------- timeline
test('timeline snapshots are taken every 20 time units and stay within the memory limits', () => {
  const g = loadGame({ seed: 4 });
  g.eval(`clearAllNow(); for (let c = 0; c < 6; c++) addWave(particles[c], 40 + c * 30, LY / 2, 0, 0.1, 10);`);
  g.eval('tlReset()');
  const SNAP_EVERY = g.get('SNAP_EVERY'), MAX_SNAPS = g.get('MAX_SNAPS'), HISTORY = g.get('HISTORY');
  // run the bookkeeping directly (no physics needed) for a long time
  g.eval(`for (let s = 0; s < 3000; s++) { tl.t += DT; tl.max = tl.t; if (tl.t - tl.lastSnap >= SNAP_EVERY - 1e-6) tlSnap(); }`);
  const snaps = g.eval('tl.snaps.map(s => s.t)');
  assert.ok(snaps.length <= MAX_SNAPS);
  const states = g.eval('tl.snaps.reduce((a, s) => a + s.parts.filter(Boolean).length, 0)');
  assert.ok(states <= 240, `${states} stored states`);
  assert.ok(snaps[0] >= g.get('tl.t') - HISTORY - SNAP_EVERY, 'old history is dropped');
  for (let i = 1; i < snaps.length; i++) assert.ok(Math.abs(snaps[i] - snaps[i - 1] - SNAP_EVERY) < 1e-6);
  // inactive particles are not stored
  g.eval('particles[3].clear(); tlSnap()');
  assert.equal(g.eval('tl.snaps[tl.snaps.length - 1].parts[3]'), null);
});

test('playing on from an earlier moment drops the old future (branching)', () => {
  const g = loadGame({ seed: 4 });
  g.frames(120);
  const tMax = g.get('tl.max');
  g.eval('for (let i = 0; i < 60; i++) tlStepBack()');
  const tBack = g.get('tl.t');
  assert.ok(tBack < tMax - 20);
  g.frames(1);                                          // playing forwards branches
  assert.ok(g.get('tl.max') < tMax, 'the old future is gone');
  assert.equal(g.eval(`tl.snaps.every(s => s.t <= ${tBack} + 1e-6 || s.t > ${tBack} + 1e-6 && s.t <= tl.t + 1e-6)`), true);
});

test('seeking with the timeline slider pauses, lands on the requested time and clamps to the history', () => {
  const g = loadGame({ seed: 4 });
  g.frames(150);
  const lo = g.get('tl.snaps[0].t'), hi = g.get('tl.max');
  const slider = g.$('#timeSlider');
  for (const target of [lo + 13, (lo + hi) / 2, hi - 1, hi + 100, lo - 100]) {
    slider.value = String(target);
    slider.dispatchEvent(new g.window.Event('input', {}));
    assert.equal(g.get('paused'), true);
    g.frames(1);
    const want = Math.round(Math.max(lo, Math.min(hi, target)) / 0.5) * 0.5;
    assert.ok(Math.abs(g.get('tl.t') - want) < 1e-9, `target ${target}: at ${g.get('tl.t')}, wanted ${want}`);
  }
  // after a seek the slider shows the history range
  assert.equal(+slider.min, lo); assert.equal(+slider.max, hi);
});

test('seeking forward from a snapshot gives the same state as having played there', () => {
  const g = loadGame({ seed: 4 });
  g.frames(90);
  const t = g.get('tl.t');
  g.eval('globalThis.__r = Float64Array.from(particles[0].re)');
  g.eval(`tlSeek(tl.snaps[0].t); tlSeek(${t})`);
  const err = g.eval('(() => { let e = 0; for (let k = 0; k < N; k++) e = Math.max(e, Math.abs(particles[0].re[k] - __r[k])); return e; })()');
  assert.ok(err < 1e-5, `deviation ${err} (snapshots are Float32)`);
});

test('rewind and timeline are disabled in the double slit and the entangled pair', () => {
  const g = loadGame();
  for (const [scene, allowed] of [['free', true], ['slit', false], ['tunnel', true], ['trap', true], ['stadium', true], ['pair', false], ['level', true]]) {
    g.eval(`setScene('${scene}')`);
    assert.equal(g.$('#rewindBtn').disabled, !allowed, scene);
    assert.equal(g.$('#timeSlider').disabled, !allowed, scene);
  }
});

test('speed button and [ ] keys cycle and clamp ¼× … 2×', () => {
  const g = loadGame();
  assert.equal(g.$('#speedBtn').textContent, '1×');
  for (const want of ['2×', '¼×', '½×', '1×']) { g.click('#speedBtn'); assert.equal(g.$('#speedBtn').textContent, want); }
  for (let i = 0; i < 5; i++) g.key('[');
  assert.equal(g.$('#speedBtn').textContent, '¼×');
  for (let i = 0; i < 5; i++) g.key(']');
  assert.equal(g.$('#speedBtn').textContent, '2×');
});

// ---------------------------------------------------------------- tempo
test('tempo stays within 60–200 BPM from buttons, keys, presets and code', () => {
  const g = loadGame();
  assert.equal(g.get('BPM'), 128);
  assert.equal(g.$('#tempoBtn').textContent, '128 BPM');
  g.click('#tempoUp'); assert.equal(g.get('BPM'), 130);
  g.click('#tempoDown'); g.click('#tempoDown'); assert.equal(g.get('BPM'), 126);
  for (let i = 0; i < 100; i++) g.key('.');
  assert.equal(g.get('BPM'), 200); assert.equal(g.$('#tempoBtn').textContent, '200 BPM');
  for (let i = 0; i < 100; i++) g.key(',');
  assert.equal(g.get('BPM'), 60);
  for (const [v, want] of [[1000, 200], [-5, 60], [127.6, 128], [NaN, 128]]) {
    g.eval(`setTempo(128); setTempo(${v})`);
    assert.equal(g.get('BPM'), want, `setTempo(${v})`);
  }
  assert.ok(Math.abs(g.get('STEP') - 60 / 128 / 4) < 1e-12, 'a 16th-note step');
  // presets: 90 → 110 → 128 → 140 → 174 → 90
  g.eval('setTempo(60)');
  const seen = [];
  for (let i = 0; i < 6; i++) { g.click('#tempoBtn'); seen.push(g.get('BPM')); }
  assert.deepEqual(seen, [90, 110, 128, 140, 174, 90]);
});

test('changing tempo while playing keeps the position in the bar', () => {
  const g = loadGame({ audio: true });
  g.eval('audioInit()');
  g.eval('AC.currentTime = 10; songT0 = 2');
  const pos = (10 - 2) / g.get('STEP');
  g.eval('setTempo(174)');
  assert.ok(Math.abs((10 - g.get('songT0')) / g.get('STEP') - pos) < 1e-9);
});

// ---------------------------------------------------------------- sequencer
test('sequencer patterns: each instrument has sparse/steady/busy patterns of steps 0–15', () => {
  const g = loadGame();
  const P = g.eval('JSON.stringify(PATTERNS)'), INSTR = g.get('INSTR');
  const patterns = JSON.parse(P);
  assert.deepEqual([...INSTR], ['kick', 'bass', 'snare', 'hat', 'stab', 'lead']);
  for (const name of INSTR) {
    assert.equal(patterns[name].length, 3, name);
    patterns[name].forEach((pat, lvl) => {
      assert.ok(pat.length > 0 && pat.every(s => Number.isInteger(s) && s >= 0 && s < 16), `${name}[${lvl}]`);
      assert.deepEqual(pat, [...pat].sort((a, b) => a - b), `${name}[${lvl}] sorted`);
      assert.equal(new Set(pat).size, pat.length, `${name}[${lvl}] no repeats`);
      if (lvl) assert.ok(pat.length >= patterns[name][lvl - 1].length, `${name}: busier with speed`);
    });
  }
});

test('notes: minor pentatonic degrees, and heading picks one of eight compass notes (right = root)', () => {
  const g = loadGame();
  const deg = d => g.eval(`degSemis(${d})`);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(deg), [0, 3, 5, 7, 10, 12, 15, 17, 19, 22]);
  assert.equal(deg(-1), -2); assert.equal(deg(-5), -12);
  const heading = (vx, vy) => g.eval(`headingDegree({ obs: { vx: ${vx}, vy: ${vy} }, mx: LX / 2, my: LY / 2 })`);
  // physical y points down the screen in landscape, so "up" is −y
  assert.equal(heading(0.3, 0), 0);
  assert.equal(heading(0.3, -0.3), 1);
  assert.equal(heading(0, -0.3), 2);
  assert.equal(heading(-0.3, 0), 4);
  assert.equal(heading(0, 0.3), 6);
  assert.equal(heading(0.3, 0.3), 7);
  assert.equal(heading(0.01, 0.02), 0, 'too slow to have a heading');
});

test('speed picks the rhythm: slow = sparse, medium = steady, fast = busy', () => {
  const g = loadGame();
  const lvl = T => g.eval(`beatChoices({ obs: { T: ${T}, vx: 0.5, vy: 0 }, mx: LX / 2, my: LY / 2, levels: null }, { nref: null }).lvl`);
  assert.equal(lvl(0.5 * 0.3 ** 2), 0);
  assert.equal(lvl(0.5 * 0.7 ** 2), 1);
  assert.equal(lvl(0.5 * 1.2 ** 2), 2);
  assert.equal(lvl(-1), 0, 'negative ⟨T⟩ from round-off is treated as at rest');
});

test('the sequencer schedules every colour on the shared 16-step grid, with finite audio parameters', () => {
  const g = loadGame({ audio: true, seed: 6 });
  g.eval(`clearAllNow(); for (let c = 0; c < 6; c++) { current = c; launch(40 + c * 30, 40, 80 + c * 30, 50); }`);
  g.eval('audioInit()');
  // a colour's sequencer slot resets when its particle leaves the box, so collect the hits as they happen
  const hits = [[], [], [], [], [], []];
  for (let f = 0; f < 240; f++) {
    g.eval('AC.currentTime += 1 / 60');
    g.frames(1);
    JSON.parse(g.eval('JSON.stringify(seq.map(d => d && d.hits || []))')).forEach((h, i) => { for (const t of h) if (!hits[i].includes(t)) hits[i].push(t); });
  }
  const songT0 = g.get('songT0'), STEP = g.get('STEP');
  hits.forEach((h, i) => {
    assert.ok(h.length > 0, `colour ${i} played`);
    for (const t of h) {
      const s = (t - songT0) / STEP;
      assert.ok(Math.abs(s - Math.round(s)) < 1e-6, `colour ${i} hit at step ${s} is on the grid`);
    }
  });
  assert.ok(g.audio.nodes > 50);
  assert.deepEqual(g.errors(), []);
});

test('no sound while paused, with sound off, or in the slit and pair scenes', () => {
  const g = loadGame({ audio: true });
  g.eval('audioInit()');
  const run = () => { const n = g.audio.nodes; for (let f = 0; f < 40; f++) { g.eval('AC.currentTime += 1 / 60'); g.frames(1); } return g.audio.nodes - n; };
  assert.ok(run() > 0, 'playing makes sound');
  g.click('#pauseBtn'); assert.equal(run(), 0, 'paused'); g.click('#pauseBtn');
  g.click('#soundBtn'); g.click('#soundBtn');                          // all → effects → off
  assert.equal(g.$('#soundBtn').textContent, 'Sound: off');
  assert.equal(run(), 0, 'sound off');
  g.click('#soundBtn'); assert.equal(g.$('#soundBtn').textContent, 'Sound: all');
  g.eval('setScene("pair")'); assert.equal(run(), 0, 'pair scene');
});

test('no AudioContext is created before a user gesture', () => {
  const g = loadGame({ audio: true });
  g.frames(60);
  g.eval('setScene("trap"); setTempo(140)');
  g.frames(10);
  assert.equal(g.audio.contexts, 0);
  g.pointer('pointerdown', 100, 50);
  assert.equal(g.audio.contexts, 1);
});

// ---------------------------------------------------------------- colours & particles
test('six colours: swatches and keys 1–6 pick the particle you throw with', () => {
  const g = loadGame();
  assert.equal(g.get('COLORS.length'), 6);
  assert.equal(g.get('particles.length'), 6);
  for (let c = 0; c < 6; c++) {
    g.key(String(c + 1));
    assert.equal(g.get('current'), c);
    assert.ok(g.$(`.sw[data-p="${c}"]`).classList.contains('on'));
    assert.equal(document_on_count(g), 1);
  }
  g.click('.sw[data-p="2"]');
  assert.equal(g.get('current'), 2);
  g.eval('clearAllNow(); launch(50, 50, 90, 50)');
  assert.equal(g.eval('particles.map(p => p.active).join()'), 'false,false,true,false,false,false');
  // in a level only cyan can be picked
  g.eval('gotoLevel(0)'); g.key('4');
  assert.equal(g.get('current'), 0);
});
function document_on_count(g) { return g.document.querySelectorAll('.sw').filter(b => b.classList.contains('on')).length; }

test('throwing onto the same colour superposes; different colours stay separate particles', () => {
  const g = loadGame();
  g.eval('clearAllNow(); current = 0; launch(60, 50, 100, 50); launch(180, 100, 140, 100); current = 1; launch(60, 100, 100, 100)');
  assert.equal(g.get('waveLog.length'), 3);
  assert.ok(Math.abs(g.eval('particles[0].sumSq()') - 1) < 1e-12, 'one particle, normalised');
  assert.ok(Math.abs(g.eval('particles[1].sumSq()') - 1) < 1e-12);
  assert.ok(g.eval('probAt(particles[0], 60, 50)') > 0.05 && g.eval('probAt(particles[0], 180, 100)') > 0.05, 'cyan is in both places');
  assert.ok(g.eval('probAt(particles[1], 180, 100)') < 1e-9);
});

test('bookkeeping is bounded: wave log 200, marks 300, double-slit hits 4000', () => {
  const g = loadGame();
  g.eval('clearAllNow(); for (let i = 0; i < 260; i++) addWave(particles[i % 6], 30 + i % 200, 50, 0.3, 0, 6)');
  assert.equal(g.get('waveLog.length'), 200);
  g.eval('for (let i = 0; i < 400; i++) onDetect(particles[0], 50, 50, false)');
  assert.equal(g.get('marks.length'), 300);
  g.eval('setScene("slit"); for (let i = 0; i < 4100; i++) addHit(i % NY, true)');
  assert.equal(g.get('exp.hits.length'), 4000);
});

test('Clear removes every particle, wave and mark; scene changes reset the experiment state', () => {
  const g = loadGame();
  g.eval('launch(50, 50, 90, 50); onDetect(particles[0], 50, 50, false)');
  g.key('c');
  assert.equal(g.eval('particles.some(p => p.active)'), false);
  assert.equal(g.get('waveLog.length'), 0);
  assert.equal(g.get('marks.length'), 0);
  g.eval('setScene("slit")'); g.frames(200);
  g.eval('setScene("free")');
  assert.equal(g.get('exp.mode'), null);
  assert.equal(g.get('exp.hits.length'), 0);
  assert.equal(g.$('#expGrp').style.display, 'none');
});

test('changing scene or restarting a level while rewinding stops the rewind and un-highlights the button', () => {
  const g = loadGame();
  g.frames(60);
  g.click('#rewindBtn');
  assert.ok(g.$('#rewindBtn').classList.contains('on'));
  g.eval('setScene("trap")');
  assert.equal(g.get('tl.rewinding'), false);
  assert.equal(g.$('#rewindBtn').classList.contains('on'), false, 'scene change');
  g.eval('gotoLevel(4)'); g.frames(60);
  g.click('#rewindBtn'); g.frames(2);
  g.click('#restartBtn');
  assert.equal(g.get('tl.rewinding'), false);
  assert.equal(g.$('#rewindBtn').classList.contains('on'), false, 'restart');
});

test('a click, a throw, Observe all or a drawing stroke during a rewind stops it and un-highlights Rewind', () => {
  const actions = {
    click: g => { g.pointer('pointerdown', 100, 50); g.pointer('pointerup', 100, 50); },
    throw: g => { g.pointer('pointerdown', 60, 50); g.pointer('pointermove', 90, 55); g.pointer('pointerup', 90, 55); },
    observe: g => g.click('#observeBtn'),
    space: g => g.key(' '),
    clear: g => g.key('c'),
    draw: g => { g.eval('setTool("wall")'); g.pointer('pointerdown', 60, 40); g.pointer('pointermove', 90, 40); g.pointer('pointerup', 90, 40); },
  };
  for (const [name, act] of Object.entries(actions)) {
    const g = loadGame();
    g.frames(90);
    g.click('#rewindBtn'); g.frames(3);
    assert.equal(g.get('tl.rewinding'), true, name);
    act(g);
    assert.equal(g.get('tl.rewinding'), false, name);
    assert.equal(g.$('#rewindBtn').classList.contains('on'), false, `${name}: button still lit`);
    g.frames(3);
    assert.ok(g.get('tl.t') >= g.get('tl.max') - 1e-6, `${name}: time runs forwards again`);
    assert.deepEqual(g.errors(), [], name);
  }
});

test('holding a key down toggles or acts once; only tempo and speed keys repeat', () => {
  const g = loadGame();
  g.frames(60);
  // one press and five repeats: if repeats counted, a toggle would flip six times and end where it started
  const hold = (key, n = 5) => { g.key(key); for (let i = 0; i < n; i++) g.key(key, { repeat: true }); };
  const toggles = { d: 'view3D', p: 'phaseView', k: 'paused', n: 'showMeter', v: 'spin', g: 'forces' };
  for (const [key, name] of Object.entries(toggles)) {
    const before = g.get(name);
    hold(key);
    assert.notEqual(g.get(name), before, `${key} toggles ${name}`);
    g.key(key);                                   // a second, separate press toggles it again
    if (key !== 'v' && key !== 'g') assert.equal(g.get(name), before, `${key} toggles back`);
  }
  hold('h');
  assert.ok(g.$('#help').classList.contains('show'), 'help stays open while H is held');
  g.key('Escape');
  // Space observes once: the history gets one before/after pair, not one per repeat
  g.eval('paused = false'); g.frames(30);
  const snaps = g.get('tl.snaps.length'), marks = g.get('marks.length');
  hold(' ', 10);
  assert.equal(g.get('marks.length'), marks + 1);
  assert.ok(g.get('tl.snaps.length') <= snaps + 2);
  // a held Space still doesn't scroll the page
  assert.equal(g.key(' ', { repeat: true }).defaultPrevented, true);
  // tempo and speed keys do repeat
  const bpm = g.get('BPM');
  hold(',', 4);
  assert.equal(g.get('BPM'), bpm - 10);
  g.eval('speedIdx = 0; syncButtons()');
  hold(']', 3);
  assert.equal(g.get('speedIdx'), 3);
  assert.deepEqual(g.errors(), []);
});

test('a drawing stroke restarts the history when it ends, also when the browser cancels it', () => {
  for (const end of ['pointerup', 'pointercancel']) {
    const g = loadGame();
    g.frames(90);
    assert.ok(g.get('tl.snaps.length') > 1);
    g.eval('setTool("wall")');
    g.pointer('pointerdown', 60, 40); g.pointer('pointermove', 90, 40);
    assert.equal(g.get('painting') !== null, true);
    g.pointer(end, 90, 40);
    assert.equal(g.get('painting'), null, end);
    assert.equal(g.get('tl.snaps.length'), 1, `${end}: history starts again with the new walls`);
    assert.equal(g.get('tl.max'), g.get('tl.t'));
  }
});

// ---------------------------------------------------------------- microphone
function fakeMic(g) {
  const log = { calls: 0, stopped: 0, resolve: [] };
  g.window.navigator.mediaDevices = {
    getUserMedia() {
      log.calls++;
      return new Promise(res => log.resolve.push(() => res({ getTracks: () => [{ stop() { log.stopped++; } }] })));
    },
  };
  return log;
}
test('the mic opens one stream even if toggled again while the permission prompt is up, and stops it when turned off', async () => {
  const g = loadGame({ audio: true });
  const log = fakeMic(g);
  g.click('#micBtn'); g.key('m');                         // second press while the prompt is still open
  assert.equal(log.calls, 1);
  log.resolve.forEach(r => r());
  await new Promise(r => setImmediate(r));
  assert.equal(g.eval('!!mic'), true);
  assert.ok(g.$('#micBtn').classList.contains('on'));
  g.frames(5);
  g.click('#micBtn');
  assert.equal(g.eval('!!mic'), false);
  assert.equal(log.stopped, 1);
  assert.deepEqual(g.errors(), []);
});
test('if the mic stream cannot be used it is stopped, and a refusal just shows a message', async () => {
  const g = loadGame();                                    // no AudioContext: createMediaStreamSource fails
  const log = fakeMic(g);
  g.click('#micBtn');
  log.resolve.forEach(r => r());
  await new Promise(r => setImmediate(r));
  assert.equal(g.eval('!!mic'), false);
  assert.equal(log.stopped, 1, 'the unused stream is stopped');
  assert.match(g.$('#toast').textContent, /Microphone unavailable/);
  const h = loadGame({ audio: true });
  h.window.navigator.mediaDevices = { getUserMedia: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) };
  h.click('#micBtn');
  await new Promise(r => setImmediate(r));
  assert.match(h.$('#toast').textContent, /Microphone unavailable/);
  h.click('#micBtn');                                      // and it can be tried again
  await new Promise(r => setImmediate(r));
  assert.equal(h.eval('micPending'), false);
});
