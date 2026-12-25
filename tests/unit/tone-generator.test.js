'use strict';

/*
 * Unit tests: generateDTMFTone(key, duration = 200, amplitude = 0.5) in js/dsp.js.
 *
 * Implementation: N = floor(8000 * duration / 1000),
 *   x[n] = amplitude * (sin(2 pi fL n/8000) + sin(2 pi fH n/8000)) / 2, float32.
 * So each component has amplitude A/2, |x| <= A, both phases start at 0.
 * Over a 1 s window (N = 8000) every integer-Hz frequency completes a whole
 * number of cycles, so DFT estimates at integer frequencies are exact
 * (no leakage) and the RMS is exactly A/2.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');

const app = H.getApp();
const { generateDTMFTone } = app.api;
const FS = 8000;

function peak(x) {
    let m = 0;
    for (const v of x) m = Math.max(m, Math.abs(v));
    return m;
}

H.unitCase({
    id: 'TG-01', kind: 'SPEC',
    title: 'length is floor(8000 * duration / 1000); defaults are 200 ms and amplitude 0.5',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: '200 -> 1600, 40 -> 320, 1000 -> 8000, 12.3456 -> 98, 0.1 -> 0, 0 -> 0; generateDTMFTone("5") equals generateDTMFTone("5", 200, 0.5)'
}, () => {
    for (const [ms, n] of [[200, 1600], [40, 320], [1000, 8000], [12.3456, 98], [0.1, 0], [0, 0]]) {
        assert.equal(generateDTMFTone('1', ms, 0.5).length, n, `${ms} ms`);
    }
    assert.deepEqual(Float32Array.from(generateDTMFTone('5')), Float32Array.from(generateDTMFTone('5', 200, 0.5)));
});

H.unitCase({
    id: 'TG-02', kind: 'SPEC',
    title: 'samples equal A (sin wL n + sin wH n) / 2 (independent harness generator)',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'max |app - reference| < 1e-6 (float32 rounding of values <= 1) for all 12 keys and A = 0.1, 0.5, 1'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        for (const amplitude of [0.1, 0.5, 1]) {
            const fromApp = generateDTMFTone(key, 200, amplitude);
            const reference = S.dtmfTone(key, { ms: 200, amplitude });
            assert.ok(H.maxAbsDifference(fromApp, reference) < 1e-6, `${key} A=${amplitude}`);
        }
    }
});

H.unitCase({
    id: 'TG-03', kind: 'SPEC',
    title: 'peak never exceeds A, and the RMS of a 1 s tone is A/2',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: '|sin a + sin b| <= 2 so |x| <= A; distinct integer-cycle sinusoids are orthogonal, so RMS^2 = 2 (A/2)^2 / 2 = A^2/4'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        const short = generateDTMFTone(key, 200, 0.5);
        assert.ok(peak(short) <= 0.5 * (1 + 1e-7), key);
        const long = generateDTMFTone(key, 1000, 0.5);
        H.assertRelClose(S.rms(long), 0.25, 1e-6, key);
    }
});

H.unitCase({
    id: 'TG-04', kind: 'SPEC',
    title: 'spectrum contains exactly the two key frequencies at amplitude A/2',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: '1 s tone: DFT amplitude A/2 (+-1e-5) at fL and fH, < 1e-5 at the six other DTMF frequencies, ' +
        'and (aL^2 + aH^2)/2 equals the mean square (Parseval) within 1e-5 relative, so nothing else is present'
}, () => {
    const all = [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES];
    for (const key of S.SUPPORTED_KEYS) {
        const { low, high } = S.keyFrequencies(key);
        const x = generateDTMFTone(key, 1000, 0.8);
        const aL = H.dftAt(x, low, FS).amplitude;
        const aH = H.dftAt(x, high, FS).amplitude;
        H.assertClose(aL, 0.4, 1e-5, `${key} low`);
        H.assertClose(aH, 0.4, 1e-5, `${key} high`);
        for (const f of all.filter(f => f !== low && f !== high)) {
            assert.ok(H.dftAt(x, f, FS).amplitude < 1e-5, `${key} leaks into ${f} Hz`);
        }
        const meanSquare = H.energy(x) / x.length;
        H.assertRelClose((aL * aL + aH * aH) / 2, meanSquare, 1e-5, `${key} Parseval`);
    }
});

H.unitCase({
    id: 'TG-05', kind: 'SPEC',
    title: 'tone frequencies are exact (error well below 0.01 Hz)',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'over 1 s, a tone at f + e has DFT amplitude (A/2) sinc(e) at f and about (A/2) e at f +- 1 Hz. ' +
        'Amplitude at f within 1e-5 of A/2 and < 1e-5 at f +- 1 Hz bound |e| below ~0.005 Hz'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        const { low, high } = S.keyFrequencies(key);
        const x = generateDTMFTone(key, 1000, 1);
        for (const f of [low, high]) {
            H.assertClose(H.dftAt(x, f, FS).amplitude, 0.5, 1e-5, `${key} ${f}`);
            assert.ok(H.dftAt(x, f - 1, FS).amplitude < 1e-5, `${key} ${f - 1}`);
            assert.ok(H.dftAt(x, f + 1, FS).amplitude < 1e-5, `${key} ${f + 1}`);
        }
    }
});

H.unitCase({
    id: 'TG-06', kind: 'CHAR',
    title: 'both components start at phase 0 (sine), so every tone starts at exactly 0',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'x[0] = A (sin 0 + sin 0)/2 = 0; DFT phase of a zero-phase sine over whole cycles is -pi/2',
    actual: 'as expected; there is no fade-in or fade-out, so tone edges are abrupt'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        const { low, high } = S.keyFrequencies(key);
        const x = generateDTMFTone(key, 1000, 0.5);
        assert.equal(x[0], 0);
        H.assertClose(H.dftAt(x, low, FS).phase, -Math.PI / 2, 1e-4, `${key} low phase`);
        H.assertClose(H.dftAt(x, high, FS).phase, -Math.PI / 2, 1e-4, `${key} high phase`);
    }
    // The last sample is generally far from 0: the tone is cut off abruptly.
    const tone = generateDTMFTone('1', 200, 0.5);
    assert.ok(Math.abs(tone[tone.length - 1]) > 0.01);
});

H.unitCase({
    id: 'TG-07', kind: 'SPEC',
    title: 'output is exactly linear in amplitude',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'scaling by 2 and by -1 is exact in IEEE arithmetic, so tone(2A) = 2 tone(A) and tone(-A) = -tone(A) bit for bit'
}, () => {
    for (const key of ['1', '5', '#']) {
        const base = Float32Array.from(generateDTMFTone(key, 100, 0.3));
        assert.deepEqual(Float32Array.from(generateDTMFTone(key, 100, 0.6)), base.map(v => 2 * v));
        assert.deepEqual(Float32Array.from(generateDTMFTone(key, 100, -0.3)), base.map(v => -v));
    }
});

H.unitCase({
    id: 'TG-08', kind: 'CHAR',
    title: 'amplitude is not limited: A = 2 produces samples near +-2',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'no clipping or validation in the generator, so peak approaches A',
    actual: 'peak of a 200 ms "1" tone at A = 2 is 1.998 (clipping only happens later, in createWavBlob)'
}, () => {
    const p = peak(generateDTMFTone('1', 200, 2));
    assert.ok(p > 1.9 && p <= 2, `peak ${p}`);
});

H.unitCase({
    id: 'TG-09', kind: 'CHAR',
    title: 'key validation: A-D are accepted, non-string keys and unknown keys throw',
    fn: 'generateDTMFTone (js/dsp.js) via getDTMFFrequencies',
    expect: 'getDTMFFrequencies returns null only for keys outside the 16-key table',
    actual: '"A" produces 697 + 1633 Hz although the encoder and decoder only support 12 keys; ' +
        '1 (number) and "X" throw Error("Invalid DTMF key: ...")'
}, () => {
    const a = generateDTMFTone('A', 1000, 1);
    H.assertClose(H.dftAt(a, 1633, FS).amplitude, 0.5, 1e-5);
    assert.throws(() => generateDTMFTone(1, 10), /Invalid DTMF key: 1/);
    assert.throws(() => generateDTMFTone('X', 10), /Invalid DTMF key: X/);
});

H.unitCase({
    id: 'TG-10', kind: 'CHAR',
    title: 'invalid durations: negative throws RangeError incidentally, NaN is rejected by the argument check',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'floor(8000 * -1 / 1000) = -8 -> new Float32Array(-8) throws; NaN fails the finite-argument check (P6-02)',
    actual: 'negative: RangeError "Invalid typed array length: -8" (no explicit check; not required by TG-11); ' +
        'NaN: RangeError "Tone duration and amplitude must be finite numbers." (before P6-02: silently returned 0 samples)'
}, () => {
    H.assertThrowsNamed(() => generateDTMFTone('1', -1, 0.5), 'RangeError', /Invalid typed array length: -8/);
    H.assertThrowsNamed(() => generateDTMFTone('1', NaN, 0.5), 'RangeError', /must be finite numbers/);
});

H.unitCase({
    id: 'TG-11', kind: 'SPEC',
    title: 'non-finite duration or amplitude is rejected with an error',
    fn: 'generateDTMFTone (js/dsp.js)',
    expect: 'generateDTMFTone("1", NaN), ("1", 100, NaN) and ("1", 100, Infinity) throw instead of returning an empty or NaN-filled buffer',
    actual: 'met since P6-02 (finite-argument check); before P6-02: NaN duration -> empty array; NaN amplitude -> 800 NaN samples; no error'
}, () => {
    assert.throws(() => generateDTMFTone('1', NaN, 0.5));
    assert.throws(() => generateDTMFTone('1', 100, NaN));
    assert.throws(() => generateDTMFTone('1', 100, Infinity));
});
