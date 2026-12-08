'use strict';
// The from-scratch radix-2 FFT (makeFFT, fft1, fftCols, fft2) against a naive O(n²) DFT.
// Conventions in the game: forward uses e^{-2πi jk/n}, inverse uses e^{+2πi jk/n} and is NOT normalised
// (the 1/N lives in the kinetic propagator), so inverse(forward(x)) = n·x.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFunctions, loadGame, seededComplex, naiveDFT, maxAbsDiff, sumSq } = require('./harness.js');

// makeFFT and fft1 are pure, so they are extracted from index.html and run on their own.
// fft1 runs its butterflies through radix22, so that comes along too.
const { makeFFT, fft1 } = loadFunctions(['makeFFT', 'fft1', 'radix22']);
const SIZES = [4, 8, 16, 32, 128, 256, 1024];

function relErr(got, want) {
  const scale = Math.max(1e-300, Math.sqrt(sumSq(want.re, want.im) / want.re.length));
  return Math.max(maxAbsDiff(got.re, want.re), maxAbsDiff(got.im, want.im)) / scale;
}

test('fft1 matches the naive DFT, forward and inverse, for every size', () => {
  for (const n of SIZES) {
    const T = makeFFT(n);
    for (const inverse of [false, true]) {
      for (let seed = 1; seed <= 3; seed++) {
        const x = seededComplex(n, seed * 1000 + n);
        const want = naiveDFT(x.re, x.im, inverse);
        const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
        fft1(re, im, 0, 1, T, inverse);
        assert.ok(relErr({ re, im }, want) < 1e-12, `n=${n} inverse=${inverse}: rel err ${relErr({ re, im }, want)}`);
      }
    }
  }
});

test('fft1 handles purely real input, a delta and a single frequency exactly', () => {
  const n = 64, T = makeFFT(n);
  // delta at 0 → all ones
  let re = new Float64Array(n), im = new Float64Array(n); re[0] = 1;
  fft1(re, im, 0, 1, T, false);
  assert.ok(maxAbsDiff(re, new Float64Array(n).fill(1)) < 1e-15 && maxAbsDiff(im, new Float64Array(n)) < 1e-15);
  // e^{2πi·5j/n} → n at bin 5 only
  re = new Float64Array(n); im = new Float64Array(n);
  for (let j = 0; j < n; j++) { re[j] = Math.cos(2 * Math.PI * 5 * j / n); im[j] = Math.sin(2 * Math.PI * 5 * j / n); }
  fft1(re, im, 0, 1, T, false);
  for (let k = 0; k < n; k++) {
    assert.ok(Math.abs(re[k] - (k === 5 ? n : 0)) < 1e-12 && Math.abs(im[k]) < 1e-12, `bin ${k}`);
  }
  // real input → Hermitian spectrum X[n-k] = conj(X[k])
  const x = seededComplex(n, 99); x.im.fill(0);
  re = Float64Array.from(x.re); im = new Float64Array(n);
  fft1(re, im, 0, 1, T, false);
  for (let k = 1; k < n; k++) {
    assert.ok(Math.abs(re[k] - re[n - k]) < 1e-12 && Math.abs(im[k] + im[n - k]) < 1e-12, `hermitian at ${k}`);
  }
});

test('fft1 round trip: inverse(forward(x)) = n·x', () => {
  for (const n of SIZES) {
    const T = makeFFT(n), x = seededComplex(n, 7 + n);
    const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
    fft1(re, im, 0, 1, T, false); fft1(re, im, 0, 1, T, true);
    for (let j = 0; j < n; j++) { re[j] /= n; im[j] /= n; }
    assert.ok(Math.max(maxAbsDiff(re, x.re), maxAbsDiff(im, x.im)) < 1e-13, `n=${n}`);
  }
});

test("Parseval's theorem: Σ|X|² = n·Σ|x|²", () => {
  for (const n of SIZES) {
    const T = makeFFT(n), x = seededComplex(n, 31 * n);
    const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
    fft1(re, im, 0, 1, T, false);
    const a = sumSq(x.re, x.im) * n, b = sumSq(re, im);
    assert.ok(Math.abs(a - b) / a < 1e-13, `n=${n}: ${a} vs ${b}`);
  }
});

test('fft1 respects offset and stride (used for columns and for the 2-particle grid)', () => {
  const n = 32, stride = 5, off = 3, T = makeFFT(n);
  const len = off + stride * n + 4, x = seededComplex(len, 4242);
  const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
  const subRe = new Float64Array(n), subIm = new Float64Array(n);
  for (let j = 0; j < n; j++) { subRe[j] = x.re[off + j * stride]; subIm[j] = x.im[off + j * stride]; }
  fft1(re, im, off, stride, T, false);
  const want = naiveDFT(subRe, subIm, false);
  const gotRe = new Float64Array(n), gotIm = new Float64Array(n);
  for (let j = 0; j < n; j++) { gotRe[j] = re[off + j * stride]; gotIm[j] = im[off + j * stride]; }
  assert.ok(relErr({ re: gotRe, im: gotIm }, want) < 1e-12);
  // elements outside the strided set are untouched
  for (let i = 0; i < len; i++) {
    if (i >= off && (i - off) % stride === 0 && (i - off) / stride < n) continue;
    assert.equal(re[i], x.re[i]); assert.equal(im[i], x.im[i]);
  }
});

test('makeFFT tables: bit reversal is a permutation and the twiddles are e^{-2πik/n}', () => {
  for (const n of [8, 128, 256]) {
    const T = makeFFT(n);
    assert.equal(T.n, n);
    assert.deepEqual([...T.rev].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
    for (let i = 0; i < n; i++) assert.equal(T.rev[T.rev[i]], i);
    for (let k = 0; k < n / 2; k++) {
      assert.ok(Math.abs(T.cos[k] - Math.cos(2 * Math.PI * k / n)) < 1e-15);
      assert.ok(Math.abs(T.sin[k] - Math.sin(2 * Math.PI * k / n)) < 1e-15);
    }
  }
});

// ---- the 2D transforms run inside the real game (they use its NX × NY = 256 × 128 grid)
const game = loadGame();
const NX = game.get('NX'), NY = game.get('NY'), N = NX * NY;
const fft2 = game.get('fft2'), fftCols = game.get('fftCols');

// Reference 2D DFT done the separable way: naive DFT of every row, then of every column.
function naive2D(re, im, inverse) {
  const R = new Float64Array(N), I = new Float64Array(N);
  for (let y = 0; y < NY; y++) {
    const r = naiveDFT(re.subarray(y * NX, (y + 1) * NX), im.subarray(y * NX, (y + 1) * NX), inverse);
    R.set(r.re, y * NX); I.set(r.im, y * NX);
  }
  naiveCols(R, I, inverse);
  return { re: R, im: I };
}
function naiveCols(R, I, inverse) {
  const cr = new Float64Array(NY), ci = new Float64Array(NY);
  for (let x = 0; x < NX; x++) {
    for (let y = 0; y < NY; y++) { cr[y] = R[y * NX + x]; ci[y] = I[y * NX + x]; }
    const c = naiveDFT(cr, ci, inverse);
    for (let y = 0; y < NY; y++) { R[y * NX + x] = c.re[y]; I[y * NX + x] = c.im[y]; }
  }
}

test('fftCols matches a naive DFT down every column', () => {
  for (const inverse of [false, true]) {
    const x = seededComplex(N, inverse ? 11 : 12);
    const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
    fftCols(re, im, inverse);
    const wr = Float64Array.from(x.re), wi = Float64Array.from(x.im);
    naiveCols(wr, wi, inverse);
    assert.ok(relErr({ re, im }, { re: wr, im: wi }) < 1e-12, `inverse=${inverse}`);
  }
});

test('fft2 matches the separable naive 2D DFT, forward and inverse', () => {
  for (const inverse of [false, true]) {
    const x = seededComplex(N, inverse ? 21 : 22);
    const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
    fft2(re, im, inverse);
    const want = naive2D(x.re, x.im, inverse);
    assert.ok(relErr({ re, im }, want) < 1e-12, `inverse=${inverse}: ${relErr({ re, im }, want)}`);
  }
});

test('fft2 round trip and 2D Parseval', () => {
  const x = seededComplex(N, 5150);
  const re = Float64Array.from(x.re), im = Float64Array.from(x.im);
  fft2(re, im, false);
  const a = sumSq(x.re, x.im) * N, b = sumSq(re, im);
  assert.ok(Math.abs(a - b) / a < 1e-13, `Parseval ${a} vs ${b}`);
  fft2(re, im, true);
  for (let k = 0; k < N; k++) { re[k] /= N; im[k] /= N; }
  assert.ok(Math.max(maxAbsDiff(re, x.re), maxAbsDiff(im, x.im)) < 1e-13);
});

test('a plane wave on the grid lands in exactly one 2D bin', () => {
  const kxBin = 7, kyBin = NY - 3;                  // ky bin above NY/2 = a negative frequency
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const ph = 2 * Math.PI * (kxBin * x / NX + kyBin * y / NY);
    re[y * NX + x] = Math.cos(ph); im[y * NX + x] = Math.sin(ph);
  }
  fft2(re, im, false);
  for (let k = 0; k < N; k++) {
    const want = k === kyBin * NX + kxBin ? N : 0;
    assert.ok(Math.abs(re[k] - want) < 1e-8 && Math.abs(im[k]) < 1e-8, `bin ${k}`);
  }
});
