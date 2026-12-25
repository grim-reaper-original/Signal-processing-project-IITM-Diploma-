'use strict';

/*
 * Unit tests: validateDTMFFrame(samples) and getTopTwo(values) in js/decoder.js.
 *
 * validateDTMFFrame, in order:
 *   1. reject if calculateRMS(frame) < DECODER.minRMS (0.015)
 *   2. powers = analyzeDTMF(frame) (Goertzel, fs 8000)
 *   3. per group, sort by power; reject if top <= 0
 *   4. reject if top / max(second, 1e-12) < DECODER.dominanceRatio (2.0)
 *   5. key = getDTMFKey(lowTop, highTop); reject A-D (null)
 *
 * Exact-bin construction used below: with N = 320 the Goertzel bins are
 * k * 25 Hz (700, 775, 850, 950 / 1200, 1325, 1475, 1625 Hz for the DTMF
 * bins). Sinusoids at distinct integer bins are orthogonal over N samples,
 * so each one contributes power (a N/2)^2 to its own bin and exactly 0
 * (up to rounding) to the others. A sum of two such sinusoids of
 * amplitude a has RMS exactly a.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { validateDTMFFrame, getTopTwo, calculateRMS } = app.api;

const N = 320;
const LOW_BINS = [700, 775, 850, 950];
const HIGH_BINS = [1200, 1325, 1475, 1625];
const { frequencyAcceptFraction, frequencyRejectFraction } = H.REQUIREMENTS;

const keyOf = frame => {
    const result = validateDTMFFrame(frame);
    return result ? result.key : null;
};

H.unitCase({
    id: 'FV-01', kind: 'CHAR',
    title: 'decoder constants',
    fn: 'DECODER (js/decoder.js)',
    expect: 'frameSize 320 (40 ms), hopSize 80 (10 ms), minRMS 0.015, dominanceRatio 2.0',
    actual: 'as listed'
}, () => {
    assert.deepEqual(app.constants().DECODER,
        { frameSize: 320, hopSize: 80, minRMS: 0.015, dominanceRatio: 2 });
});

H.unitCase({
    id: 'FV-02', kind: 'SPEC',
    title: 'clean nominal tones validate as the right key with the nominal frequencies',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: '320-sample tone, A = 0.5, phase 0, for each of the 12 keys -> { key, lowFrequency, highFrequency } nominal'
}, () => {
    for (const key of S.SUPPORTED_KEYS) {
        const result = validateDTMFFrame(S.dtmfTone(key, { n: N, amplitude: 0.5 }));
        assert.ok(result, key);
        const { low, high } = S.keyFrequencies(key);
        assert.equal(result.key, key);
        assert.equal(result.lowFrequency, low);
        assert.equal(result.highFrequency, high);
    }
});

H.unitCase({
    id: 'FV-03', kind: 'CHAR',
    title: 'result fields: rms equals calculateRMS(frame) and powers has the 8 DTMF entries',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'rms = sqrt(mean(x^2)) (independent harness rms, 1e-9 relative); powers keys are the 8 frequencies',
    actual: 'as expected'
}, () => {
    const frame = S.dtmfTone('6', { n: N, amplitude: 0.37 });
    const result = validateDTMFFrame(frame);
    H.assertRelClose(result.rms, S.rms(frame), 1e-9);
    assert.equal(result.rms, calculateRMS(frame));
    assert.deepEqual(Object.keys(result.powers).map(Number).sort((a, b) => a - b),
        [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES]);
});

H.unitCase({
    id: 'FV-04', kind: 'CHAR',
    title: 'RMS gate: an exact-bin "5" frame is rejected at RMS 0.0149 and accepted at 0.0151',
    fn: 'validateDTMFFrame (js/decoder.js), DECODER.minRMS',
    expect: '775 Hz + 1325 Hz, amplitude a each -> RMS = a. Gate is "RMS < 0.015 -> reject"',
    actual: 'as expected; the gate is an absolute level, independent of SNR'
}, () => {
    const frame = a => S.dualTone({ low: 775, high: 1325, ampLow: a, ampHigh: a, n: N });
    H.assertRelClose(S.rms(frame(0.0149)), 0.0149, 1e-6);
    assert.equal(keyOf(frame(0.0149)), null);
    assert.equal(keyOf(frame(0.0151)), '5');
});

H.unitCase({
    id: 'FV-05', kind: 'CHAR',
    title: 'dominance ratio: second-strongest bin at power ratio 1.9 is rejected, 2.1 accepted (each group)',
    fn: 'validateDTMFFrame (js/decoder.js), DECODER.dominanceRatio',
    expect: 'exact-bin tones: power ratio = (amplitude ratio)^2; reject if ratio < 2 (3.01 dB)',
    actual: 'as expected in both the low and the high group'
}, () => {
    const a = 0.2;
    for (const ratio of [1.9, 2.1]) {
        const expected = ratio < 2 ? null : '5';
        const lowCase = S.sumOfSines([
            { freq: 775, amp: a }, { freq: 700, amp: a / Math.sqrt(ratio) }, { freq: 1325, amp: a }
        ], { n: N });
        const highCase = S.sumOfSines([
            { freq: 775, amp: a }, { freq: 1325, amp: a }, { freq: 1475, amp: a / Math.sqrt(ratio) }
        ], { n: N });
        assert.equal(keyOf(lowCase), expected, `low group, ratio ${ratio}`);
        assert.equal(keyOf(highCase), expected, `high group, ratio ${ratio}`);
    }
});

H.unitCase({
    id: 'FV-06', kind: 'CHAR',
    title: 'the 1e-12 floor acts as a tiny absolute power threshold: exact-bin single tones are rejected',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'single exact-bin tone: the other group sees only rounding-level power (< 2e-12), ' +
        'so top / max(second, 1e-12) < 2 and the frame is rejected',
    actual: 'all 8 exact-bin single tones are rejected, but only because of this floor (compare FV-10)'
}, () => {
    for (const f of [...LOW_BINS, ...HIGH_BINS]) {
        const frame = S.sine({ freq: f, amp: 0.25, n: N });
        const otherGroup = LOW_BINS.includes(f) ? S.HIGH_FREQUENCIES : S.LOW_FREQUENCIES;
        const raw = app.api.analyzeDTMF(frame);
        assert.ok(Math.max(...otherGroup.map(g => raw[g])) < 2e-12, `${f} Hz other group`);
        assert.equal(keyOf(frame), null, `${f} Hz`);
    }
});

H.unitCase({
    id: 'FV-07', kind: 'CHAR',
    title: 'pairs that map to A, B, C or D are rejected',
    fn: 'validateDTMFFrame -> getDTMFKey (js/decoder.js, js/dsp.js)',
    expect: 'the 1633 Hz column returns null from getDTMFKey',
    actual: 'A, B, C, D frames are rejected'
}, () => {
    for (const key of ['A', 'B', 'C', 'D']) {
        assert.equal(keyOf(S.dtmfTone(key, { n: N })), null, key);
    }
});

H.unitCase({
    id: 'FV-08', kind: 'SPEC',
    title: 'pairs that are not one low plus one high DTMF tone are rejected',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'two low tones, two high tones, or 1000 + 2000 Hz -> null (phase 0, A/2 = 0.25 each)'
}, () => {
    for (const [low, high] of [[697, 770], [852, 941], [1209, 1336], [1477, 1633], [1000, 2000]]) {
        assert.equal(keyOf(S.dualTone({ low, high, n: N })), null, `${low}+${high}`);
    }
});

H.unitCase({
    id: 'FV-09', kind: 'SPEC',
    title: 'a single tone at a nominal DTMF frequency is never accepted (16 phases each)',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'DTMF requires one tone from each group; 8 frequencies x 16 phases -> 0 accepted',
    actual: 'met since P6 (tone-presence check); before P6: 941 Hz accepted at 14/16 phases (as "*"), 1209 Hz 6/16, 852 Hz 4/16 ' +
        '(no check that the second group contains a real tone; leakage passed the ratio test)'
}, () => {
    const accepted = [];
    for (const f of [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES]) {
        let count = 0;
        for (let p = 0; p < 16; p++) {
            if (keyOf(S.sine({ freq: f, amp: 0.25, phase: p * Math.PI / 8, n: N }))) count++;
        }
        if (count) accepted.push(`${f} Hz: ${count}/16`);
    }
    assert.deepEqual(accepted, [], `accepted single tones: ${accepted.join(', ')}`);
});

H.unitCase({
    id: 'FV-10', kind: 'SPEC',
    title: `white-noise frames are never accepted (1000 seeded frames, sigma 0.05)`,
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: `noise has no dominant tone pair -> accepted frames = ${H.REQUIREMENTS.noiseFramesAccepted}`,
    actual: 'met since the tone-energy check (D2, 0 of 1000); before: 113 of 1000 frames accepted (seed derived from "FV-10")'
}, () => {
    const rng = new Rng(deriveSeed('FV-10'));
    let accepted = 0;
    for (let i = 0; i < 1000; i++) {
        if (keyOf(S.whiteNoise({ sigma: 0.05, n: N }, rng))) accepted++;
    }
    assert.equal(accepted, H.REQUIREMENTS.noiseFramesAccepted, `${accepted}/1000 noise frames accepted`);
});

H.unitCase({
    id: 'FV-11', kind: 'SPEC',
    title: `frequency deviations within ±${frequencyAcceptFraction * 100}% are accepted (frame level)`,
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'both tones scaled by (1 + d), d in ±{0.5, 1.0, 1.3, 1.5}% -> correct key for all 12 keys (phase 0, 320 samples)',
    actual: '1 of 96 cases fails: key # at -1.5 % is rejected (R = 0.028, below the 0.085 tone-energy threshold); it passed before the check',
    knownFailure: 'integer-bin Goertzel (D4) leaves key # at -1.5 % with too little measured energy for the tone-energy check (D2 correction, P6-03)'
}, () => {
    const failures = [];
    for (const d of [-0.015, -0.013, -0.01, -0.005, 0.005, 0.01, 0.013, 0.015]) {
        for (const key of S.SUPPORTED_KEYS) {
            if (keyOf(S.dtmfTone(key, { n: N, deviation: d })) !== key) failures.push(`${key}@${d}`);
        }
    }
    assert.deepEqual(failures, []);
});

H.unitCase({
    id: 'FV-12', kind: 'SPEC',
    title: `frequency deviations of ${(frequencyRejectFraction * 100).toFixed(1)}% or more are rejected (frame level)`,
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'both tones scaled by (1 + d), d in ±{3.5, 5, 10}% -> null for all 12 keys',
    actual: '38 of 72 cases accepted, including all 12 keys at -10% and 10 keys at +3.5%; ' +
        'only the ratio between neighbouring bins is tested, so large shifts still have a "strongest" bin',
    knownFailure: 'no frequency-tolerance check beyond the relative ratio between neighbouring bins'
}, () => {
    const accepted = [];
    for (const d of [-0.1, -0.05, -0.035, 0.035, 0.05, 0.1]) {
        for (const key of S.SUPPORTED_KEYS) {
            if (keyOf(S.dtmfTone(key, { n: N, deviation: d })) !== null) accepted.push(`${key}@${d}`);
        }
    }
    assert.deepEqual(accepted, [], `accepted: ${accepted.join(' ')}`);
});

H.unitCase({
    id: 'FV-13', kind: 'CHAR',
    title: 'no twist limit: all 12 keys are accepted with ±20 dB between the two tones',
    fn: 'validateDTMFFrame (js/decoder.js)',
    expect: 'the two groups are tested independently, so any twist that leaves each group dominant passes',
    actual: 'accepted at +20 and -20 dB for every key (standard receivers accept only a few dB)'
}, () => {
    for (const twistDb of [20, -20]) {
        for (const key of S.SUPPORTED_KEYS) {
            assert.equal(keyOf(S.dtmfTone(key, { n: N, twistDb })), key, `${key} ${twistDb} dB`);
        }
    }
});

H.unitCase({
    id: 'FV-14', kind: 'CHAR',
    title: 'getTopTwo returns the two largest by power, keeps input order on ties, does not mutate',
    fn: 'getTopTwo (js/decoder.js)',
    expect: 'copy, stable sort by power descending, first two elements',
    actual: 'as expected; with fewer than two entries "second" is undefined'
}, () => {
    const values = [
        { frequency: 697, power: 3 }, { frequency: 770, power: 9 },
        { frequency: 852, power: 9 }, { frequency: 941, power: 1 }
    ];
    const snapshot = JSON.stringify(values);
    const top = getTopTwo(values);
    assert.equal(top.first.frequency, 770);
    assert.equal(top.second.frequency, 852);
    assert.equal(JSON.stringify(values), snapshot);
    assert.equal(getTopTwo([{ frequency: 1, power: 1 }]).second, undefined);
});
