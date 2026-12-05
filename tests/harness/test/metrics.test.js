'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const M = require('../metrics');
const { Rng } = require('../rng');

const near = (actual, expected, tolerance, label = '') =>
    assert.ok(Math.abs(actual - expected) <= tolerance,
        `${label} expected ${expected} ± ${tolerance}, got ${actual}`);

function applyOps(ops) {
    return ops.filter(o => o.op !== 'del').map(o => o.hyp).join('');
}

test('align: basic cases', () => {
    assert.deepEqual(
        (({ hits, substitutions, deletions, insertions, distance }) =>
            ({ hits, substitutions, deletions, insertions, distance }))(M.align('123', '123')),
        { hits: 3, substitutions: 0, deletions: 0, insertions: 0, distance: 0 });

    const sub = M.align('123', '1x3');
    assert.equal(sub.substitutions, 1);
    assert.equal(sub.hits, 2);

    const ins = M.align('123', '1x23');
    assert.equal(ins.insertions, 1);
    assert.equal(ins.hits, 3);

    const merged = M.align('1111', '1');
    assert.equal(merged.deletions, 3);
    assert.equal(merged.hits, 1);

    const neg = M.align('', '55');
    assert.equal(neg.insertions, 2);

    const miss = M.align('5', '');
    assert.equal(miss.deletions, 1);

    assert.equal(M.align('', '').distance, 0);
    assert.equal(M.align(['1', '#'], ['1', '#']).hits, 2);
    assert.throws(() => M.align(123, '1'), TypeError);
});

test('align: classic Levenshtein example kitten -> sitting = 3', () => {
    const a = M.align('kitten', 'sitting');
    assert.equal(a.distance, 3);
    assert.equal(a.substitutions, 2);
    assert.equal(a.insertions, 1);
});

test('align: invariants hold on random strings', () => {
    const rng = new Rng(77);
    const alphabet = '123456789*0#';
    const randomString = () => Array.from({ length: rng.int(8) }, () => rng.pick(alphabet)).join('');
    for (let i = 0; i < 500; i++) {
        const r = randomString();
        const h = randomString();
        const a = M.align(r, h);
        assert.equal(a.hits + a.substitutions + a.deletions, r.length);
        assert.equal(a.hits + a.substitutions + a.insertions, h.length);
        assert.equal(a.substitutions + a.deletions + a.insertions, a.distance);
        assert.equal(applyOps(a.ops), h);
        assert.ok(a.distance <= Math.max(r.length, h.length));
        assert.ok(a.distance >= Math.abs(r.length - h.length));
    }
});

test('DetectionStats: hand-computed example', () => {
    const s = new M.DetectionStats();
    s.add('5', '5');                         // hit
    s.add('5', '55');                        // hit + insertion
    s.add('12', '1');                        // hit + deletion
    s.add('3', '9');                         // substitution
    s.add('', '', { durationSec: 30 });      // clean negative
    s.add('', '44', { durationSec: 30 });    // negative with 2 false digits

    const r = s.summary();
    assert.equal(r.counts.trials, 6);
    assert.equal(r.counts.referenceSymbols, 5);
    assert.equal(r.counts.hypothesisSymbols, 7);
    assert.equal(r.counts.hits, 3);
    assert.equal(r.counts.substitutions, 1);
    assert.equal(r.counts.deletions, 1);
    assert.equal(r.counts.insertions, 3);
    near(r.truePositiveRate, 3 / 5, 1e-12);
    near(r.missRate, 1 / 5, 1e-12);
    near(r.substitutionRate, 1 / 5, 1e-12);
    near(r.insertionRate, 3 / 5, 1e-12);
    near(r.digitErrorRate, 5 / 5, 1e-12);
    near(r.exactSequenceAccuracy, 2 / 6, 1e-12);
    near(r.precision, 3 / 7, 1e-12);
    near(r.falsePositiveRate, 1 / 2, 1e-12);
    near(r.falseAlarmsPerMinute, 2, 1e-12);
    assert.equal(r.confidence95.truePositiveRate.k, 3);
    assert.equal(r.confidence95.truePositiveRate.n, 5);
});

test('DetectionStats: empty and negative-only summaries use null, not NaN', () => {
    const empty = new M.DetectionStats().summary();
    assert.equal(empty.truePositiveRate, null);
    assert.equal(empty.exactSequenceAccuracy, null);
    assert.equal(empty.falseAlarmsPerMinute, null);
    assert.equal(empty.confidence95.truePositiveRate, null);

    const s = new M.DetectionStats();
    s.add('', '');
    const r = s.summary();
    assert.equal(r.truePositiveRate, null);
    assert.equal(r.falsePositiveRate, 0);
    assert.equal(r.falseAlarmsPerMinute, null); // no duration given
    assert.throws(() => s.add('', '', { durationSec: -1 }), RangeError);
});

test('wilson: published reference values', () => {
    const zeroOfTen = M.wilson(0, 10);
    near(zeroOfTen.lo, 0, 1e-12);
    near(zeroOfTen.hi, 0.2775, 1e-4, '0/10 upper');
    const half = M.wilson(5, 10);
    near(half.lo, 0.2366, 1e-4, '5/10 lower');
    near(half.hi, 0.7634, 1e-4, '5/10 upper');
    const all = M.wilson(10, 10);
    near(all.lo, 0.7225, 1e-4, '10/10 lower');
    near(all.hi, 1, 1e-12);
    assert.equal(M.wilson(0, 0), null);
    assert.throws(() => M.wilson(3, 2), RangeError);
    assert.throws(() => M.wilson(1.5, 2), RangeError);
});

test('normalCdf / erf: reference values', () => {
    near(M.normalCdf(0), 0.5, 1e-7);
    near(M.normalCdf(M.Z95), 0.975, 1e-6);
    near(M.normalCdf(-1), 0.158655254, 1e-6);
    near(M.erf(1), 0.842700793, 1e-6);
    near(M.erf(-0.5), -0.520499878, 1e-6);
});

test('twoProportionZTest: worked example and edge cases', () => {
    // 50/100 vs 70/100: pooled 0.6, se = sqrt(0.6*0.4*0.02) = 0.069282.
    const t = M.twoProportionZTest(50, 100, 70, 100);
    near(t.z, -2.886751, 1e-5);
    near(t.pValue, 0.003892, 2e-5);
    assert.equal(M.twoProportionZTest(10, 10, 20, 20).pValue, 1);
    assert.equal(M.twoProportionZTest(0, 10, 10, 10).pValue < 1e-4, true);
    assert.throws(() => M.twoProportionZTest(0, 0, 1, 1), RangeError);
});

test('binQuantization: application rule k = round(N f / fs) and Dirichlet loss', () => {
    const q = M.binQuantization(1336, 320, 8000);
    assert.equal(q.k, 53);
    assert.equal(q.binHz, 1325);
    assert.equal(q.errorHz, 11);
    near(q.scallopingLossDb, -2.967, 0.01);

    const exact = M.binQuantization(1000, 320, 8000);
    assert.equal(exact.errorHz, 0);
    assert.equal(exact.scallopingLossDb, 0);

    assert.equal(M.binQuantization(697, 320, 8000).k, 28);
    // Half a bin off with large N tends to the sinc value -3.92 dB.
    near(M.binQuantization(1012.5, 320, 8000).scallopingLossDb, -3.92, 0.01);
});

test('db helpers', () => {
    near(M.db10(100), 20, 1e-12);
    near(M.db20(10), 20, 1e-12);
});

test('percentile, realTimeFactor and timeIt (deterministic clock)', () => {
    assert.equal(M.percentile([4, 1, 3, 2], 0.5), 2.5);
    assert.equal(M.percentile([5], 0.95), 5);
    near(M.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 9.55, 1e-12);
    assert.throws(() => M.percentile([], 0.5), RangeError);
    assert.throws(() => M.percentile([1], 2), RangeError);

    near(M.realTimeFactor(100, 60), 100 / 60000, 1e-15);
    assert.throws(() => M.realTimeFactor(1, 0), RangeError);

    let clock = 0;
    const durations = [5, 1, 3];
    let call = 0;
    const result = M.timeIt(
        () => { clock += durations[call++ % durations.length]; },
        { warmup: 0, repeats: 3, now: () => clock }
    );
    assert.deepEqual(result.samplesMs, [5, 1, 3]);
    assert.equal(result.medianMs, 3);
    assert.equal(result.minMs, 1);
    assert.equal(result.maxMs, 5);

    let calls = 0;
    M.timeIt(() => calls++, { warmup: 2, repeats: 4 });
    assert.equal(calls, 6);
    assert.throws(() => M.timeIt(() => {}, { repeats: 0 }), RangeError);
});
