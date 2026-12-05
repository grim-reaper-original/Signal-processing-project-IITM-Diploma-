'use strict';

/*
 * Unit tests: calculateRMS (js/decoder.js) and calculateSignalRMS (js/noise.js).
 * Both compute sqrt(sum(x^2) / N). They are two copies of the same function.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { calculateRMS, calculateSignalRMS } = app.api;
const BOTH = [['calculateRMS', calculateRMS], ['calculateSignalRMS', calculateSignalRMS]];

H.unitCase({
    id: 'R-01', kind: 'SPEC',
    title: 'analytic values: constant, square wave, whole-cycle sine',
    fn: 'calculateRMS (js/decoder.js), calculateSignalRMS (js/noise.js)',
    expect: 'RMS(c) = |c|; RMS(+-a) = a; RMS(A sin) over whole cycles = A / sqrt(2) (1e-6 relative)'
}, () => {
    for (const [name, rms] of BOTH) {
        H.assertRelClose(rms(new Float64Array(100).fill(-0.3)), 0.3, 1e-12, name);
        H.assertRelClose(rms(Float64Array.from({ length: 64 }, (_, i) => (i % 2 ? 0.7 : -0.7))), 0.7, 1e-12, name);
        H.assertRelClose(rms(S.sine({ freq: 1000, amp: 0.8, ms: 100 })), 0.8 / Math.SQRT2, 1e-6, name);
    }
});

H.unitCase({
    id: 'R-02', kind: 'SPEC',
    title: 'agrees with the independent harness rms on random signals',
    fn: 'calculateRMS, calculateSignalRMS',
    expect: 'relative difference < 1e-12 over 50 seeded signals of random length'
}, () => {
    const rng = new Rng(deriveSeed('R-02'));
    for (let i = 0; i < 50; i++) {
        const x = S.whiteNoise({ sigma: rng.uniform(0.001, 2), n: 1 + rng.int(5000) }, rng);
        for (const [name, rms] of BOTH) {
            H.assertRelClose(rms(x), S.rms(x), 1e-12, name);
        }
    }
});

H.unitCase({
    id: 'R-03', kind: 'CHAR',
    title: 'the two implementations return identical values',
    fn: 'calculateRMS vs calculateSignalRMS',
    expect: 'same loop and formula, so bit-identical results',
    actual: 'identical (duplicate code)'
}, () => {
    const x = S.whiteNoise({ sigma: 0.1, n: 777 }, new Rng(deriveSeed('R-03')));
    assert.equal(calculateRMS(x), calculateSignalRMS(x));
});

H.unitCase({
    id: 'R-04', kind: 'CHAR',
    title: 'empty input returns NaN',
    fn: 'calculateRMS, calculateSignalRMS',
    expect: 'sqrt(0 / 0) = NaN',
    actual: 'NaN for both (the harness rms returns 0 instead, by design)'
}, () => {
    for (const [name, rms] of BOTH) {
        assert.ok(Number.isNaN(rms(new Float32Array(0))), name);
    }
});
