'use strict';

/*
 * Unit tests: resampleAudio(input, originalRate, targetRate = 8000) in js/decoder.js.
 *
 * Implementation: if rates are equal, copy. Otherwise ratio = orig/target,
 * output length floor(L / ratio), y[i] = linear interpolation of x at
 * position i * ratio (next index clamped to L - 1). No low-pass filter.
 *
 * Analytic expectations used below:
 * - Integer ratio R: position i R is an integer, so y[i] = x[i R] exactly
 *   (plain decimation). A tone at f_in > target/2 then appears at its alias
 *   |f_in - m * target| with unchanged amplitude.
 * - Non-integer ratio: for a sinusoid with step w = 2 pi f / orig, the
 *   coherent gain lies between min_mu Re{((1-mu) + mu e^{jw}) e^{-j mu w}}
 *   and 1 (see linearInterpolationGainLowerBound in _helpers.js).
 * - All tests use 1 s of output (8000 samples) so integer frequencies have
 *   whole cycles and DFT amplitude estimates have no leakage.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { resampleAudio } = app.api;
const TARGET = 8000;

function resampleTone(frequency, rate, amp = 1) {
    return resampleAudio(S.sine({ freq: frequency, amp, n: rate, fs: rate }), rate, TARGET);
}

H.unitCase({
    id: 'RS-01', kind: 'SPEC',
    title: 'output length is floor(L * target / original)',
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'integer-exact floor(L * 8000 / fs) at 6 rates, for 60 seeded lengths plus every length within ±2 of a ' +
        'multiple of fs/gcd (where L*8000/fs is an integer and off-by-one errors would appear). The reference is exact: ' +
        'a non-integer L*8000/fs is at least 1/fs from an integer, far above float64 rounding'
}, () => {
    const big = new Float32Array(200000);
    const rng = new Rng(deriveSeed('RS-01'));
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    for (const rate of [11025, 16000, 22050, 32000, 44100, 48000]) {
        const period = rate / gcd(rate, TARGET);
        const lengths = Array.from({ length: 60 }, () => 1 + rng.int(big.length));
        for (let m = 1; m * period + 2 <= big.length && m <= 40; m++) {
            for (let d = -2; d <= 2; d++) lengths.push(m * period + d);
        }
        for (const L of lengths) {
            const expected = Math.floor(L * TARGET / rate);
            assert.equal(resampleAudio(big.subarray(0, L), rate, TARGET).length, expected, `${rate} Hz, L=${L}`);
        }
    }
    assert.equal(resampleAudio(new Float32Array(1000), 48000, TARGET).length, 166);
});

H.unitCase({
    id: 'RS-02', kind: 'SPEC',
    title: 'equal rates return an independent, identical copy',
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'same values, new array object, input untouched; plain arrays become Float32Array'
}, () => {
    const input = S.whiteNoise({ sigma: 0.3, n: 500 }, new Rng(deriveSeed('RS-02')));
    const before = Float32Array.from(input);
    const output = resampleAudio(input, 8000, 8000);
    assert.notEqual(output, input);
    assert.deepEqual(Float32Array.from(output), before);
    assert.deepEqual(input, before);
    const fromArray = resampleAudio([0.5, -0.25], 8000);
    assert.equal(Object.prototype.toString.call(fromArray), '[object Float32Array]');
    assert.deepEqual([...fromArray], [0.5, -0.25]);
});

H.unitCase({
    id: 'RS-03', kind: 'SPEC',
    title: 'interpolation is exact on a linear ramp (non-integer ratio 44100 -> 8000)',
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'x[n] = n is linear, so y[i] = i * 5.5125 (1e-6 relative, float32 output)'
}, () => {
    const L = 44100;
    const ramp = Float32Array.from({ length: L }, (_, n) => n);
    const y = resampleAudio(ramp, 44100, TARGET);
    for (let i = 1; i < y.length; i++) {
        H.assertRelClose(y[i], i * 5.5125, 1e-6, `i=${i}`);
    }
    assert.equal(y[0], 0);
});

H.unitCase({
    id: 'RS-04', kind: 'CHAR',
    title: 'integer ratios are plain decimation: y[i] = x[R i] exactly',
    fn: 'resampleAudio (js/decoder.js)',
    expect: '48000 -> 8000 (R = 6) and 16000 -> 8000 (R = 2): fraction is always 0',
    actual: 'bit-identical to taking every R-th sample (no filtering of any kind)'
}, () => {
    for (const [rate, R] of [[48000, 6], [16000, 2]]) {
        const x = S.whiteNoise({ sigma: 0.5, n: 6000 }, new Rng(deriveSeed('RS-04', rate)));
        const y = resampleAudio(x, rate, TARGET);
        for (let i = 0; i < y.length; i++) {
            assert.equal(y[i], x[R * i], `${rate} i=${i}`);
        }
    }
});

H.unitCase({
    id: 'RS-05', kind: 'CHAR',
    title: 'upsampling holds the last sample instead of extrapolating',
    fn: 'resampleAudio (js/decoder.js)',
    expect: '4000 -> 8000 on x[n] = n: y[2m] = m, y[2m+1] = m + 0.5, but the final output (position L - 0.5) clamps to x[L-1]',
    actual: 'length 2L; last value equals x[L-1]'
}, () => {
    const L = 100;
    const ramp = Float32Array.from({ length: L }, (_, n) => n);
    const y = resampleAudio(ramp, 4000, TARGET);
    assert.equal(y.length, 2 * L);
    assert.equal(y[10], 5);
    assert.equal(y[11], 5.5);
    assert.equal(y[2 * L - 1], L - 1);
});

H.unitCase({
    id: 'RS-06', kind: 'SPEC',
    title: 'in-band tones keep their frequency, with gain within the linear-interpolation bound',
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'for f in {697, 1209, 1633} and fs in {48000, 44100, 22050, 11025}: amplitude at f in [lowerBound - 1e-4, 1 + 1e-4] ' +
        'and < 1e-3 at f +- 1 Hz (no frequency shift)'
}, () => {
    for (const rate of [48000, 44100, 22050, 11025]) {
        for (const f of [697, 1209, 1633]) {
            const y = resampleTone(f, rate);
            assert.equal(y.length, TARGET);
            const bound = H.linearInterpolationGainLowerBound(2 * Math.PI * f / rate);
            const amplitude = H.dftAt(y, f, TARGET).amplitude;
            assert.ok(amplitude >= bound - 1e-4 && amplitude <= 1 + 1e-4,
                `${rate}/${f}: amplitude ${amplitude}, bound ${bound}`);
            assert.ok(H.dftAt(y, f - 1, TARGET).amplitude < 1e-3, `${rate}/${f} -1 Hz`);
            assert.ok(H.dftAt(y, f + 1, TARGET).amplitude < 1e-3, `${rate}/${f} +1 Hz`);
        }
    }
});

H.unitCase({
    id: 'RS-07', kind: 'SPEC',
    title: `pass-band gain within ±${H.REQUIREMENTS.resamplerPassbandDb} dB across the DTMF band`,
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'all 8 DTMF frequencies, source rates 11025, 22050, 44100, 48000 Hz',
    actual: 'linear interpolation droops with frequency: from 11025 Hz, -0.52 dB at 1477 Hz and -0.63 dB at 1633 Hz; other rates are within limits',
    knownFailure: 'linear interpolation is not flat at low source rates'
}, () => {
    const over = [];
    for (const rate of [48000, 44100, 22050, 11025]) {
        for (const f of [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES]) {
            const gainDb = 20 * Math.log10(H.dftAt(resampleTone(f, rate), f, TARGET).amplitude);
            if (Math.abs(gainDb) > H.REQUIREMENTS.resamplerPassbandDb) over.push(`${rate}/${f}: ${gainDb.toFixed(2)} dB`);
        }
    }
    assert.deepEqual(over, [], over.join(', '));
});

H.unitCase({
    id: 'RS-08', kind: 'CHAR',
    title: 'aliasing at 48 kHz: 6664 Hz becomes an exact, full-amplitude -1336 Hz tone',
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'y[i] = A sin(2 pi 6664 (6i) / 48000) = A sin(2 pi (8000 - 1336) i / 8000) = -A sin(2 pi 1336 i / 8000)',
    actual: 'matches the alias to within 1e-6 (float32 rounding): no attenuation at all'
}, () => {
    const y = resampleTone(6664, 48000, 0.5);
    const alias = Float32Array.from({ length: y.length }, (_, i) => -0.5 * Math.sin(2 * Math.PI * 1336 * i / 8000));
    assert.ok(H.maxAbsDifference(y, alias) < 1e-6);
});

H.unitCase({
    id: 'RS-09', kind: 'CHAR',
    title: 'aliasing at 44.1 kHz: images of 697 and 1336 Hz arrive with most of their amplitude',
    fn: 'resampleAudio (js/decoder.js)',
    expect: '8697 Hz -> 697 Hz and 9336 Hz -> 1336 Hz with amplitude >= the interpolation lower bound (0.81, 0.79)',
    actual: 'amplitudes 0.878 and 0.861 (-1.1 and -1.3 dB)'
}, () => {
    for (const [image, alias] of [[8697, 697], [9336, 1336]]) {
        const amplitude = H.dftAt(resampleTone(image, 44100), alias, TARGET).amplitude;
        const bound = H.linearInterpolationGainLowerBound(2 * Math.PI * image / 44100);
        assert.ok(amplitude >= bound - 1e-3 && amplitude <= 1 + 1e-4, `${image} -> ${alias}: ${amplitude} (bound ${bound})`);
    }
});

H.unitCase({
    id: 'RS-10', kind: 'SPEC',
    title: `components above 4 kHz are attenuated by at least ${H.REQUIREMENTS.resamplerAliasRejectionDb} dB`,
    fn: 'resampleAudio (js/decoder.js)',
    expect: 'sampling theorem: content above the new Nyquist frequency must be low-pass filtered before decimation; ' +
        'images 6664 Hz (48 kHz), 8697 and 9336 Hz (44.1 kHz) at least 40 dB down at their alias frequency',
    actual: 'rejection 0.00 dB, 1.13 dB and 1.30 dB',
    knownFailure: 'no anti-aliasing filter'
}, () => {
    const weak = [];
    for (const [rate, image, alias] of [[48000, 6664, 1336], [44100, 8697, 697], [44100, 9336, 1336]]) {
        const rejectionDb = -20 * Math.log10(H.dftAt(resampleTone(image, rate), alias, TARGET).amplitude);
        if (rejectionDb < H.REQUIREMENTS.resamplerAliasRejectionDb) weak.push(`${rate}/${image}: ${rejectionDb.toFixed(2)} dB`);
    }
    assert.deepEqual(weak, [], `insufficient rejection: ${weak.join(', ')}`);
});
