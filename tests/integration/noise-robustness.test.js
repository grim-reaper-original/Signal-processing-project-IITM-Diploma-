'use strict';

// Section E: noise robustness. Protocol A = the app's own trial (no padding),
// protocol B = tone padded with 100 ms silence, noise over the whole buffer.

const { assert, unitCase, experiment, app, C } = require('./_it');
const M = require('../harness/metrics');
const noise = require('./lib/noise');

const SNRS = [-10, -5, 0, 5, 10, 15, 20, 25, 30];

unitCase({
    id: 'IT-NZ-01', kind: 'CHAR', title: 'the app\'s runNoiseExperiment() output equals the harness replica for the same seed',
    fn: 'runNoiseExperiment (noise.js)', expect: 'replicaMatchesApp; 8 SNR rows (-5..30 dB), 50 trials each, all correct'
}, async () => {
    const m = (await experiment('noise.app-experiment')).measured;
    assert.equal(m.replicaMatchesApp, true);
    assert.equal(m.appOutput.length, 8);
    for (const row of m.appOutput) assert.deepEqual([row.correct, row.incorrect, row.missed], [50, 0, 0], `SNR ${row.snr}`);
});

unitCase({
    id: 'IT-NZ-02', kind: 'CHAR', title: 'protocol A (original): exact for SNR >= 0 dB, errors only at -5 and -10 dB',
    fn: 'addAWGN + decodeAudioSamples', expect: 'exact 1 at 0..30 dB; -5 dB 358/360; -10 dB 287/360 (46 misses, 2 substitutions, 25 insertions)'
}, async () => {
    const A = (await experiment('noise.snr-sweep')).measured.A;
    for (const snr of [0, 5, 10, 15, 20, 25, 30]) assert.equal(A[snr].exactSequenceAccuracy, 1, `${snr} dB`);
    assert.equal(A[-5].counts.exactMatches, 358);
    const c = A[-10].counts;
    assert.deepEqual([c.exactMatches, c.deletions, c.substitutions, c.insertions], [287, 46, 2, 25]);
});

unitCase({
    id: 'IT-NZ-03', kind: 'CHAR', title: 'protocol B (padded): noise in the silent padding causes insertions while sigma is above the RMS gate',
    fn: 'decodeAudioSamples', expect: 'TPR 1 and insertions > 0 for -5..20 dB (sigma >= 0.0175 > 0.015); 0 insertions at 25 and 30 dB (sigma < 0.01; analytic gate crossing 21.34 dB)'
}, async () => {
    const r = await experiment('noise.snr-sweep');
    const B = r.measured.B;
    assert.ok(Math.abs(r.analytic.gateCrossingSnrDb - 20 * Math.log10(0.175 / 0.015)) < 1e-3);
    for (const snr of [-5, 0, 5, 10, 15, 20]) {
        assert.equal(B[snr].truePositiveRate, 1, `${snr} dB`);
        assert.ok(B[snr].counts.insertions > 0, `${snr} dB`);
    }
    for (const snr of [25, 30]) assert.equal(B[snr].counts.insertions, 0, `${snr} dB`);
});

unitCase({
    id: 'IT-NZ-04', kind: 'SPEC', title: 'exact accuracy >= 0.99 at SNR >= 20 dB in both protocols',
    fn: 'decodeAudioSamples', expect: 'exact >= 0.99 at 20, 25, 30 dB for A and B',
    actual: 'protocol B at 20 dB: 308/360 = 0.856 (53 insertions)',
    knownFailure: 'noise-only frames above the 0.015 RMS gate produce false digits (see IT-NG-02)'
}, async () => {
    const m = (await experiment('noise.snr-sweep')).measured;
    for (const P of ['A', 'B']) {
        for (const snr of [20, 25, 30]) assert.ok(m[P][snr].exactSequenceAccuracy >= C.REQUIREMENTS.highSnrExactAccuracy.value, `${P} ${snr} dB`);
    }
});

unitCase({
    id: 'IT-NZ-05', kind: 'CHAR', title: 'misses, substitutions and insertions are counted separately and add up',
    fn: 'DetectionStats', expect: 'hits + substitutions + deletions = reference symbols; hits + substitutions + insertions = hypothesis symbols; per-seed sums = pooled'
}, async () => {
    const m = (await experiment('noise.snr-sweep')).measured;
    for (const P of ['A', 'B']) {
        for (const snr of SNRS) {
            const v = m[P][snr];
            const c = v.counts;
            assert.equal(c.hits + c.substitutions + c.deletions, c.referenceSymbols, `${P} ${snr}`);
            assert.equal(c.hits + c.substitutions + c.insertions, c.hypothesisSymbols, `${P} ${snr}`);
            const sum = k => v.perSeed.reduce((a, s) => a + s[k], 0);
            assert.deepEqual([sum('trials'), sum('exact'), sum('misses'), sum('substitutions'), sum('insertions')],
                [c.trials, c.exactMatches, c.deletions, c.substitutions, c.insertions], `${P} ${snr}`);
            const ci = v.confidence95.exactSequenceAccuracy;
            assert.ok(ci.lo <= ci.p && ci.p <= ci.hi && ci.n === 360, `${P} ${snr}`);
        }
    }
});

unitCase({
    id: 'IT-NZ-06', kind: 'CHAR', title: 'clean round-trip success does not imply noise robustness',
    fn: 'decodeAudioSamples', expect: 'the same keys that decode 12/12 clean show exact accuracy < 0.9 in protocol B at 20 dB, significantly below protocol A (z-test p < 0.001)'
}, async () => {
    const clean = await experiment('roundtrip.all-keys');
    const m = (await experiment('noise.snr-sweep')).measured;
    assert.equal(clean.measured.exact, 12);
    assert.ok(m.B[20].exactSequenceAccuracy < 0.9);
    const z = M.twoProportionZTest(m.A[20].counts.exactMatches, 360, m.B[20].counts.exactMatches, 360);
    assert.ok(z.pValue < 0.001, JSON.stringify(z));
});

unitCase({
    id: 'IT-NZ-07', kind: 'CHAR', title: 'noise trials are reproducible: recomputing a condition with the same derived seeds gives identical counts',
    fn: 'runTrial (seeded)', expect: 'protocol A -10 dB seed 1 and protocol B 20 dB seed 0 match the sweep per-seed counts'
}, async () => {
    const r = await experiment('noise.snr-sweep');
    for (const [P, snr, s] of [['A', -10, 1], ['B', 20, 0]]) {
        const stats = new M.DetectionStats();
        for (const key of C.KEYS) {
            for (let t = 0; t < r.params.trialsPerKeyPerSeed; t++) {
                stats.add(key, noise.runTrial(app, P, key, snr, C.seedFor('noise.snr-sweep', P, snr, s, key, t), r.params));
            }
        }
        const c = stats.summary().counts;
        const ref = r.measured[P][snr].perSeed[s];
        assert.deepEqual([c.exactMatches, c.deletions, c.substitutions, c.insertions], [ref.exact, ref.misses, ref.substitutions, ref.insertions], `${P} ${snr} seed ${s}`);
    }
});
