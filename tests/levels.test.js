'use strict';
// The twelve challenge levels (1-6 laid out in EXPECT, 7-12 checked by solving them): layout, allowed tools, the goal check, stars, unlocking and saved progress
// ('qf-progress', plus the v1.0 'qf-levels' key, which is still read and kept up to date).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./harness.js');

const TOOLS = ['wall', 'gate', 'absorb', 'amp', 'erase'];
// Expected layout of each level, written out independently of LEVELS so a change to a level shows up here.
const EXPECT = [
  { name: 'First throw', pad: [0.14, 0.5], goal: [0.8, 0.5, 0.15], need: 0.5, tools: [], frame: true, fire: false, start: false },
  { name: 'Bank shot', pad: [0.14, 0.5], goal: [0.82, 0.5, 0.15], need: 0.3, tools: ['wall', 'erase'], frame: true, fire: false, start: false },
  { name: 'Through the wall', pad: [0.16, 0.5], goal: [0.75, 0.5, 0.24], need: 0.15, tools: [], frame: true, fire: false, start: false },
  { name: 'Bounce it home', pad: [0.12, 0.3], goal: [0.14, 0.72, 0.18], need: 0.3, tools: [], frame: false, fire: false, start: false },
  { name: 'Steer with your eyes', pad: null, goal: [0.8, 0.5, 0.15], need: 0.5, tools: [], frame: true, fire: false, start: true },
  { name: 'Tip the odds', pad: null, goal: [0.75, 0.24, 0.17], need: 0.6, tools: ['amp', 'absorb', 'erase'], frame: true, fire: true, start: false },
];

// Potential at a physical point (nearest cell).
// Every level finished (as v1.0 saved it), so all of them are unlocked.
const ALL_DONE = { storageData: { 'qf-levels': JSON.stringify(Object.fromEntries([...Array(12).keys()].map(i => [i, true]))) } };
const V = (g, x, y) => g.eval(`Vwall[Math.min(NY - 1, Math.floor(${y} / DY)) * NX + Math.min(NX - 1, Math.floor(${x}))]`);

test('there are twelve levels, the first six defined as expected', () => {
  const g = loadGame();
  assert.equal(g.get('LEVELS.length'), 12);
  EXPECT.forEach((e, i) => {
    const L = g.eval(`(() => { const L = LEVELS[${i}]; return JSON.stringify({ name: L.name, pad: L.pad, goal: L.goal, need: L.need,
      tools: L.tools, frame: L.frame, fire: !!L.fire, start: !!L.start }); })()`);
    assert.deepEqual(JSON.parse(L), e, `level ${i + 1}`);
  });
});

test('each level loads with its walls, pad, goal, particle and toolbar state', () => {
  const g = loadGame();
  const LX = g.get('LX'), LY = g.get('LY');
  EXPECT.forEach((e, i) => {
    g.eval(`gotoLevel(${i})`);
    assert.equal(g.get('scene'), 'level');
    assert.equal(g.get('level.idx'), i);
    assert.equal(g.get('level.won'), false);
    assert.equal(g.get('level.throws'), 0);
    // reflecting frame just inside the absorbing edge (18 cells in, 3 thick) on framed levels only
    assert.equal(V(g, LX * 0.3, 19.5) === g.get('WALL_V'), e.frame, `level ${i + 1} frame`);
    assert.equal(V(g, 19.5, LY / 2 + 10) === g.get('WALL_V'), e.frame, `level ${i + 1} frame`);
    // a level's own walls belong to the scene, so a share code doesn't count them as edits
    assert.equal(g.eval('Vwall.every((v, k) => v === sceneWalls[k])'), true);
    assert.equal(g.eval('Gwall.every(v => v === 0)'), true, 'no materials to start with');
    // toolbar: only the cyan particle, no spin/forces/auto, only the allowed drawing tools
    for (let p = 0; p < 6; p++) assert.equal(g.$(`.sw[data-p="${p}"]`).disabled, p !== 0);
    for (const id of ['#spinBtn', '#forceBtn', '#repeatBtn']) assert.equal(g.$(id).disabled, true, id);
    assert.equal(g.$('#drawSel').disabled, e.tools.length === 0);
    for (const t of TOOLS) assert.equal(g.$(`#drawSel option[value="${t}"]`).disabled, !e.tools.includes(t), `level ${i + 1} tool ${t}`);
    assert.equal(g.$('#fireBtn').style.display, e.fire ? '' : 'none');
    for (const id of ['#prevBtn', '#restartBtn', '#nextBtn']) assert.equal(g.$(id).style.display, '');
    assert.equal(g.$('#prevBtn').disabled, i === 0);
    assert.equal(g.$('#nextBtn').disabled, true, 'nothing finished yet, so the next level is locked');
    assert.equal(g.get('particles[0].active'), e.start, `level ${i + 1} starting particle`);
    assert.match(g.$('#hint').textContent, new RegExp(`^${i + 1}\\. ${e.name} · `));
    assert.ok(g.$('#intro').classList.contains('show'), 'the intro card explains the level first');
    assert.equal(g.$('#introNum').textContent, `Challenge ${i + 1} of 12`);
    assert.equal(g.$('#introName').textContent, e.name);
  });
  assert.deepEqual(g.errors(), []);
});

test('level-specific walls: bank-shot wall, tunneling barrier above the fastest throw, the gate', () => {
  const g = loadGame();
  const LX = g.get('LX'), LY = g.get('LY'), WALL_V = g.get('WALL_V'), K_MAX = g.get('K_MAX');
  g.eval('gotoLevel(1)');
  assert.equal(V(g, LX * 0.48 + 1.5, LY / 2), WALL_V);
  assert.equal(V(g, LX * 0.48 + 1.5, LY * 0.1), 0, 'gap above the bank-shot wall');
  g.eval('gotoLevel(2)');
  const barrier = V(g, LX * 0.5 + 1, LY / 2);
  assert.ok(barrier > 0.5 * K_MAX * K_MAX && barrier < WALL_V, `barrier ${barrier} must beat the fastest throw (${0.5 * K_MAX * K_MAX}) but stay thin`);
  g.eval('gotoLevel(3)');
  assert.equal(V(g, LX * 0.42 + 3, LY * 0.9), g.get('GATE_V'));
  assert.equal(V(g, LX * 0.15, LY * 0.5), WALL_V, 'shelf between pad and ring');
});

test('throws start from the pad and count; levels without a pad refuse throws', () => {
  const g = loadGame();
  g.eval('gotoLevel(0); launch(200, 30, 240, 30)');           // drag far from the pad
  assert.equal(g.get('level.throws'), 1);
  const [px, py] = g.eval('lvPt(LV().pad)');
  assert.ok(Math.abs(g.get('waveLog[waveLog.length - 1].x') - px) < 1e-9 && Math.abs(g.get('waveLog[waveLog.length - 1].y') - py) < 1e-9);
  assert.ok(g.get('waveLog[waveLog.length - 1].kx') > 0);
  g.eval('launch(0, 0, 10, 0)');
  assert.equal(g.get('level.throws'), 2);
  g.eval('gotoLevel(4); launch(10, 10, 50, 10)');
  assert.equal(g.get('level.throws'), 0);
  assert.match(g.$('#toast').textContent, /No throwing here/);
});

test('the goal check fires when enough probability is in the ring, and not before', () => {
  for (const i of [0, 3, 5]) {
    const g = loadGame();
    g.eval(`gotoLevel(${i})`);
    const need = g.get('LV().need');
    // a tight packet right in the middle of the goal ring, scaled to just under the target
    g.eval(`(() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 2.5, 2.5, true); particles[0].scale(Math.sqrt(${need - 0.01})); })()`);
    g.eval('checkLevel()');
    assert.equal(g.get('level.won'), false, `level ${i + 1} below target`);
    assert.equal(g.eval(`isDone(${i})`), false);
    assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels') || '{}'), {});
    g.eval(`particles[0].normalizeTo(${need + 0.01}); checkLevel()`);
    assert.equal(g.get('level.won'), true, `level ${i + 1} at target`);
    assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { [i]: true }, 'the v1.0 key is kept up to date');
    const id = g.get('LV().id'), saved = JSON.parse(g.storage.getItem('qf-progress'));
    assert.equal(saved.v, 1);
    assert.equal(saved.levels[id].done, true);
    assert.ok(saved.levels[id].stars >= 1 && saved.levels[id].stars <= 3);
    assert.ok(g.$('#win').classList.contains('show'));
    assert.match(g.$('#winTitle').textContent, /Challenge complete!/);
    assert.match(g.$('#hint').textContent, /★/);
    assert.ok(g.$('#nextBtn').classList.contains('on'));
  }
});

test('probability outside the goal ring (including the decoy ring) does not count', () => {
  const g = loadGame();
  g.eval('gotoLevel(5); (() => { const [x, y] = lvPt(LV().decoy); addPacket(particles[0], x, y, 0, 0, 2.5, 2.5, true); })(); checkLevel()');
  assert.equal(g.get('level.won'), false);
  assert.ok(g.eval('goalProb(particles[0], LV().decoy)') > 0.99);
  assert.ok(g.eval('goalProb(particles[0], LV().goal)') < 1e-9);
});

test('winning through the real frame loop: steer level 1 is won by a packet sitting in the ring', () => {
  const g = loadGame();
  g.eval('gotoLevel(0); (() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 4, 4, true); })()');
  g.frames(2);
  assert.equal(g.get('level.won'), true);
  g.flushTimers();
  assert.deepEqual(g.errors(), []);
});

test('saved progress is read on load and marks finished levels', () => {
  const g = loadGame({ storageData: { 'qf-levels': '{"1":true,"4":true}' } });
  g.eval('gotoLevel(1)');
  assert.match(g.$('#hint').textContent, /Bank shot ★☆☆/, 'a level finished in v1.0 gets one star');
  g.eval('gotoLevel(2)');
  assert.doesNotMatch(g.$('#hint').textContent, /★/);
  assert.equal(g.eval('isUnlocked(2)'), true, 'unlocked because level 2 is finished');
  assert.equal(g.eval('isUnlocked(3)'), false);
  // winning another level keeps the old ones
  g.eval('(() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 3, 3, true); })(); checkLevel()');
  assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { 1: true, 2: true, 4: true });
  // the new format round-trips into a fresh game, stars and best score included
  const h = loadGame({ storageData: { 'qf-progress': g.storage.getItem('qf-progress') } });
  assert.equal(h.eval('JSON.stringify([0, 1, 2, 3, 4, 5].map(isDone))'), '[false,true,true,false,true,false]');
  assert.equal(h.eval('entryOf(2).best'), g.eval('entryOf(2).best'));
  assert.equal(h.eval('entryOf(2).stars'), g.eval('entryOf(2).stars'));
});

test('unreadable or unwritable storage never breaks the levels', () => {
  // valid JSON that isn't an object used to crash the Challenges scene ("Cannot read properties of null")
  const bad = ['{not json', 'null', '5', '"x"', 'true', '[true]', ''];
  const junk = bad.map(v => ({ storageData: { 'qf-levels': v } }));
  const junkNew = [...bad, '{"levels":null}', '{"levels":{"first-throw":"x"}}', '{"levels":{"first-throw":{"done":true,"stars":99,"best":-4}}}']
    .map(v => ({ storageData: { 'qf-progress': v } }));
  for (const opts of [...junk, ...junkNew, { storage: 'throw' }, { storage: 'quota' }, { storage: 'deny' }]) {
    const g = loadGame(opts);
    g.eval('gotoLevel(0); (() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 3, 3, true); })(); checkLevel()');
    assert.equal(g.get('level.won'), true, JSON.stringify(opts));
    assert.match(g.$('#hint').textContent, /First throw ★/, JSON.stringify(opts));
    assert.ok(g.eval('[1, 2, 3].includes(entryOf(0).stars)'), JSON.stringify(opts));
    assert.deepEqual(g.errors(), [], JSON.stringify(opts));
    if (opts.storageData && opts.storageData['qf-levels'] !== undefined) {
      assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { 0: true }, 'bad data is replaced');
    }
    if (opts.storageData && opts.storageData['qf-progress']) {
      const raw = opts.storageData['qf-progress'];
      let unreadable = false; try { const d = JSON.parse(raw); unreadable = !d || typeof d !== 'object' || !d.levels || typeof d.levels !== 'object'; } catch { unreadable = true; }
      if (unreadable) assert.equal(g.storage.getItem('qf-progress-backup'), raw, 'unreadable progress is backed up, not lost');
      assert.equal(JSON.parse(g.storage.getItem('qf-progress')).levels['first-throw'].done, true, JSON.stringify(opts));
    }
  }
});

test('Retry rebuilds the level as it started: drawings, particle, throw count and code', () => {
  const g = loadGame(ALL_DONE);
  g.eval('gotoLevel(1, { intro: false })');
  const fresh = g.eval('Vwall.slice().join()');
  g.eval(`tool = 'wall'; paint(LX * 0.3, LY * 0.2, LX * 0.3, LY * 0.4); tool = 'play'; launch(0, 0, 30, 0);`);
  assert.notEqual(g.eval('Vwall.slice().join()'), fresh, 'the drawing changed the walls');
  g.click('#restartBtn');
  assert.equal(g.eval('Vwall.slice().join()'), fresh);
  assert.equal(g.get('level.throws'), 0);
  assert.equal(g.get('waveLog.length'), 0);
  assert.equal(g.get('particles[0].active'), false);
  assert.equal(g.$('#intro').classList.contains('show'), false, 'Retry skips the intro card');
  assert.equal(g.$('#rewindBtn').classList.contains('on'), false);
  // level 5 puts its particle back
  g.eval('gotoLevel(4, { intro: false })'); g.eval('particles[0].clear()'); g.click('#restartBtn');
  assert.equal(g.get('particles[0].active'), true);
  assert.deepEqual(g.errors(), []);
});

test('Prev/Next walk through the levels, stop at the ends and skip locked levels', () => {
  const fresh = loadGame();
  fresh.eval('gotoLevel(0)');
  assert.equal(fresh.$('#nextBtn').disabled, true, 'level 2 is locked until level 1 is finished');
  fresh.click('#nextBtn'); assert.equal(fresh.get('level.idx'), 0);
  // an old save with a gap: 1 and 4 finished, so 1, 2, 4 and 5 are open and 3 is skipped
  const gap = loadGame({ storageData: { 'qf-levels': '{"0":true,"3":true}' } });
  gap.eval('gotoLevel(1)'); gap.click('#nextBtn'); assert.equal(gap.get('level.idx'), 3);
  gap.click('#nextBtn'); assert.equal(gap.get('level.idx'), 4);
  assert.equal(gap.$('#nextBtn').disabled, true);
  gap.click('#prevBtn'); assert.equal(gap.get('level.idx'), 3);
  gap.click('#prevBtn'); assert.equal(gap.get('level.idx'), 1);
  const g = loadGame(ALL_DONE);
  g.eval('gotoLevel(0)');
  for (let i = 1; i < 12; i++) { g.click('#nextBtn'); assert.equal(g.get('level.idx'), i); }
  g.eval('gotoLevel(99)'); assert.equal(g.get('level.idx'), 11);
  g.eval('gotoLevel(-3)'); assert.equal(g.get('level.idx'), 0);
  g.eval('gotoLevel(3)'); g.click('#prevBtn'); assert.equal(g.get('level.idx'), 2);
});

test('level 6: Fire releases a particle split towards both rings; drawing is limited to the allowed tools', () => {
  const g = loadGame();
  g.eval('gotoLevel(5)');
  g.click('#fireBtn');
  assert.equal(g.get('particles[0].active'), true);
  assert.ok(Math.abs(g.eval('particles[0].sumSq()') - 1) < 1e-12);
  // a tool that isn't allowed here can't be picked, and if it somehow is, a press switches back to Play
  g.eval('setTool("wall")');
  assert.equal(g.get('tool'), 'play');
  g.eval('tool = "wall"');
  g.pointer('pointerdown', 100, 50);
  assert.equal(g.get('tool'), 'play');
  assert.equal(g.eval('Vwall.every((v, k) => v === sceneWalls[k])'), true);
  g.eval('setTool("amp")');
  assert.equal(g.get('tool'), 'amp');
});

test('W and E only pick tools the level allows, so the next drag still throws', () => {
  const g = loadGame();
  g.eval('gotoLevel(0)');
  g.key('w');                                              // the intro card is up: keys don't reach the level
  assert.equal(g.$('#toast').textContent, '');
  g.key('Enter');                                          // Enter starts the level
  assert.equal(g.$('#intro').classList.contains('show'), false);
  g.key('w'); g.key('e');
  assert.equal(g.get('tool'), 'play');
  g.flushTimers(0);
  assert.equal(g.$('#toast').textContent, 'No drawing in this challenge');
  assert.match(g.$('#hint').textContent, /^1\. First throw/);
  g.pointer('pointerdown', 40, 60); g.pointer('pointermove', 90, 60); g.pointer('pointerup', 90, 60);
  assert.equal(g.get('level.throws'), 1, 'the drag threw from the pad');
  g.eval('gotoLevel(1, { intro: false })');                // bank shot: walls and eraser are allowed
  g.key('w');
  assert.equal(g.get('tool'), 'wall');
  g.key('e');
  assert.equal(g.get('tool'), 'erase');
  g.eval('gotoLevel(5, { intro: false })');
  g.key('w');
  assert.equal(g.get('tool'), 'play');
  assert.equal(g.$('#toast').textContent, 'That isn\'t one of the tools for this challenge');
  assert.deepEqual(g.errors(), []);
});

test('the F key fires like the Fire button: in level 6, the tunnel and the slit, and is undoable by rewind', () => {
  const g = loadGame();
  g.eval('gotoLevel(5, { intro: false })');
  g.key('f');                                            // used to call fire(), which does nothing in a level
  assert.equal(g.get('particles[0].active'), true);
  assert.ok(g.eval('snapsAt(tl.t).length') >= 2, 'a history event: snapshots before and after');
  g.eval('setScene("tunnel"); particles[0].clear()');
  g.key('f');
  assert.equal(g.get('particles[0].active'), true);
  g.eval('setScene("free")');
  const before = g.get('tl.snaps.length');
  g.key('f');                                            // no Fire button here: nothing happens
  assert.equal(g.get('tl.snaps.length'), before);
  assert.deepEqual(g.errors(), []);
});

// ---- levels 7-12: each one is actually solved by a scripted throw/setup, on a wide and a tall screen ----
function throwAndRun(g, dir, k, tMax) {
  const len = (k - 0.25) / 0.02, n = Math.hypot(...dir);
  g.eval(`launch(0, 0, ${dir[0] / n * len}, ${dir[1] / n * len})`);
  const t0 = g.get('simTime');
  while (g.get('simTime') - t0 < tMax && !g.get('level.won')) g.frames(5, 50);
  return g.get('level.won');
}
const SHAPES = [{ width: 1366, height: 768 }, { width: 390, height: 844 }];
const open = (size, i) => { const g = loadGame(size); g.eval(`gotoLevel(${i}, { intro: false })`); return g; };

test('levels 7-12 are defined, have no debug hooks, and win with 3 stars when solved', () => {
  const g = loadGame();
  assert.deepEqual(JSON.parse(g.eval('JSON.stringify(LEVELS.slice(6).map(L => L.id))')),
    ['slingshot', 'billiards', 'around-the-corner', 'tunnel-and-grow', 'bright-stripe', 'gaze-slalom']);
  assert.equal(g.eval('typeof window.__bf + typeof window.__bs'), 'undefinedundefined');
  for (const size of SHAPES) {
    let g7 = open(size, 6);
    assert.equal(throwAndRun(g7, [0, -1], 0.9, 200), true, 'level 7');
    assert.equal(g7.get('level.result.stars'), 3);
    let g8 = open(size, 7);
    const [px, py] = g8.eval('lvPt(LV().pad)'), [gx, gy] = g8.eval('lvPt(LV().goal)');
    assert.equal(throwAndRun(g8, [gx - px, gy - py], 1.0, 400), true, 'level 8');
    const g9 = open(size, 8);
    const LY = g9.get('LY'), [x9] = g9.eval('lvPt(LV().pad)'), yc = (21 + 0.45 * LY) / 2, h = (0.45 * LY - 21) / 2;
    g9.eval(`tool = 'wall'; paint(${x9 - h - 4}, ${yc + h + 4}, ${x9 + h + 4}, ${yc - h - 4}); tool = 'play'`);
    assert.equal(throwAndRun(g9, [0, -1], 1.1, 400), true, 'level 9');
    const g10 = open(size, 9);
    g10.eval(`tool = 'amp'; for (let y = LY * 0.3; y <= LY * 0.7; y += 5) paint(LX * 0.5, y, LX * 0.75, y); tool = 'play'`);
    assert.equal(throwAndRun(g10, [1, 0], 1.2, 400), true, 'level 10');
    const g11 = open(size, 10);
    assert.equal(throwAndRun(g11, [1, 0], Math.min(1.3, g11.get('K_MAX')), 300), true, 'level 11');
    assert.deepEqual(g.errors(), []);
  }
});

test('level 12 (gaze slalom) can be steered through both gaps', () => {
  for (const size of SHAPES) {
    const g = open(size, 11);
    const LX = g.get('LX'), LY = g.get('LY'), gap = Math.max(34, LY * 0.3);
    const y1 = LY - 21 - gap / 2, y2 = 21 + gap / 2;
    const path = [[LX * 0.15, LY * 0.5], [LX * 0.25, y1], [LX * 0.5, y1], [LX * 0.5, y2], [LX * 0.75, y2], [LX * 0.85, LY * 0.5]];
    let [x, y] = path[0];
    const T = { pointerType: 'touch' };
    g.pointer('pointerdown', x, y, T);
    for (let n = 0; n < 20; n++) { g.pointer('pointermove', x, y, T); g.frames(1); }
    const step = 0.5 * 50 / 60;
    for (let s = 1; s < path.length && !g.get('level.won'); s++) {
      const [tx, ty] = path[s];
      while (Math.hypot(tx - x, ty - y) > 1e-6 && !g.get('level.won')) {
        const d = Math.hypot(tx - x, ty - y), m = Math.min(d, step);
        x += (tx - x) * m / d; y += (ty - y) * m / d;
        g.pointer('pointermove', x, y, T); g.frames(1);
      }
    }
    for (let n = 0; n < 120 && !g.get('level.won'); n++) { g.pointer('pointermove', x, y, T); g.frames(1); }
    assert.equal(g.get('level.won'), true, `level 12 on ${size.width}x${size.height}`);
    g.pointer('pointerup', x, y, T);
  }
});
