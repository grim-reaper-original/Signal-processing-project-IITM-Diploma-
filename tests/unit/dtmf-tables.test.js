'use strict';

/*
 * Unit tests: DTMF constants and keypad mappings in js/dsp.js
 *   DTMF, getDTMFFrequencies, getDTMFKey, detectDTMFFrequencies, decodeDTMFFrame
 *
 * Reference: the standard DTMF matrix (ITU-T Q.23)
 *            1209  1336  1477  1633 Hz
 *   697 Hz    1     2     3     A
 *   770 Hz    4     5     6     B
 *   852 Hz    7     8     9     C
 *   941 Hz    *     0     #     D
 * The harness table (tests/harness/signals.js) encodes this independently.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { getDTMFFrequencies, getDTMFKey, detectDTMFFrequencies, decodeDTMFFrame } = app.api;

function powersFor(lowPowers, highPowers) {
    const powers = {};
    S.LOW_FREQUENCIES.forEach((f, i) => { powers[f] = lowPowers[i]; });
    S.HIGH_FREQUENCIES.forEach((f, i) => { powers[f] = highPowers[i]; });
    return powers;
}

H.unitCase({
    id: 'T-01', kind: 'SPEC',
    title: 'constants: 8000 Hz sample rate and the standard DTMF frequencies and layout',
    fn: 'DTMF (js/dsp.js)',
    expect: 'low [697,770,852,941], high [1209,1336,1477,1633], keypad rows 123A/456B/789C/*0#D'
}, () => {
    const { DTMF } = app.constants();
    assert.equal(DTMF.sampleRate, 8000);
    assert.deepEqual(DTMF.lowFrequencies, [...S.LOW_FREQUENCIES]);
    assert.deepEqual(DTMF.highFrequencies, [...S.HIGH_FREQUENCIES]);
    assert.deepEqual(DTMF.keypad.map(row => row.join('')), [...S.KEYPAD_ROWS]);
});

H.unitCase({
    id: 'T-02', kind: 'SPEC',
    title: 'getDTMFFrequencies maps all 16 keys to their row/column frequencies',
    fn: 'getDTMFFrequencies (js/dsp.js)',
    expect: 'key -> { low, high } as in the standard matrix'
}, () => {
    for (const key of S.ALL_KEYS) {
        assert.deepEqual({ ...getDTMFFrequencies(key) }, S.keyFrequencies(key), key);
    }
});

H.unitCase({
    id: 'T-03', kind: 'CHAR',
    title: 'getDTMFFrequencies returns null for anything that is not one of the 16 key strings',
    fn: 'getDTMFFrequencies (js/dsp.js)',
    expect: 'strict string comparison against the keypad table',
    actual: "null for 'a' (lower case), '', '11', 'E', ' 1', the number 1, null and undefined"
}, () => {
    for (const bad of ['a', '', '11', 'E', ' 1', 1, null, undefined]) {
        assert.equal(getDTMFFrequencies(bad), null, JSON.stringify(bad));
    }
});

H.unitCase({
    id: 'T-04', kind: 'CHAR',
    title: 'getDTMFKey returns the 12 telephone keys and null for the A-D column',
    fn: 'getDTMFKey (js/dsp.js)',
    expect: 'inverse of the matrix for 0-9, *, #; the code deliberately returns null for A, B, C, D',
    actual: 'as expected: 12 keys decode, 4 (1633 Hz column) map to null'
}, () => {
    for (const key of S.ALL_KEYS) {
        const { low, high } = S.keyFrequencies(key);
        const expected = S.SUPPORTED_KEYS.includes(key) ? key : null;
        assert.equal(getDTMFKey(low, high), expected, key);
    }
});

H.unitCase({
    id: 'T-05', kind: 'SPEC',
    title: 'getDTMFKey rejects non-nominal and swapped frequencies',
    fn: 'getDTMFKey (js/dsp.js)',
    expect: 'only exact nominal values are valid; (700, 1209), (697, 1210), (1209, 697), (697, 697) -> null'
}, () => {
    assert.equal(getDTMFKey(700, 1209), null);
    assert.equal(getDTMFKey(697, 1210), null);
    assert.equal(getDTMFKey(1209, 697), null);
    assert.equal(getDTMFKey(697, 697), null);
    assert.equal(getDTMFKey(null, null), null);
});

H.unitCase({
    id: 'T-06', kind: 'SPEC',
    title: 'round trip key -> frequencies -> key for the 12 supported keys',
    fn: 'getDTMFFrequencies + getDTMFKey (js/dsp.js)',
    expect: 'getDTMFKey(getDTMFFrequencies(k)) = k'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        const { low, high } = getDTMFFrequencies(key);
        assert.equal(getDTMFKey(low, high), key);
    }
});

H.unitCase({
    id: 'T-07', kind: 'CHAR',
    title: 'detectDTMFFrequencies picks the strongest frequency in each group, first one on ties',
    fn: 'detectDTMFFrequencies (js/dsp.js) (not called by the application)',
    expect: 'arg max per group using strict ">" from 0, so ties keep the earlier frequency and all-zero groups give null',
    actual: 'as expected; no threshold or ratio test is applied'
}, () => {
    const result = detectDTMFFrequencies(powersFor([1, 5, 2, 0], [0, 0, 9, 3]));
    assert.deepEqual({ ...result }, { lowFrequency: 770, highFrequency: 1477, lowPower: 5, highPower: 9 });

    const tie = detectDTMFFrequencies(powersFor([4, 4, 1, 1], [2, 7, 7, 0]));
    assert.equal(tie.lowFrequency, 697);
    assert.equal(tie.highFrequency, 1336);

    assert.equal(detectDTMFFrequencies(powersFor([0, 0, 0, 0], [1, 0, 0, 0])), null);
    assert.equal(detectDTMFFrequencies(powersFor([1, 0, 0, 0], [0, 0, 0, 0])), null);

    // Tiny powers still count: there is no absolute threshold.
    const tiny = detectDTMFFrequencies(powersFor([1e-30, 0, 0, 0], [0, 1e-30, 0, 0]));
    assert.equal(tiny.lowFrequency, 697);
    assert.equal(tiny.highFrequency, 1336);
});

H.unitCase({
    id: 'T-08', kind: 'CHAR',
    title: 'decodeDTMFFrame decodes clean tones, but returns a key for any non-silent frame',
    fn: 'decodeDTMFFrame (js/dsp.js) (not called by the application)',
    expect: 'clean 320-sample tone -> its key; all zeros -> key null and detected null',
    actual: 'with no RMS or dominance checks, a seeded white-noise frame is also assigned a key'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        assert.equal(decodeDTMFFrame(S.dtmfTone(key, { n: 320 })).key, key);
    }
    const silent = decodeDTMFFrame(new Float32Array(320));
    assert.equal(silent.key, null);
    assert.equal(silent.detected, null);

    const noise = S.whiteNoise({ sigma: 0.1, n: 320 }, new Rng(deriveSeed('T-08')));
    const result = decodeDTMFFrame(noise);
    assert.notEqual(result.detected, null);
    assert.ok(typeof result.key === 'string' || result.key === null);
    // The pair chosen is simply the per-group maxima of the noise spectrum.
    const lows = S.LOW_FREQUENCIES.map(f => result.powers[f]);
    const highs = S.HIGH_FREQUENCIES.map(f => result.powers[f]);
    assert.equal(result.detected.lowFrequency, S.LOW_FREQUENCIES[lows.indexOf(Math.max(...lows))]);
    assert.equal(result.detected.highFrequency, S.HIGH_FREQUENCIES[highs.indexOf(Math.max(...highs))]);
});
