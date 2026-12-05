'use strict';

/*
 * Unit tests: goertzel() and analyzeDTMF() in js/dsp.js.
 *
 * goertzel(samples, f, fs = 8000):
 *   k = round(N f / fs), coeff = 2 cos(2 pi k / N), standard recursion,
 *   power = s1^2 + s2^2 - coeff s1 s2, clamped at 0.
 * Mathematically this equals |X[k]|^2, the N-point DFT power at integer bin k.
 * For x[n] = A sin(2 pi k n / N + phi) with 0 < k < N/2: |X[k]|^2 = (A N / 2)^2.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const M = require('../harness/metrics');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { goertzel, analyzeDTMF } = app.api;

const DTMF_FREQUENCIES = [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES];
const N = 320;
const FS = 8000;

// Upper bound (dB) on how far the measured loss can sit from the Dirichlet
// prediction because of the negative-frequency image of a real sinusoid:
// image magnitude <= 1 / (N sin(pi (2k + delta) / N)) relative to A N / 2.
function imageBoundDb(frequency, n = N, fs = FS) {
    const q = M.binQuantization(frequency, n, fs);
    const image = 1 / (n * Math.sin(Math.PI * (2 * q.k + q.deltaBins) / n));
    return 20 * Math.log10(1 + image / q.gain);
}

function lossDb(frequency, amplitude = 1) {
    const x = S.sine({ freq: frequency, amp: amplitude, n: N, fs: FS });
    return M.db10(goertzel(x, frequency) / Math.pow(amplitude * N / 2, 2));
}

H.unitCase({
    id: 'G-01', kind: 'SPEC',
    title: 'exact-bin sinusoid gives power (A N / 2)^2',
    fn: 'goertzel (js/dsp.js)',
    expect: 'x = A sin(2 pi k n/N + phi), 0<k<N/2  =>  |X[k]|^2 = (A N/2)^2; tolerance 1e-6 relative (float32 input)'
}, () => {
    for (const { amp, k, phase } of [
        { amp: 1, k: 40, phase: 0 },        // 1000 Hz
        { amp: 0.5, k: 31, phase: 1.1 },    // 775 Hz
        { amp: 0.03, k: 65, phase: -2.0 },  // 1625 Hz
        { amp: 0.9, k: 1, phase: 0.3 }      // 25 Hz
    ]) {
        const f = k * FS / N;
        const x = S.sine({ freq: f, amp, phase, n: N, fs: FS });
        H.assertRelClose(goertzel(x, f), Math.pow(amp * N / 2, 2), 1e-6, `k=${k}`);
    }
});

H.unitCase({
    id: 'G-02', kind: 'SPEC',
    title: 'equals an independent direct DFT |X[k]|^2 on random signals',
    fn: 'goertzel (js/dsp.js)',
    expect: 'goertzel(x, f) = |sum x[n] e^{-j 2 pi k n / N}|^2 with k = round(N f / fs); |error| <= 1e-9 * N * energy'
}, () => {
    for (const n of [205, 320, 400]) {
        const rng = new Rng(deriveSeed('G-02', n));
        const x = S.whiteNoise({ sigma: 0.3, n }, rng);
        const scale = 1e-9 * n * H.energy(x);
        for (const f of DTMF_FREQUENCIES) {
            const k = Math.round(n * f / FS);
            const reference = H.dftBinPower(x, k);
            const measured = goertzel(x, f);
            assert.ok(Math.abs(measured - reference) <= scale,
                `N=${n} f=${f}: goertzel ${measured} vs DFT ${reference}`);
        }
    }
});

H.unitCase({
    id: 'G-03', kind: 'CHAR',
    title: 'target frequency is rounded to a bin: 1325, 1330 and 1336 Hz give identical results',
    fn: 'goertzel (js/dsp.js)',
    expect: 'round(320*1325/8000) = round(320*1330/8000) = round(320*1336/8000) = 53, so the three calls run the same computation',
    actual: 'the function measures bin 53 (1325 Hz) whatever target in [1312.5, 1337.5) is requested'
}, () => {
    const x = S.whiteNoise({ sigma: 0.2, n: N }, new Rng(deriveSeed('G-03')));
    const at1325 = goertzel(x, 1325);
    assert.equal(goertzel(x, 1330), at1325);
    assert.equal(goertzel(x, 1336), at1325);
    assert.notEqual(goertzel(x, 1338), at1325); // round(53.52) = 54
});

H.unitCase({
    id: 'G-04', kind: 'CHAR',
    title: 'frequency response is the rectangular-window Dirichlet kernel (nulls 1 bin apart)',
    fn: 'goertzel (js/dsp.js)',
    expect: 'target 1000 Hz (k=40), tone at 1000 + d*25 Hz: integer d -> power 0 (orthogonal bins); ' +
        'fractional d -> 20log10|sin(pi d)/(N sin(pi d/N))| within the image bound',
    actual: 'no window is applied, so the response has -13 dB sidelobes and nulls at every other bin'
}, () => {
    const peak = Math.pow(N / 2, 2);
    for (const d of [1, 2, 3, -1]) {
        const x = S.sine({ freq: 1000 + d * 25, n: N, fs: FS });
        assert.ok(goertzel(x, 1000) < 1e-12 * peak, `d=${d}`);
    }
    for (const d of [0.25, 0.5, 0.75, 1.5, 2.5, -0.5]) {
        const f = 1000 + d * 25;
        const x = S.sine({ freq: f, n: N, fs: FS });
        const measured = M.db10(goertzel(x, 1000) / peak);
        const predicted = 20 * Math.log10(
            Math.abs(Math.sin(Math.PI * d) / (N * Math.sin(Math.PI * d / N))));
        const image = 1 / (N * Math.sin(Math.PI * (80 + d) / N));
        const gain = Math.pow(10, predicted / 20);
        const bound = 20 * Math.log10(1 + image / gain) + 1e-3;
        H.assertClose(measured, predicted, bound, `d=${d}`);
    }
});

H.unitCase({
    id: 'G-05', kind: 'CHAR',
    title: 'scalloping loss at the 8 nominal DTMF frequencies (N = 320) matches the bin-offset prediction',
    fn: 'goertzel (js/dsp.js)',
    expect: 'loss = 20log10|D(delta)|, delta = (f - k fs/N) N/fs (harness binQuantization), within the analytic image bound',
    actual: 'losses -0.20, -0.59, -0.10, -1.98, -1.95, -2.96, -0.10, -1.54 dB for 697...1633 Hz'
}, () => {
    for (const f of DTMF_FREQUENCIES) {
        const predicted = M.binQuantization(f, N, FS).scallopingLossDb;
        H.assertClose(lossDb(f), predicted, imageBoundDb(f) + 1e-3, `${f} Hz`);
    }
});

H.unitCase({
    id: 'G-06', kind: 'SPEC',
    title: `on-frequency DTMF tones are measured within ${H.REQUIREMENTS.goertzelMaxLossDb} dB of ideal power`,
    fn: 'goertzel (js/dsp.js), as used with N = 320 by validateDTMFFrame',
    expect: `|10log10(goertzel / (A N/2)^2)| <= ${H.REQUIREMENTS.goertzelMaxLossDb} dB for all 8 frequencies`,
    actual: 'integer-bin rounding loses up to 2.96 dB (1336 Hz); 5 of 8 frequencies exceed 0.5 dB',
    knownFailure: 'integer-bin Goertzel; 770, 941, 1209, 1336 and 1633 Hz exceed the 0.5 dB limit'
}, () => {
    const failing = DTMF_FREQUENCIES
        .map(f => ({ f, loss: lossDb(f) }))
        .filter(({ loss }) => Math.abs(loss) > H.REQUIREMENTS.goertzelMaxLossDb);
    assert.deepEqual(failing, [], `frequencies over limit: ${failing.map(x => `${x.f} Hz ${x.loss.toFixed(2)} dB`).join(', ')}`);
});

H.unitCase({
    id: 'G-07', kind: 'SPEC',
    title: 'DC is rejected at every DTMF bin (N = 320)',
    fn: 'goertzel (js/dsp.js)',
    expect: 'a constant has no energy at bins k != 0, so power <= 1e-12 (c N)^2; adding DC to a tone changes its power by <= 1e-9 relative'
}, () => {
    const c = 0.7;
    const dc = new Float32Array(N).fill(c);
    for (const f of DTMF_FREQUENCIES) {
        assert.ok(goertzel(dc, f) <= 1e-12 * Math.pow(c * N, 2), `${f} Hz`);
    }
    // Float64Array so that adding the offset introduces no float32 rounding.
    const tone = Float64Array.from(S.sine({ freq: 1000, amp: 0.4, n: N, fs: FS }));
    const withDc = tone.map(v => v + 0.25);
    H.assertRelClose(goertzel(withDc, 1000), goertzel(tone, 1000), 1e-9);
});

H.unitCase({
    id: 'G-08', kind: 'CHAR',
    title: 'very short frames round the target to bin 0 and measure DC instead',
    fn: 'goertzel (js/dsp.js)',
    expect: 'N = 5, f = 697: k = round(0.4356) = 0, coeff = 2, power = (sum x)^2 = 25 for x = ones(5); ' +
        'N = 10: k = round(0.87) = 1 (800 Hz), DC has no energy there -> 0',
    actual: 'returns 25 and 0 respectively; not reachable from the decoder, which always uses N = 320'
}, () => {
    H.assertClose(goertzel(new Float32Array(5).fill(1), 697), 25, 1e-12);
    H.assertClose(goertzel(new Float32Array(10).fill(1), 697), 0, 1e-12);
});

H.unitCase({
    id: 'G-09', kind: 'CHAR',
    title: 'empty input returns 0; a single sample returns its square',
    fn: 'goertzel (js/dsp.js)',
    expect: 'N = 0 -> early return 0; N = 1 -> k = 0, power = x[0]^2',
    actual: 'as expected'
}, () => {
    assert.equal(goertzel(new Float32Array(0), 697), 0);
    assert.equal(goertzel([], 1209), 0);
    H.assertClose(goertzel(new Float32Array([0.5]), 941), 0.25, 1e-15);
});

H.unitCase({
    id: 'G-10', kind: 'SPEC',
    title: 'power scales with amplitude squared and (exact bin) with N squared',
    fn: 'goertzel (js/dsp.js)',
    expect: 'goertzel(c x) = c^2 goertzel(x) (c = 2, 0.25 are exact in float32, so 1e-12 relative); ' +
        'exact-bin power for N = 160 is 1/4 of N = 320'
}, () => {
    const x = S.whiteNoise({ sigma: 0.2, n: N }, new Rng(deriveSeed('G-10')));
    for (const c of [2, 0.25]) {
        const scaled = x.map(v => v * c);
        for (const f of [697, 1336]) {
            H.assertRelClose(goertzel(scaled, f), c * c * goertzel(x, f), 1e-12, `c=${c} f=${f}`);
        }
    }
    const long = goertzel(S.sine({ freq: 1000, n: 320, fs: FS }), 1000);
    const short = goertzel(S.sine({ freq: 1000, n: 160, fs: FS }), 1000);
    H.assertRelClose(short / long, 0.25, 1e-6);
});

H.unitCase({
    id: 'G-11', kind: 'SPEC',
    title: 'exact-bin power does not depend on phase',
    fn: 'goertzel (js/dsp.js)',
    expect: '|X[k]|^2 is phase invariant; 16 phases agree within 1e-6 relative'
}, () => {
    const reference = Math.pow(0.6 * N / 2, 2);
    for (let p = 0; p < 16; p++) {
        const x = S.sine({ freq: 1475, amp: 0.6, phase: p * Math.PI / 8, n: N, fs: FS });
        H.assertRelClose(goertzel(x, 1475), reference, 1e-6, `phase ${p}`);
    }
});

H.unitCase({
    id: 'G-12', kind: 'SPEC',
    title: 'power is never negative',
    fn: 'goertzel (js/dsp.js)',
    expect: '|X[k]|^2 >= 0; the code clamps rounding error with Math.max(0, power)'
}, () => {
    const rng = new Rng(deriveSeed('G-12'));
    for (let trial = 0; trial < 200; trial++) {
        const x = S.whiteNoise({ sigma: 1e-3 + rng.next(), n: 1 + rng.int(400) }, rng);
        for (const f of DTMF_FREQUENCIES) {
            assert.ok(goertzel(x, f) >= 0);
        }
    }
    assert.ok(goertzel(new Float32Array(N), 697) >= 0);
});

H.unitCase({
    id: 'G-13', kind: 'SPEC',
    title: 'sampleRate argument is honoured',
    fn: 'goertzel (js/dsp.js)',
    expect: 'fs = 16000, N = 320, 2000 Hz -> k = 40 (exact bin) -> (A N/2)^2; at the default 8000 Hz the same call ' +
        'measures bin 80, which for this tone is ~0 (|goertzel - DFT bin 80| <= 1e-9 N energy, as in G-02)'
}, () => {
    const x = S.sine({ freq: 2000, amp: 1, n: N, fs: 16000 });
    H.assertRelClose(goertzel(x, 2000, 16000), Math.pow(N / 2, 2), 1e-6);
    const atDefaultRate = goertzel(x, 2000);
    assert.ok(Math.abs(atDefaultRate - H.dftBinPower(x, 80)) <= 1e-9 * N * H.energy(x));
    assert.ok(atDefaultRate < 1e-9 * Math.pow(N / 2, 2));
});

H.unitCase({
    id: 'G-14', kind: 'CHAR',
    title: 'analyzeDTMF returns goertzel power for exactly the 8 DTMF frequencies',
    fn: 'analyzeDTMF (js/dsp.js)',
    expect: 'object keyed 697...1633 whose values equal goertzel(samples, f, fs); fs is forwarded',
    actual: 'as expected'
}, () => {
    const x = S.whiteNoise({ sigma: 0.2, n: N }, new Rng(deriveSeed('G-14')));
    const powers = analyzeDTMF(x);
    assert.deepEqual(Object.keys(powers).map(Number).sort((a, b) => a - b), DTMF_FREQUENCIES);
    for (const f of DTMF_FREQUENCIES) {
        assert.equal(powers[f], goertzel(x, f));
        assert.equal(analyzeDTMF(x, 16000)[f], goertzel(x, f, 16000));
    }
});
