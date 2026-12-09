// Regression test: v5 share codes made by the v1.0 build (tests/fixtures/v5-codes.json) must still decode to the
// same thing, load without errors, and load from a link (#code) too.   node tests/share-codes.mjs
import { openGame } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const fx = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'v5-codes.json'), 'utf8'));
const SUMMARY = code => `(() => { const d = decodeSetup(${JSON.stringify(code)});
  let walls = 0, gains = 0; for (let k = 0; k < d.walls.length; k++) { if (!Number.isNaN(d.walls[k])) walls++; if (d.gains[k]) gains++; }
  return { scene: d.scene, forces: d.forces, tempo: d.tempo, walls, gains,
    waves: d.waves.map(w => [w.p, w.m, +w.x.toFixed(2), +w.y.toFixed(2), +w.kx.toFixed(4), +w.ky.toFixed(4), w.sx, w.sy]) }; })()`;
let fails = 0;
const g = await openGame({ width: 1280, height: 800 });   // same screen shape the fixtures were made on (LY = 160)
for (const c of fx.codes) {
  try {
    assert.deepEqual(await g.eval(SUMMARY(c.code)), c.decoded);
    // v1.0 level codes don't say which level they're for, so (as in v1.0) open that level first: 'level-6-amp' -> 6
    const lvl = c.decoded.scene === 'level' ? +(/^level-(\d+)/.exec(c.name) || [0, 1])[1] - 1 : null;
    if (lvl !== null) await g.eval(`gotoLevel(${lvl}, { intro: false })`);
    await g.eval(`(() => { const d = decodeSetup(${JSON.stringify(c.code)}); setScene(d.scene, d); })()`);
    await g.frames(20);
    if (lvl !== null) assert.equal(await g.eval('level.idx'), lvl, 'a code without a level byte keeps the open level');
    // Re-encoding what was loaded gives the same code back. Since v1.2 a level code ends with one more byte
    // (which level), so a v1.0 level code comes back with that byte added and nothing else changed.
    const expected = lvl === null ? c.code : 'q' + Buffer.from([...Buffer.from(c.code.slice(1), 'base64url'), lvl]).toString('base64url');
    const again = await g.eval('encodeSetup()');
    assert.equal(again, expected, 're-encoded code differs');
    console.log('ok  ', c.name);
  } catch (err) { fails++; console.log('FAIL', c.name, err.message.split('\n').slice(0, 6).join(' ')); }
}
assert.deepEqual(g.errors, []);
await g.close();
// from a link
const link = fx.codes.find(c => c.name === 'free-walls-waves');
const g2 = await openGame({ width: 1280, height: 800, hash: link.code });
await g2.frames(10);
const st = await g2.eval('({ scene, waves: QF.waveLog.length, tempo: BPM })');
if (st.scene !== link.decoded.scene || st.waves !== link.decoded.waves.length || st.tempo !== link.decoded.tempo) { fails++; console.log('FAIL link load', st); }
else console.log('ok   link #code loads');
if (g2.errors.length) { fails++; console.log('FAIL errors', g2.errors); }
await g2.close();
console.log(fails ? `${fails} FAILED` : 'all share-code checks passed');
process.exit(fails ? 1 : 0);
