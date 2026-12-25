'use strict';

// Section B: timing (duration, alignment) and frequency (deviation, twist, dead spots).

const { assert, unitCase, experiment, C } = require('./_it');

const ACCEPT = C.REQUIREMENTS.frequencyAccept.value;
const REJECT = C.REQUIREMENTS.frequencyReject.value;

unitCase({
    id: 'IT-TF-01', kind: 'SPEC', title: '40 ms tones are accepted for every key and all 80 onset alignments',
    fn: 'decodeAudioSamples', expect: '960/960'
}, async () => {
    const r = await experiment('timing.min-duration');
    assert.equal(r.measured.fullOffsetCheck[40].accepted, 960);
});

unitCase({
    id: 'IT-TF-02', kind: 'SPEC', title: '20 ms tones are rejected (cited minimum-duration rule)',
    fn: 'decodeAudioSamples', expect: '0/960 accepted', actual: '960/960 accepted',
    knownFailure: 'no duration check; two overlapping 40 ms frames can both be valid for a tone of 5-8 ms'
}, async () => {
    const r = await experiment('timing.min-duration');
    assert.equal(r.measured.fullOffsetCheck[20].accepted, 0);
});

unitCase({
    id: 'IT-TF-03', kind: 'CHAR', title: 'shortest accepted tone is 5-8 ms and does not depend on onset offset',
    fn: 'decodeAudioSamples', expect: '0:6 1:6 2:5 3:5 4:8 5:8 6:8 7:7 8:7 9:7 *:5 #:6 ms'
}, async () => {
    const r = await experiment('timing.min-duration');
    const expected = { 0: 6, 1: 6, 2: 5, 3: 5, 4: 8, 5: 8, 6: 8, 7: 7, 8: 7, 9: 7, '*': 5, '#': 6 };
    for (const k of C.KEYS) {
        const m = r.measured.perKey[k];
        assert.equal(m.minAcceptedMsAtOffset0, expected[k], k);
        assert.equal(m.acceptedAtAllOffsetsFromMs, expected[k], k);
        assert.equal(m.rejectedAtAllOffsetsUpToMs, expected[k] - 1, k);
    }
});

unitCase({
    id: 'IT-TF-04', kind: 'SPEC', title: 'every key is accepted for deviations within ±1.5 % (both tones shifted)',
    fn: 'decodeAudioSamples', expect: 'no rejections inside ±1.5 % (0.1 % grid, phase 0, offset 0)',
    actual: 'rejected: 1@+1.3 %, 7@+1.3 %, 8@+1.0 %/+1.1 %, *@+1.3 %',
    knownFailure: 'rectangular-window Goertzel bins have nulls 25 Hz from centre (dead spots)'
}, async () => {
    const r = await experiment('timing.deviation-map');
    for (const k of C.KEYS) assert.deepEqual(r.measured.perKey[k].rejectedWithinAcceptBand, [], k);
});

unitCase({
    id: 'IT-TF-05', kind: 'CHAR', title: 'dead spots inside ±1.5 % sit about one bin from the measured bin centre',
    fn: 'Goertzel bin geometry (analytic) vs decoder', expect: 'exactly 7 dead spots; |bin offset| of one tone in [0.9, 1.1] (key # from 0.88) ' +
        '(P6-03 tone-energy check adds # at -1.5 and -1.4 %; before: 5 dead spots)'
}, async () => {
    const r = await experiment('timing.deviation-map');
    const spots = r.measured.deadSpots.map(d => `${d.key}@${d.deviation}`);
    assert.deepEqual(spots, ['1@0.013', '7@0.013', '8@0.01', '8@0.011', '*@0.013', '#@-0.015', '#@-0.014']);
    for (const d of r.measured.deadSpots) {
        const off = Math.max(Math.abs(d.lowBinOffset), Math.abs(d.highBinOffset));
        assert.ok(off >= (d.key === '#' ? 0.88 : 0.9) && off <= 1.1, JSON.stringify(d));
    }
});

unitCase({
    id: 'IT-TF-06', kind: 'SPEC', title: 'deviations of ±3.5 % or more are rejected',
    fn: 'decodeAudioSamples', expect: 'no key accepted at |d| >= 3.5 % (out to ±10 %)',
    actual: 'accepted points beyond the limit: 0:4 1:50 2:14 3:16 4:1 5:2 6:6 7:8 8:8 9:9 *:6 #:6',
    knownFailure: 'no frequency-deviation check; acceptance depends only on bin power dominance'
}, async () => {
    const r = await experiment('timing.deviation-map');
    for (const k of C.KEYS) assert.equal(r.measured.perKey[k].acceptedBeyondRejectLimit, 0, k);
});

unitCase({
    id: 'IT-TF-07', kind: 'CHAR', title: 'contiguous acceptance range per key (0.1 % grid)',
    fn: 'decodeAudioSamples', expect: 'measured [from, to] fractions as recorded in the P2 baseline ' +
        '(P6-03 tone-energy check narrows keys 1, 2, 4, 5, 6, 7, 8 and #; before it, P6-01 moved key 4 from -0.025 to -0.031)'
}, async () => {
    const r = await experiment('timing.deviation-map');
    const expected = {
        0: [-0.015, 0.027], 1: [-0.022, 0.012], 2: [-0.022, 0.028], 3: [-0.017, 0.015],
        4: [-0.021, 0.028], 5: [-0.021, 0.027], 6: [-0.015, 0.015], 7: [-0.023, 0.012],
        8: [-0.023, 0.009], 9: [-0.017, 0.015], '*': [-0.015, 0.012], '#': [-0.013, 0.015]
    };
    for (const k of C.KEYS) {
        const m = r.measured.perKey[k];
        assert.deepEqual([m.contiguousAcceptFrom, m.contiguousAcceptTo], expected[k], k);
    }
});

unitCase({
    id: 'IT-TF-08', kind: 'CHAR', title: 'single-group deviation: contiguous and farthest accepted per frequency',
    fn: 'decodeAudioSamples', expect: '0.5 % grid over ±40 %; 1633 Hz untestable; farthest accepted 1209 Hz at -39 % ' +
        '(P6-01 IT-NG-04 correction: 941 Hz farthest accepted above 0.32 -> 0.305)'
}, async () => {
    const r = await experiment('timing.per-frequency-deviation');
    const expected = {
        697: [-0.06, 0.035, -0.27, 0.05], 770: [-0.02, 0.035, -0.035, 0.045], 852: [-0.025, 0.055, -0.025, 0.055],
        941: [-0.025, 0.085, -0.04, 0.305], 1209: [-0.085, 0.03, -0.39, 0.03], 1336: [-0.04, 0.025, -0.25, 0.025],
        1477: [-0.03, 0.035, -0.04, 0.035]
    };
    for (const [f, e] of Object.entries(expected)) {
        const m = r.measured.perFrequency[f];
        assert.deepEqual([m.contiguousAcceptFrom, m.contiguousAcceptTo, m.farthestAccepted, m.farthestAcceptedAbove], e, f);
    }
    assert.ok(r.measured.notTestable[1633]);
});

unitCase({
    id: 'IT-TF-09', kind: 'CHAR', title: 'dead spots persist with random phase and onset (16 seeded trials per point)',
    fn: 'decodeAudioSamples', expect: 'worst point key # at -1.5 %, accepted in 0/16 trials (also 0/16 at -1.4 %); keys 0, 3, 5, 6, 9 always accepted ' +
        '(P6-03 tone-energy check; before: worst was key 8 at +1.1 %, 1/16, and # was always accepted)'
}, async () => {
    const r = await experiment('timing.dead-spot-robustness');
    assert.deepEqual(r.measured.worst, { key: '#', deviation: -0.015, acceptedFraction: 0 });
    for (const k of ['0', '3', '5', '6', '9']) assert.deepEqual(r.measured.perKey[k].pointsBelowFullAcceptance, [], k);
    assert.deepEqual(r.measured.perKey['#'].pointsBelowFullAcceptance, [
        { deviation: -0.015, acceptedFraction: 0 }, { deviation: -0.014, acceptedFraction: 0 }
    ]);
});

unitCase({
    id: 'IT-TF-10', kind: 'SPEC', title: 'nominal tones decode at every onset alignment with random phases',
    fn: 'decodeAudioSamples', expect: '960/960 exact'
}, async () => {
    const r = await experiment('timing.alignment-phase');
    assert.equal(r.measured.exact, 960);
    assert.deepEqual(r.measured.failures, []);
});

unitCase({
    id: 'IT-TF-11', kind: 'CHAR', title: 'twist window: all keys accepted from -24 dB to +26 dB',
    fn: 'decodeAudioSamples', expect: 'window [-24, +28] dB (2 dB grid); 10 keys at +30 dB, 9 keys at -30 dB ' +
        '(P6-01 IT-NG-04 correction: upper end 26 -> 28 dB; the title keeps the pre-P6 value because it is the registered test name)'
}, async () => {
    const r = await experiment('timing.twist');
    assert.equal(r.measured.allKeysAcceptedFromDb, -24);
    assert.equal(r.measured.allKeysAcceptedToDb, 28);
    assert.equal(r.measured.acceptedKeys[30].length, 10);
    assert.equal(r.measured.acceptedKeys[-30].length, 9);
});
