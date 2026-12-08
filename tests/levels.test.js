'use strict';
// The six challenge levels: layout, allowed tools, the goal check and saved progress ('qf-levels').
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
const V = (g, x, y) => g.eval(`Vwall[Math.min(NY - 1, Math.floor(${y} / DY)) * NX + Math.min(NX - 1, Math.floor(${x}))]`);

test('there are six levels, defined as expected', () => {
  const g = loadGame();
  assert.equal(g.get('LEVELS.length'), 6);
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
    assert.equal(g.$('#nextBtn').disabled, i === 5);
    assert.equal(g.get('particles[0].active'), e.start, `level ${i + 1} starting particle`);
    assert.match(g.$('#hint').textContent, new RegExp(`Level ${i + 1}/6 · ${e.name}`));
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
    assert.equal(g.storage.getItem('qf-levels'), null);
    g.eval(`particles[0].normalizeTo(${need + 0.01}); checkLevel()`);
    assert.equal(g.get('level.won'), true, `level ${i + 1} at target`);
    assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { [i]: true });
    assert.match(g.$('#toast').textContent, i === 5 ? /finished every challenge/ : /Level complete/);
    assert.match(g.$('#hint').textContent, /✓/);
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
  assert.match(g.$('#hint').textContent, /Bank shot ✓/);
  g.eval('gotoLevel(2)');
  assert.doesNotMatch(g.$('#hint').textContent, /✓/);
  // winning another level keeps the old ones
  g.eval('(() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 3, 3, true); })(); checkLevel()');
  assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { 1: true, 2: true, 4: true });
});

test('unreadable or unwritable storage never breaks the levels', () => {
  // valid JSON that isn't an object used to crash the Challenges scene ("Cannot read properties of null")
  const junk = ['{not json', 'null', '5', '"x"', 'true', '[true]', ''].map(v => ({ storageData: { 'qf-levels': v } }));
  for (const opts of [...junk, { storage: 'throw' }, { storage: 'quota' }, { storage: 'deny' }]) {
    const g = loadGame(opts);
    g.eval('gotoLevel(0); (() => { const [x, y] = lvPt(LV().goal); addPacket(particles[0], x, y, 0, 0, 3, 3, true); })(); checkLevel()');
    assert.equal(g.get('level.won'), true, JSON.stringify(opts));
    assert.match(g.$('#hint').textContent, /First throw ✓/, JSON.stringify(opts));
    assert.deepEqual(g.errors(), [], JSON.stringify(opts));
    if (opts.storageData) assert.deepEqual(JSON.parse(g.storage.getItem('qf-levels')), { 0: true }, 'bad data is replaced');
  }
});

test('Restart keeps what you drew, resets the particle and the throw count', () => {
  const g = loadGame();
  g.eval(`gotoLevel(1); tool = 'wall'; paint(LX * 0.3, LY * 0.2, LX * 0.3, LY * 0.4); tool = 'play'; launch(0, 0, 30, 0);`);
  const walls = g.eval('Vwall.slice().join()');
  g.click('#restartBtn');
  assert.equal(g.eval('Vwall.slice().join()'), walls);
  assert.equal(g.get('level.throws'), 0);
  assert.equal(g.get('particles[0].active'), false);
  // level 5 puts its particle back
  g.eval('gotoLevel(4)'); g.eval('particles[0].clear()'); g.click('#restartBtn');
  assert.equal(g.get('particles[0].active'), true);
});

test('Prev/Next walk through the levels and stop at the ends', () => {
  const g = loadGame();
  g.eval('gotoLevel(0)');
  for (let i = 1; i < 6; i++) { g.click('#nextBtn'); assert.equal(g.get('level.idx'), i); }
  g.eval('gotoLevel(99)'); assert.equal(g.get('level.idx'), 5);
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
  g.key('w'); g.key('e');
  assert.equal(g.get('tool'), 'play');
  g.flushTimers(0);
  assert.equal(g.$('#toast').textContent, 'No drawing in this challenge');
  assert.match(g.$('#hint').textContent, /Level 1\/6/);
  g.pointer('pointerdown', 40, 60); g.pointer('pointermove', 90, 60); g.pointer('pointerup', 90, 60);
  assert.equal(g.get('level.throws'), 1, 'the drag threw from the pad');
  g.eval('gotoLevel(1)');                                  // bank shot: walls and eraser are allowed
  g.key('w');
  assert.equal(g.get('tool'), 'wall');
  g.key('e');
  assert.equal(g.get('tool'), 'erase');
  g.eval('gotoLevel(5)');
  g.key('w');
  assert.equal(g.get('tool'), 'play');
  assert.equal(g.$('#toast').textContent, 'That isn\'t one of the tools for this challenge');
  assert.deepEqual(g.errors(), []);
});

test('the F key fires like the Fire button: in level 6, the tunnel and the slit, and is undoable by rewind', () => {
  const g = loadGame();
  g.eval('gotoLevel(5)');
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
