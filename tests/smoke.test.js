'use strict';
// The game loads and runs in the test harness without errors, in every scene.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./harness.js');

test('loads into the free scene with no console errors or warnings', () => {
  const g = loadGame();
  assert.equal(g.get('scene'), 'free');
  g.frames(30);
  assert.deepEqual(g.errors(), []);
  assert.equal(g.get('particles[0].active'), true);
});

test('every scene loads and runs frames without errors', () => {
  const g = loadGame();
  for (const s of g.get('SCENES')) {
    g.eval(`setScene(${JSON.stringify(s)})`);
    g.frames(20);
    assert.equal(g.get('scene'), s);
  }
  assert.deepEqual(g.errors(), []);
});

test('a window with no size yet at load (a hidden frame) still gets a sane grid, and works once it has a size', () => {
  const g = loadGame({ width: 0, height: 0 });
  for (const name of ['LY', 'DY', 'K_MAX', 'ABS_Y', 'COLLAPSE_SIGMA']) assert.ok(Number.isFinite(g.get(name)), name);
  assert.equal(g.get('LY'), 0.5625 * 256);
  g.frames(5);
  assert.ok(Math.abs(g.eval('particles[0].sumSq()') - 1) < 0.05);
  Object.assign(g.window, { innerWidth: 1280, innerHeight: 720 });
  g.window._dispatchWindow(new g.window.Event('resize'));
  g.frames(5);
  const [X, Y] = g.eval('toScreen(LX / 2, LY / 2)');
  assert.ok(Math.abs(X - 640) < 1 && Math.abs(Y - 360) < 1, `centre at ${X}, ${Y}`);
  assert.deepEqual(g.errors(), []);
});

test('runs in a portrait window too', () => {
  const g = loadGame({ width: 400, height: 860 });
  g.frames(10);
  g.eval('view3D = true; layout()');
  g.frames(5);
  assert.deepEqual(g.errors(), []);
});
