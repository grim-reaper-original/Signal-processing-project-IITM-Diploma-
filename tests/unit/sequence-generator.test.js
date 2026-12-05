'use strict';

/*
 * Unit tests: generateSequence(sequence, duration, pause, amplitude) in js/encoder.js.
 *
 * Implementation: T = floor(8000 d/1000), P = floor(8000 p/1000), K keys,
 * output length K T + (K - 1) P; tone i is written at offset i (T + P);
 * the gaps are left at zero; keys must be in "123456789*0#".
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');

const app = H.getApp();
const { generateSequence, generateDTMFTone } = app.api;

const samples = ms => Math.floor(8000 * ms / 1000);

H.unitCase({
    id: 'SQ-01', kind: 'SPEC',
    title: 'length is K T + (K - 1) P with no leading or trailing silence',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'T = floor(8 d), P = floor(8 p) samples; checked for several K, d, p including fractional ms'
}, () => {
    for (const [seq, d, p] of [
        ['1', 200, 100], ['12', 200, 100], ['123456789*0#', 50, 40],
        ['99', 12.3456, 7.77], ['5', 40, 0], ['00', 40, 0]
    ]) {
        const K = seq.length;
        assert.equal(generateSequence(seq, d, p, 0.5).length,
            K * samples(d) + (K - 1) * samples(p), `${seq} ${d} ${p}`);
    }
});

H.unitCase({
    id: 'SQ-02', kind: 'SPEC',
    title: 'each tone sits at offset i (T + P) and every gap sample is exactly zero',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'segment i equals generateDTMFTone(key_i, d, A) bit for bit; gaps are all 0'
}, () => {
    const seq = '1#5*';
    const d = 60;
    const p = 35;
    const T = samples(d);
    const P = samples(p);
    const x = generateSequence(seq, d, p, 0.7);
    [...seq].forEach((key, i) => {
        const start = i * (T + P);
        assert.deepEqual(
            Float32Array.from(x.subarray(start, start + T)),
            Float32Array.from(generateDTMFTone(key, d, 0.7)), `tone ${i}`);
        if (i < seq.length - 1) {
            assert.ok(x.subarray(start + T, start + T + P).every(v => v === 0), `gap ${i}`);
        }
    });
});

H.unitCase({
    id: 'SQ-03', kind: 'SPEC',
    title: 'matches the independent harness sequence generator',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'max |app - harness dtmfSequence| < 1e-6'
}, () => {
    const fromApp = generateSequence('8675309', 70, 30, 0.4);
    const reference = S.dtmfSequence('8675309', { toneMs: 70, pauseMs: 30, amplitude: 0.4 });
    assert.ok(H.maxAbsDifference(fromApp, reference) < 1e-6);
});

H.unitCase({
    id: 'SQ-04', kind: 'CHAR',
    title: 'invalid sequences throw "Enter a valid DTMF sequence."',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'empty input or any character outside "123456789*0#" is rejected',
    actual: "'' , 'A', 'D', 'a', '1 2', ' 1' (no trimming here; app.js trims first), '12x' all throw"
}, () => {
    for (const bad of ['', 'A', 'D', 'a', '1 2', ' 1', '12x']) {
        assert.throws(() => generateSequence(bad, 100, 50, 0.5), /Enter a valid DTMF sequence\./, JSON.stringify(bad));
    }
});

H.unitCase({
    id: 'SQ-05', kind: 'CHAR',
    title: 'non-string input throws TypeError; length is not limited',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'sequence.split is required; the 20-character limit exists only in the HTML input',
    actual: 'generateSequence(12, ...) throws TypeError; a 100-digit string is accepted'
}, () => {
    H.assertThrowsNamed(() => generateSequence(12, 100, 50, 0.5), 'TypeError', /split is not a function/);
    const long = '1234567890'.repeat(10);
    assert.equal(generateSequence(long, 10, 0, 0.5).length, 100 * 80);
});

H.unitCase({
    id: 'SQ-06', kind: 'CHAR',
    title: 'zero duration produces only the pauses',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'T = 0 -> length (K - 1) P, all zeros',
    actual: '"12" with d = 0, p = 10 ms gives 80 zero samples'
}, () => {
    const x = generateSequence('12', 0, 10, 0.5);
    assert.equal(x.length, 80);
    assert.ok(x.every(v => v === 0));
});

H.unitCase({
    id: 'SQ-07', kind: 'CHAR',
    title: 'a small negative pause silently overlaps tones; a large one throws RangeError',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'p = -10 ms -> P = -80: length 2*1600 - 80 = 3120, tone 2 written at 1520 over the end of tone 1; ' +
        'p = -300 ms -> P = -2400: second offset -800 -> Float32Array.set throws',
    actual: 'as derived: no validation, behaviour depends on how negative the pause is'
}, () => {
    const x = generateSequence('12', 200, -10, 0.5);
    assert.equal(x.length, 3120);
    assert.deepEqual(Float32Array.from(x.subarray(1520)), Float32Array.from(generateDTMFTone('2', 200, 0.5)));
    H.assertThrowsNamed(() => generateSequence('12', 200, -300, 0.5), 'RangeError', /offset is out of bounds/);
});

H.unitCase({
    id: 'SQ-08', kind: 'CHAR',
    title: 'NaN duration or pause throws RangeError; NaN amplitude yields NaN samples',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'NaN lengths make Float32Array.set offsets invalid; NaN amplitude propagates through the sine sum',
    actual: 'duration/pause NaN -> RangeError "offset is out of bounds"; amplitude NaN -> buffer of NaN, no error'
}, () => {
    H.assertThrowsNamed(() => generateSequence('12', NaN, 10, 0.5), 'RangeError', /offset is out of bounds/);
    H.assertThrowsNamed(() => generateSequence('12', 100, NaN, 0.5), 'RangeError', /offset is out of bounds/);
    const x = generateSequence('12', 100, 10, NaN);
    assert.ok(Number.isNaN(x[1]));
});

H.unitCase({
    id: 'SQ-09', kind: 'SPEC',
    title: 'negative pauses and non-finite numeric arguments are rejected with an error',
    fn: 'generateSequence (js/encoder.js)',
    expect: 'pause < 0, or a non-finite duration/pause/amplitude, throws (as the Play button validation in app.js intends)',
    actual: 'pause = -10 ms returns overlapping tones; amplitude NaN returns NaN samples',
    knownFailure: 'generateSequence does not validate its numeric arguments (Download WAV path calls it unvalidated)'
}, () => {
    assert.throws(() => generateSequence('12', 200, -10, 0.5));
    assert.throws(() => generateSequence('12', 200, 10, NaN));
    assert.throws(() => generateSequence('12', 200, 10, Infinity));
});
