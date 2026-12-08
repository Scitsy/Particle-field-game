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

test('runs in a portrait window too', () => {
  const g = loadGame({ width: 400, height: 860 });
  g.frames(10);
  g.eval('view3D = true; layout()');
  g.frames(5);
  assert.deepEqual(g.errors(), []);
});
