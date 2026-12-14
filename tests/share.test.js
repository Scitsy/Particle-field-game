'use strict';
// v5 share codes and links: round trips, URL safety, backward compatibility and malformed input.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadGame, mulberry32 } = require('./harness.js');

// Codes made by the game as released on main (v1.0), with what they decoded to there.
const FIXTURES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'share-codes-v5-main.json'), 'utf8'));

// Summary of a decoded setup, in the same shape as the fixtures (positions as fractions of the box).
function summary(g, code) {
  return JSON.parse(g.eval(`(() => { const d = decodeSetup(${JSON.stringify(code)}); const c = {};
    for (let k = 0; k < N; k++) { const v = Number.isNaN(d.walls[k]) ? 'same' : d.walls[k] + '/' + d.gains[k]; c[v] = (c[v] || 0) + 1; }
    return JSON.stringify({ scene: d.scene, forces: d.forces, tempo: d.tempo, cells: c,
      waves: d.waves.map(w => ({ p: w.p, m: w.m, fx: +(w.x / LX).toFixed(5), fy: +(w.y / LY).toFixed(5), kx: w.kx, ky: w.ky, sx: w.sx, sy: w.sy })) }); })()`));
}
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));

// The game's material classes, as the share code stores them.
const CELL_CLASSES = `(V, G) => G > 0 ? 'absorb' : G < 0 ? 'amp' : V <= 0 ? 'empty' : V >= 3 ? 'wall' : V < 0.5 ? 'gate' : 'barrier'`;
const wallClasses = g => g.eval(`(() => { const q = ${CELL_CLASSES}; return Array.from(Vwall, (v, k) => q(v, Gwall[k])).join(''); })()`);

// A busy scene: every material, throws of several colours with spin, forces and a tempo.
const BUSY = `setScene('tunnel'); setTempo(174); forces = 1;
  tool = 'wall'; paint(40, 30, 90, 30); tool = 'gate'; paint(60, 100, 60, 140);
  tool = 'absorb'; paint(200, 20, 220, 40); tool = 'amp'; paint(180, 120, 230, 120);
  tool = 'erase'; paint(128, 0, 128, LY); tool = 'play';
  current = 2; spin = 1; launch(50, 80, 90, 70); current = 5; spin = -1; launch(200, 40, 150, 90); spin = 0;
  current = 0; launch(30, 30, 31, 31);`;

test('codes made on main still decode to exactly the same setup (landscape and portrait screens)', () => {
  for (const size of [{}, { width: 400, height: 860 }, { width: 1920, height: 1080 }]) {
    const g = loadGame(size);
    for (const f of FIXTURES) {
      const got = summary(g, f.code);
      assert.deepEqual(pick(got, ['scene', 'forces', 'tempo', 'cells']), pick(f.expect, ['scene', 'forces', 'tempo', 'cells']), f.name);
      assert.equal(got.waves.length, f.expect.waves.length, f.name);
      got.waves.forEach((w, n) => {
        const e = f.expect.waves[n];
        assert.deepEqual(pick(w, ['p', 'm', 'kx', 'ky', 'sx', 'sy']), pick(e, ['p', 'm', 'kx', 'ky', 'sx', 'sy']), `${f.name} wave ${n}`);
        assert.ok(Math.abs(w.fx - e.fx) < 2e-5 && Math.abs(w.fy - e.fy) < 2e-5, `${f.name} wave ${n} position`);
      });
    }
  }
});

test('codes made on main load into the game and re-encode to the same code', () => {
  const g = loadGame();
  for (const f of FIXTURES) {
    g.eval(`(() => { const d = decodeSetup(${JSON.stringify(f.code)}); setScene(d.scene, d); })()`);
    assert.equal(g.get('scene'), f.expect.scene, f.name);
    assert.equal(g.get('BPM'), f.expect.tempo, f.name);
    const again = g.eval('encodeSetup()');
    if (f.expect.scene === 'level') {
      // codes now end with the level number; everything before it is unchanged
      assert.deepEqual(bytesOf(again), [...bytesOf(f.code), 0], f.name);
    } else assert.equal(again, f.code, f.name);
  }
  assert.deepEqual(g.errors(), []);
});
const bytesOf = code => [...Buffer.from(code.slice(1), 'base64url')];
const codeOf = bytes => 'q' + Buffer.from(bytes).toString('base64url');

test('challenge-level codes remember which level, and older level codes keep the open level', () => {
  for (let i = 0; i < 12; i++) {
    const a = loadGame();
    a.eval(`gotoLevel(${i})`);
    if (a.eval('!!LV().pad')) a.eval('launch(0, 0, 40, 3)');
    const code = a.eval('encodeSetup()');
    assert.equal(bytesOf(code).at(-1), i, `level ${i + 1}: last byte`);
    const b = loadGame();
    b.eval('gotoLevel(2)');                                   // the receiver has some other level open
    b.eval(`(() => { const d = decodeSetup(${JSON.stringify(code)}); setScene(d.scene, d); })()`);
    assert.equal(b.get('level.idx'), i, `level ${i + 1}`);
    assert.equal(wallClasses(b), wallClasses(a), `level ${i + 1}: walls`);
    assert.equal(b.eval('encodeSetup()'), code, `level ${i + 1}: same code again`);
    assert.match(b.$('#hint').textContent, new RegExp(`^${i + 1}\\. `));
    // without the trailing byte (as main made them) the code still decodes and keeps whatever level is open
    const old = codeOf(bytesOf(code).slice(0, -1));
    assert.equal(b.eval(`decodeSetup(${JSON.stringify(old)}).level`), null);
    b.eval(`gotoLevel(4); (() => { const d = decodeSetup(${JSON.stringify(old)}); setScene(d.scene, d); })()`);
    assert.equal(b.get('level.idx'), 4);
  }
  // other scenes have no level byte, and a bigger level number (from a newer app with more levels) is clamped to the last
  const g = loadGame();
  assert.equal(g.eval('decodeSetup(encodeSetup()).level'), null);
  g.eval('gotoLevel(1)');
  const big = codeOf([...bytesOf(g.eval('encodeSetup()')).slice(0, -1), 40]);
  g.eval(`(() => { const d = decodeSetup(${JSON.stringify(big)}); setScene(d.scene, d); })()`);
  assert.equal(g.get('level.idx'), 11);
  assert.deepEqual(g.errors(), []);
});

test('a level code rebuilds only the last throw, as seen on screen (each throw is a fresh attempt)', () => {
  const a = loadGame();
  a.eval('gotoLevel(1); launch(0, 0, 40, 0); launch(0, 0, 40, 9); launch(0, 0, 40, -6)');
  assert.equal(a.get('level.throws'), 3);
  assert.equal(a.get('waveLog.length'), 1);
  const b = loadGame();
  b.eval(`(() => { const d = decodeSetup(${JSON.stringify(a.eval('encodeSetup()'))}); setScene(d.scene, d); })()`);
  const diff = b.eval(`(() => { const p = particles[0], A = ${JSON.stringify(Array.from(a.eval('Array.from(particles[0].re)')))}; let e = 0; for (let k = 0; k < N; k++) e = Math.max(e, Math.abs(p.re[k] - A[k])); return e; })()`);
  assert.ok(diff < 1e-3, `rebuilt wave differs by ${diff}`);
  // Restart forgets the throws too
  a.click('#restartBtn');
  assert.equal(a.get('waveLog.length'), 0);
});

test('round trip: encode a scene in one game, rebuild it in another, get the same walls, waves, forces and tempo', () => {
  const scenes = [
    ['free, as loaded', ''],
    ['every material and spin', BUSY],
    ['trap, 60 BPM, pull', `setScene('trap'); setTempo(60); forces = 2;`],
    ['stadium, 200 BPM, holes', `setScene('stadium'); setTempo(200); tool = 'erase'; paint(LX * 0.7, LY / 2, LX, LY / 2); tool = 'play';`],
    ['double slit, amplifier on one slit', `setScene('slit'); tool = 'amp'; paint(exp.Xb - 6, exp.slitY[0], exp.Xb + 8, exp.slitY[0]); tool = 'play';`],
    ['six colours', `clearAllNow(); for (let c = 0; c < 6; c++) { current = c; spin = c % 3 - 1; launch(20 + c * 35, 30 + c * 15, 50 + c * 35, 35 + c * 15); }`],
  ];
  for (const [name, script] of scenes) {
    const a = loadGame({ seed: 1 });
    a.eval(script);
    const code = a.eval('encodeSetup()');
    const b = loadGame({ seed: 2 });
    b.eval(`(() => { const d = decodeSetup(${JSON.stringify(code)}); setScene(d.scene, d); })()`);
    assert.equal(b.get('scene'), a.get('scene'), name);
    assert.equal(b.get('forces'), a.get('forces'), name);
    assert.equal(b.get('BPM'), a.get('BPM'), name);
    assert.equal(wallClasses(b), wallClasses(a), `${name}: walls`);
    const wa = JSON.parse(a.eval('JSON.stringify(waveLog.slice(-60))')), wb = JSON.parse(b.eval('JSON.stringify(waveLog)'));
    assert.equal(wb.length, wa.length, `${name}: wave count`);
    const LX = a.get('LX'), LY = a.get('LY');
    wa.forEach((w, n) => {
      const v = wb[n];
      assert.equal(v.p, w.p); assert.equal(v.m, w.m);
      assert.ok(Math.abs(v.x - w.x) <= LX / 65535 && Math.abs(v.y - w.y) <= LY / 65535, `${name} wave ${n} position`);
      assert.ok(Math.abs(v.kx - w.kx) <= 0.5e-4 + 1e-12 && Math.abs(v.ky - w.ky) <= 0.5e-4 + 1e-12, `${name} wave ${n} momentum`);
      assert.ok(Math.abs(v.sx - w.sx) <= 0.05 + 1e-12 && Math.abs(v.sy - w.sy) <= 0.05 + 1e-12, `${name} wave ${n} width`);
    });
    assert.equal(b.eval('encodeSetup()'), code, `${name}: encoding the rebuilt scene gives the same code`);
    assert.deepEqual(b.errors(), [], name);
  }
});

test('codes and links are URL-safe and links decode too', () => {
  const g = loadGame({ protocol: 'https:', hostname: 'example.org' });
  g.eval(BUSY);
  const code = g.eval('encodeSetup()');
  assert.match(code, /^q[A-Za-z0-9_-]+$/);
  assert.equal(encodeURIComponent(code), code);
  assert.equal(g.get('SHARE_BASE'), 'https://scitsy.itch.io/quantum-field');
  for (const link of [`${g.get('SHARE_BASE')}#${code}`, `https://example.org/qf/index.html#${code}`, `  ${code}  `]) {
    assert.deepEqual(summary(g, link), summary(g, code));
  }
  // file:// pages have no link to share, so the Copy link button is hidden
  const local = loadGame();
  assert.equal(local.get('SHARE_BASE'), '');
  local.click('#shareBtn');
  assert.equal(local.$('#copyLink').style.display, 'none');
  // localhost shares links to itself
  const dev = loadGame({ protocol: 'http:', hostname: 'localhost' });
  assert.equal(dev.get('SHARE_BASE'), 'http://localhost/index.html');
});

test('Copy link and Copy code can be pressed in any order and any number of times', () => {
  const g = loadGame({ protocol: 'https:', hostname: 'example.org' });
  const copied = [];
  g.window.navigator.clipboard.writeText = t => { copied.push(t); return Promise.resolve(); };
  g.eval(BUSY);
  g.click('#shareBtn');
  const code = g.$('#shareCode').value, link = `${g.get('SHARE_BASE')}#${code}`;
  for (const id of ['#copyLink', '#copyLink', '#copyCode', '#copyLink', '#copyCode', '#copyCode']) g.click(id);
  assert.deepEqual(copied, [link, link, code, link, code, code]);
  assert.equal(g.$('#shareCode').value, code);
  // and the link really opens the setup (it used to become base#base#q… after a second press)
  g.click('#copyLink');
  const b = loadGame({ hash: '#' + copied.at(-1).split('#').slice(1).join('#') });
  assert.equal(b.get('scene'), 'tunnel');
  assert.equal(b.get('BPM'), 174);
});

test('a #q… link in the address opens that setup on load', () => {
  const a = loadGame();
  a.eval(`setScene('trap'); setTempo(140); forces = 2;`);
  const code = a.eval('encodeSetup()');
  const b = loadGame({ hash: '#' + code });
  assert.equal(b.get('scene'), 'trap');
  assert.equal(b.get('BPM'), 140);
  assert.equal(b.get('forces'), 2);
  b.flushTimers();
  assert.equal(b.$('#toast').textContent, 'Shared setup loaded');
  // a broken link falls back to free space and says why
  const c = loadGame({ hash: '#qBQ' });
  assert.equal(c.get('scene'), 'free');
  c.flushTimers();
  assert.match(c.$('#toast').textContent, /cut off/);
  assert.deepEqual(c.errors(), []);
});

test('pasting another link into the same tab (only the #fragment changes) opens it too', () => {
  const a = loadGame();
  a.eval(`setScene('stadium'); setTempo(90);`);
  const code = a.eval('encodeSetup()');
  const b = loadGame();
  assert.equal(b.get('scene'), 'free');
  b.window.location.hash = '#' + code;
  b.window._dispatchWindow(new b.window.Event('hashchange'));
  assert.equal(b.get('scene'), 'stadium');
  assert.equal(b.get('BPM'), 90);
  b.flushTimers();
  assert.equal(b.$('#toast').textContent, 'Shared setup loaded');
  // a damaged one leaves the scene alone and says why; other fragments are ignored
  b.window.location.hash = '#qA';
  b.window._dispatchWindow(new b.window.Event('hashchange'));
  b.flushTimers();
  assert.equal(b.get('scene'), 'stadium');
  assert.match(b.$('#toast').textContent, /damaged/);
  b.window.location.hash = '#about';
  b.window._dispatchWindow(new b.window.Event('hashchange'));
  assert.equal(b.get('scene'), 'stadium');
  assert.deepEqual(b.errors(), []);
});

test("codes that are not valid base64 get the same friendly message, not the browser's", () => {
  const g = loadGame();
  for (const c of ['qA', 'qAAAAA', 'q-']) assert.throws(() => g.eval(`decodeSetup(${JSON.stringify(c)})`), /damaged/, c);
});

test('older code versions (v2, v3, v4) still decode', () => {
  const g = loadGame();
  const enc = bytes => 'q' + Buffer.from(bytes).toString('base64url');
  const u16 = v => [v & 255, v >> 8];
  // one run covering the whole grid ("unchanged"), one wave
  const runs = [1, 3, 0x80, 0x80, 0x02];                      // 1 run: code 3, length 32768 as a varint
  const wave = pm => [1, pm, ...u16(32768), ...u16(16384), ...u16(32768 + 9000), ...u16(32768 - 1000), 60, 60];
  // v4: six colours (3 bits for the colour), no tempo byte
  let d = summary(g, enc([4, 3, 2, ...runs, ...wave(5 | ((1 + 4) << 3))]));
  assert.equal(d.scene, 'trap'); assert.equal(d.forces, 2); assert.equal(d.tempo, null);
  assert.deepEqual(pick(d.waves[0], ['p', 'm', 'kx', 'ky', 'sx', 'sy']), { p: 5, m: 1, kx: 0.9, ky: -0.1, sx: 6, sy: 6 });
  // v3 and v2: four colours (2 bits for the colour)
  for (const ver of [3, 2]) {
    d = summary(g, enc([ver, 0, 1, ...runs, ...wave(3 | ((-1 + 4) << 2))]));
    assert.equal(d.scene, 'free'); assert.equal(d.forces, 1); assert.equal(d.tempo, null);
    assert.equal(d.waves[0].p, 3); assert.equal(d.waves[0].m, -1);
    assert.ok(Math.abs(d.waves[0].fx - 0.5) < 1e-4 && Math.abs(d.waves[0].fy - 0.25) < 1e-4);
  }
  // loading a v4 code keeps the current tempo
  g.eval('setTempo(100)');
  g.eval(`(() => { const d = decodeSetup(${JSON.stringify(enc([4, 0, 0, ...runs, 0]))}); setScene(d.scene, d); })()`);
  assert.equal(g.get('BPM'), 100);
  // versions the app doesn't know
  for (const ver of [0, 1, 9, 255]) assert.throws(() => g.eval(`decodeSetup(${JSON.stringify(enc([ver, 0, 0, 0, 0, 0]))})`), /different version/);
});

test('malformed codes are rejected with a readable message, never an uncaught error', () => {
  const g = loadGame();
  g.eval(BUSY);
  const good = g.eval('encodeSetup()');
  const bad = ['', '   ', 'hello', 'q', 'Q' + good.slice(1), good.replace(/^q/, 'x'), 'q!!!', 'q===', `${good} extra words`, 'https://scitsy.itch.io/quantum-field#',
    'qBQ', 'qBQAA', 'qBR', 'qBQcA', 'q€uro', 'q😀', 'qＡＢＣ'];
  // every truncation of a real code
  for (let n = 1; n < good.length; n += Math.max(1, (good.length / 40) | 0)) bad.push(good.slice(0, n));
  for (const text of bad) {
    let err = null;
    try { g.eval(`decodeSetup(${JSON.stringify(text)})`); } catch (e) { err = e; }
    if (err === null) continue;                    // some prefixes happen to be complete, smaller codes
    assert.ok(err && typeof err.message === 'string' && err.message.length > 0, `${JSON.stringify(text)}: ${err}`);
  }
  // through the Load button, the message ends up in the dialog and nothing is thrown
  g.click('#shareBtn');
  for (const text of ['nonsense', good.slice(0, 12), 'qBQ']) {
    g.$('#loadCode').value = text;
    g.click('#loadBtn');
    assert.notEqual(g.$('#loadMsg').textContent, '', text);
    assert.ok(g.$('#share').classList.contains('show'), 'the dialog stays open');
  }
  assert.deepEqual(g.errors(), []);
});

test('fuzz: random and corrupted codes either decode to something sane or fail cleanly, and loading never breaks the game', () => {
  const g = loadGame({ seed: 11 });
  g.eval(BUSY);
  const real = [...Buffer.from(g.eval('encodeSetup()').slice(1), 'base64url')];
  const rnd = mulberry32(777);
  let decoded = 0;
  for (let n = 0; n < 400; n++) {
    let bytes;
    if (n % 2) {                                    // a real code with a few bytes changed, dropped or added
      bytes = real.slice();
      for (let e = 0; e < 1 + n % 4; e++) {
        const at = Math.floor(rnd() * bytes.length), kind = Math.floor(rnd() * 3);
        if (kind === 0) bytes[at] = Math.floor(rnd() * 256);
        else if (kind === 1) bytes.splice(at, 1);
        else bytes.splice(at, 0, Math.floor(rnd() * 256));
      }
    } else bytes = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => Math.floor(rnd() * 256));
    const code = 'q' + Buffer.from(bytes).toString('base64url');
    const r = g.eval(`(() => { try { const d = decodeSetup(${JSON.stringify(code)}); setScene(d.scene, d); return 'ok'; }
      catch (e) { return e && e.message ? 'error' : 'bad-error'; } })()`);
    assert.notEqual(r, 'bad-error', code);
    if (r === 'ok') {
      decoded++;
      const ok = g.eval(`particles.every(p => { for (let k = 0; k < N; k += 7) if (!Number.isFinite(p.re[k]) || !Number.isFinite(p.im[k])) return false; return true; })
        && Array.prototype.every.call(Vwall, Number.isFinite) && BPM >= TEMPO_MIN && BPM <= TEMPO_MAX`);
      assert.ok(ok, `${code} left the game in a bad state`);
    }
  }
  assert.ok(decoded > 0, 'some random codes should decode');
  g.frames(3);
  assert.deepEqual(g.errors(), []);
});

test('a very large scene (scribbled walls everywhere, 200 throws) encodes, keeps the last 60 throws, and decodes', () => {
  const g = loadGame({ seed: 8 });
  g.eval(`clearAllNow(); const r = (() => { let a = 99; return () => (a = (a * 16807) % 2147483647) / 2147483647; })();
    const tools = ['wall', 'gate', 'absorb', 'amp', 'erase'];
    for (let n = 0; n < 150; n++) { tool = tools[n % 5]; const x = r() * LX, y = r() * LY; paint(x, y, x + r() * 30, y + r() * 30); }
    tool = 'play';
    for (let n = 0; n < 200; n++) { current = n % 6; spin = n % 3 - 1; launch(r() * LX, r() * LY, r() * LX, r() * LY); }`);
  const code = g.eval('encodeSetup()');
  assert.match(code, /^q[A-Za-z0-9_-]+$/);
  const d = summary(g, code);
  assert.equal(d.waves.length, 60);
  const b = loadGame();
  b.eval(`(() => { const d = decodeSetup(${JSON.stringify(code)}); setScene(d.scene, d); })()`);
  assert.equal(wallClasses(b), wallClasses(g));
  assert.equal(b.eval('encodeSetup()'), code);
});
