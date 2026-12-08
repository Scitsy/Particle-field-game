'use strict';
// Simulation physics: norm conservation, free-packet motion against theory, and exact time reversal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./harness.js');

// A game with an empty free scene. `absorb: false` switches the absorbing edge layer off (mask = 1),
// which makes every step exactly unitary on a periodic box.
function emptyGame({ absorb = true, scene = 'free' } = {}) {
  const g = loadGame({ seed: 2024 });
  g.eval(`setScene(${JSON.stringify(scene)}); clearAllNow();`);
  if (!absorb) g.eval('mask.fill(1)');
  return g;
}
const norm = (g, i = 0) => g.eval(`particles[${i}].sumSq()`);
const finite = (g, i = 0) => g.eval(`(() => { const p = particles[${i}]; for (let k = 0; k < N; k++) if (!Number.isFinite(p.re[k]) || !Number.isFinite(p.im[k])) return false; return true; })()`);
function steps(g, n, i = 0) { g.eval(`(() => { if (potentialDirty) rebuildPotential(); const p = particles[${i}]; for (let s = 0; s < ${n}; s++) step(p); })()`); }

// position moments of |ψ|² (physical units)
function moments(g, i = 0) {
  return JSON.parse(g.eval(`(() => { const p = particles[${i}]; let s = 0, x = 0, y = 0, xx = 0, yy = 0;
    for (let j = 0; j < NY; j++) for (let ii = 0; ii < NX; ii++) { const k = j * NX + ii, d = p.re[k] ** 2 + p.im[k] ** 2,
      X = ii + 0.5, Y = (j + 0.5) * DY; s += d; x += d * X; y += d * Y; xx += d * X * X; yy += d * Y * Y; }
    x /= s; y /= s; return JSON.stringify({ s, x, y, sx: Math.sqrt(xx / s - x * x), sy: Math.sqrt(yy / s - y * y) }); })()`));
}

test('a normalised packet stays normalised for 1500 steps with no absorbers (free space)', () => {
  const g = emptyGame({ absorb: false });
  g.eval('addPacket(particles[0], 90, LY * 0.4, 0.8, 0.35, PACKET_SIGMA)');
  assert.ok(Math.abs(norm(g) - 1) < 1e-14);
  for (let block = 0; block < 5; block++) {
    steps(g, 300);
    const s = norm(g);
    assert.ok(Math.abs(s - 1) < 1e-9, `after ${(block + 1) * 300} steps Σ|ψ|² = ${s}`);
  }
  assert.ok(finite(g));
});

test('norm is conserved with walls, gates, spin and the trap potential (no absorbers)', () => {
  for (const [scene, setup] of [
    ['stadium', 'addPacket(particles[0], LX * 0.4, LY * 0.5, 1.1, 0.6, PACKET_SIGMA, PACKET_SIGMA, true, 1)'],
    ['trap', 'addPacket(particles[0], LX * 0.3, LY * 0.5, 0, 0.5, 6)'],
    ['tunnel', `addPacket(particles[0], LX * 0.3, LY * 0.5, 1.2, 0, 7);
      tool = 'gate'; paint(LX * 0.2, 10, LX * 0.2, LY - 10); tool = 'wall'; paint(10, LY * 0.3, LX * 0.4, LY * 0.3); tool = 'play';`],
  ]) {
    const g = emptyGame({ absorb: false, scene });
    g.eval(`clearAllNow(); ${setup}`);
    steps(g, 600);
    const s = norm(g);
    assert.ok(Math.abs(s - 1) < 1e-9, `${scene}: Σ|ψ|² = ${s}`);
    assert.ok(finite(g), scene);
  }
});

test('with the absorbing edges on, probability only ever decreases, and a packet leaving the box is absorbed', () => {
  const g = emptyGame();
  g.eval('addPacket(particles[0], LX * 0.8, LY * 0.5, 1.2, 0, PACKET_SIGMA)');
  let prev = norm(g);
  for (let n = 0; n < 60; n++) {
    steps(g, 5);
    const s = norm(g);
    assert.ok(s <= prev + 1e-12, `norm rose from ${prev} to ${s}`);
    prev = s;
  }
  assert.ok(prev < 0.05, `most of the packet should have left the box, ${prev} remains`);
});

test('a free packet moves at the group velocity v = ħk/m and spreads as σ₀√(1 + (t/2σ₀²)²)', () => {
  const g = emptyGame({ absorb: false });
  // The box is periodic once the edges stop absorbing, so keep the path centred: the far Gaussian tail
  // must not wrap around and pull on the mean.
  const kx = 0.6, ky = -0.25, s0 = 6, x0 = 70, DT = g.get('DT');
  const y0 = g.get('LY') * 0.5 + 12.5;
  g.eval(`addPacket(particles[0], ${x0}, ${y0}, ${kx}, ${ky}, ${s0})`);
  const m0 = moments(g);
  assert.ok(Math.abs(m0.x - x0) < 1e-9 && Math.abs(m0.y - y0) < 1e-9, 'starts where it was put');
  assert.ok(Math.abs(m0.sx - s0) < 1e-9 && Math.abs(m0.sy - s0) < 1e-9, 'starts with width σ₀');
  const n = 200, t = n * DT;
  steps(g, n);
  const m = moments(g);
  const sigma = s0 * Math.sqrt(1 + (t / (2 * s0 * s0)) ** 2);
  assert.ok(Math.abs(m.x - (x0 + kx * t)) < 1e-6, `x̄ = ${m.x}, expected ${x0 + kx * t}`);
  assert.ok(Math.abs(m.y - (y0 + ky * t)) < 1e-6, `ȳ = ${m.y}, expected ${y0 + ky * t}`);
  assert.ok(Math.abs(m.sx - sigma) / sigma < 1e-6, `σx = ${m.sx}, expected ${sigma}`);
  assert.ok(Math.abs(m.sy - sigma) / sigma < 1e-6, `σy = ${m.sy}, expected ${sigma}`);
});

test('a coherent state in the trap swings back after one period without spreading', () => {
  const g = emptyGame({ absorb: false, scene: 'trap' });
  g.eval('clearAllNow(); addPacket(particles[0], LX / 2 - 40, LY / 2, 0, 0, 1 / Math.sqrt(TRAP_W))');
  const m0 = moments(g), period = 2 * Math.PI / g.get('TRAP_W');
  steps(g, Math.round(period / 2 / g.get('DT')));      // half a period: on the other side
  const half = moments(g);
  assert.ok(Math.abs(half.x - (g.get('LX') - m0.x)) < 0.2, `half period: x̄ = ${half.x}`);
  assert.ok(Math.abs(half.sx - m0.sx) < 0.05, 'width stays the same (coherent state)');
});

test('stepBack exactly undoes step: 300 steps there and back agree to 1e-10', () => {
  const g = emptyGame({ absorb: false, scene: 'stadium' });
  g.eval(`clearAllNow(); addPacket(particles[0], LX * 0.45, LY * 0.5, 0.9, -0.4, PACKET_SIGMA, PACKET_SIGMA, true, -1);
    tool = 'gate'; paint(LX * 0.6, 20, LX * 0.6, LY - 20); tool = 'play';
    globalThis.__r0 = Float64Array.from(particles[0].re); globalThis.__i0 = Float64Array.from(particles[0].im);`);
  steps(g, 300);
  g.eval('for (let s = 0; s < 300; s++) stepBack(particles[0])');
  const err = g.eval('(() => { let e = 0; const p = particles[0]; for (let k = 0; k < N; k++) e = Math.max(e, Math.abs(p.re[k] - __r0[k]), Math.abs(p.im[k] - __i0[k])); return e; })()');
  assert.ok(err < 1e-10, `max deviation ${err}`);
});

test('rewinding through the timeline brings back the earlier state, including an undone measurement', () => {
  const g = loadGame({ seed: 99 });
  g.eval('setScene("free")');
  g.frames(60);                                            // let the default waves move
  const t1 = g.get('tl.t');
  g.eval('globalThis.__r1 = Float64Array.from(particles[0].re); globalThis.__i1 = Float64Array.from(particles[0].im)');
  // look at the cloud: the particle collapses (or a hole appears); this is not unitary
  g.eval('historyEvent(() => measureAt(particles[0], particles[0].mx, particles[0].my, false))');
  g.frames(60);
  assert.ok(g.get('tl.t') > t1);
  // rewind step by step to t1
  g.eval(`while (tl.t > ${t1} + 1e-9) if (!tlStepBack()) break;`);
  assert.ok(Math.abs(g.get('tl.t') - t1) < 1e-9, `back at t = ${g.get('tl.t')}`);
  // Arriving at t1 restores the "just after the look" snapshot. One more step back first switches to the
  // "just before the look" snapshot (Float32) and steps back from it; one step forward lands on that state again.
  g.eval('tlStepBack(); for (const p of particles) if (p.active) step(p); tl.t += DT;');
  const err = g.eval('(() => { let e = 0; const p = particles[0]; for (let k = 0; k < N; k++) e = Math.max(e, Math.abs(p.re[k] - __r1[k]), Math.abs(p.im[k] - __i1[k])); return e; })()');
  assert.ok(err < 1e-5, `deviation from the state before the measurement: ${err}`);
});

test('rewinding to the start of the history stops there and pauses', () => {
  const g = loadGame({ seed: 5 });
  g.frames(40);
  g.click('#rewindBtn');
  assert.equal(g.get('tl.rewinding'), true);
  g.frames(200);
  assert.equal(g.get('tl.rewinding'), false);
  assert.equal(g.get('paused'), true);
  assert.ok(g.get('tl.t') <= g.get('tl.snaps[0].t') + 1e-9);
  assert.deepEqual(g.errors(), []);
});

test('amplifiers never push the total probability above 1', () => {
  const g = loadGame({ seed: 3 });
  g.eval(`setScene('free'); clearAllNow(); tool = 'amp';
    for (let y = 10; y < LY - 10; y += 3) paint(LX * 0.45, y, LX * 0.55, y);
    tool = 'play'; addWave(particles[0], LX * 0.3, LY * 0.5, 0.9, 0, PACKET_SIGMA);`);
  assert.equal(g.eval('hasGain'), true);
  for (let n = 0; n < 120; n++) {
    g.frames(1);
    const s = norm(g);
    assert.ok(s <= 1 + 1e-12, `frame ${n}: Σ|ψ|² = ${s}`);
  }
  assert.ok(finite(g));
});

test('the entangled-pair solver conserves the norm of ψ(x₁, x₂) away from the edges', () => {
  const g = loadGame();
  g.eval('setScene("pair"); collidePair(); pair.mask.fill(1)');
  const n0 = g.eval('(() => { let s = 0; for (let k = 0; k < PN; k++) s += pair.re[k] ** 2 + pair.im[k] ** 2; return s; })()');
  g.eval('for (let s = 0; s < 400; s++) pairStep()');
  const n1 = g.eval('(() => { let s = 0; for (let k = 0; k < PN; k++) s += pair.re[k] ** 2 + pair.im[k] ** 2; return s; })()');
  assert.ok(Math.abs(n0 - 1) < 1e-12 && Math.abs(n1 - 1) < 1e-9, `${n0} → ${n1}`);
});

test('the potential phases are exactly exp(−iV·Δt/2), with the Zeno ring and the mic noise as defined', () => {
  const g = emptyGame();
  const check = label => {
    const r = JSON.parse(g.eval(`(() => {
      let phase = 0, noise = 0, zring = 0;
      for (let j = 0; j < NY; j++) { const y = (j + 0.5) * DY;
        for (let i = 0; i < NX; i++) { const k = j * NX + i, ph = -Vtot[k] * DT / 2;
          // phases: bit for bit what cos/sin give
          if (!Object.is(PcU[k], Math.cos(ph)) || !Object.is(PsU[k], Math.sin(ph))) phase++;
          if (Pc[k] !== PcU[k] * Damp[k] || Ps[k] !== PsU[k] * Damp[k]) phase++;
          // the potential itself, from the definitions
          let V = Vbase[k] + Vwall[k], ring = 0;
          if (zeno.on) { const r = Math.hypot(i + 0.5 - zeno.x, y - zeno.y) - ZENO_R - 3; if (r > -5 && r < 5) ring = WALL_V * Math.exp(-r * r / 3); }
          let s = 0; if (noiseAmp > 0.01) for (const w of noiseWaves) s += Math.cos(w.kx * i + w.ky * y - w.w * simTime + w.ph);
          const want = V + ring + noiseAmp * s * 0.41 * (noiseAmp > 0.01);
          noise = Math.max(noise, Math.abs(Vtot[k] - want));
          if (ring > 1e-3) zring++;
        } }
      return JSON.stringify({ phase, noise, zring }); })()`));
    assert.equal(r.phase, 0, `${label}: phases`);
    assert.ok(r.noise < 1e-12, `${label}: potential off by ${r.noise}`);
    return r;
  };
  g.eval('setScene("trap"); rebuildPotential()'); check('trap');
  g.eval('setScene("stadium"); tool = "absorb"; paint(40, 30, 90, 30); tool = "amp"; paint(100, 90, 160, 90); tool = "gate"; paint(30, 100, 60, 120); tool = "play"; rebuildPotential()');
  check('materials');
  g.eval('zeno.on = true; zeno.x = 100.3; zeno.y = 57.7; rebuildPotential()');
  assert.ok(check('Zeno ring').zring > 100, 'the ring is there');
  g.eval('noiseAmp = 0.9; simTime = 321.5; rebuildPotential()'); check('mic noise');
  g.eval('zeno.on = false; noiseAmp = 0; rebuildPotential()'); check('noise off again');
});
