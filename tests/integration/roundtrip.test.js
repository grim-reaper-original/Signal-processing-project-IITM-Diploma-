'use strict';

// Section A: clean round trips through the complete generate -> decode pipeline.

const { assert, unitCase, experiment, C } = require('./_it');

unitCase({
    id: 'IT-RT-01', kind: 'SPEC', title: 'every key, app encoder -> app decoder, decodes exactly',
    fn: 'generateDTMFTone + decodeAudioSamples', expect: '12/12 exact'
}, async () => {
    const r = await experiment('roundtrip.all-keys');
    assert.equal(r.measured.exact, 12);
    assert.equal(r.measured.total, 12);
});

unitCase({
    id: 'IT-RT-02', kind: 'SPEC', title: 'all 144 ordered pairs decode exactly with pauses >= 50 ms',
    fn: 'generateSequence + decodeAudioSamples', expect: '144/144 at pauses 50, 60, 80, 100 ms'
}, async () => {
    const r = await experiment('roundtrip.pairs');
    for (const pause of [50, 60, 80, 100]) {
        assert.equal(r.measured.byPause[pause].exact, 144, `pause ${pause} ms`);
    }
});

unitCase({
    id: 'IT-RT-03', kind: 'SPEC', title: 'repeated pairs separated by the cited 40 ms pause are both detected',
    fn: 'decodeAudioSamples (re-arm logic)', expect: '144/144 pairs exact at 40 ms',
    actual: '132/144: all 12 repeated pairs (e.g. "11") collapse to one digit',
    knownFailure: 're-arming needs two consecutive invalid 40 ms frames; a 40 ms gap cannot provide them'
}, async () => {
    const r = await experiment('roundtrip.pairs');
    assert.equal(r.measured.byPause[40].exact, 144);
});

unitCase({
    id: 'IT-RT-04', kind: 'CHAR', title: 'pair failures below 45 ms are exactly the 12 collapsed repeats',
    fn: 'decodeAudioSamples', expect: 'pauses 0-40 ms: 132/144 and every failure is a repeated digit decoded once; 45 ms: 141/144'
}, async () => {
    const r = await experiment('roundtrip.pairs');
    for (const pause of [0, 10, 20, 30, 40]) {
        const m = r.measured.byPause[pause];
        assert.equal(m.exact, 132, `pause ${pause}`);
        for (const f of m.failures) {
            assert.equal(f.sequence[0], f.sequence[1], `non-repeat failure ${JSON.stringify(f)}`);
            assert.equal(f.decoded, f.sequence[0]);
        }
    }
    assert.equal(r.measured.byPause[45].exact, 141);
});

unitCase({
    id: 'IT-RT-05', kind: 'SPEC', title: 'all 1728 triples decode exactly (50/50 ms and 100/60 ms)',
    fn: 'generateSequence + decodeAudioSamples', expect: '1728/1728 in both configurations'
}, async () => {
    const r = await experiment('roundtrip.triples');
    for (const c of r.measured.byConfig) assert.equal(c.exact, 1728, `${c.toneMs}/${c.pauseMs}`);
});

unitCase({
    id: 'IT-RT-06', kind: 'SPEC', title: 'long seeded random sequences decode exactly (harness and app encoders)',
    fn: 'decodeAudioSamples', expect: '5 x 100 digits, exact accuracy 1, no misses/substitutions/insertions'
}, async () => {
    const r = await experiment('roundtrip.long-random');
    for (const which of ['harnessGenerator', 'appEncoder']) {
        const s = r.measured[which];
        assert.equal(s.exactSequenceAccuracy, 1, which);
        assert.equal(s.counts.referenceSymbols, 500);
        assert.equal(s.counts.deletions + s.counts.substitutions + s.counts.insertions, 0, which);
    }
});

unitCase({
    id: 'IT-RT-07', kind: 'CHAR', title: 'minimum reliable pause between repeated digits is 43-46 ms',
    fn: 'decodeAudioSamples', expect: 'per key, scanned 0..100 ms in 1 ms steps; worst 46 ms, best 43 ms; below the analytic 60 ms sufficiency bound'
}, async () => {
    const r = await experiment('roundtrip.repeated-digits');
    assert.equal(r.measured.worstMinReliablePauseMs, 46);
    assert.equal(r.measured.bestMinReliablePauseMs, 43);
    assert.ok(r.measured.worstMinReliablePauseMs <= r.analytic.sufficientPauseMsAnyAlignment);
    for (const k of C.KEYS) assert.equal(r.measured.perKey[k].nonMonotonic, false, k);
});

unitCase({
    id: 'IT-RT-08', kind: 'CHAR', title: 'repeated digits over all 80 onset alignments: 60 ms always suffices (analytic bound)',
    fn: 'decodeAudioSamples', expect: 'fraction correct 40 ms 0.186, 45 ms 0.675, 50 ms 0.989, 55 and 60 ms 1'
}, async () => {
    const r = await experiment('roundtrip.repeated-alignment');
    const f = Object.fromEntries(Object.entries(r.measured.byPause).map(([p, v]) => [p, v.fraction]));
    assert.deepEqual(f, { 40: 0.186458, 45: 0.675, 50: 0.988542, 55: 1, 60: 1 });
});

unitCase({
    id: 'IT-RT-09', kind: 'SPEC', title: 'durations x amplitudes grid decodes exactly',
    fn: 'generateDTMFTone + decodeAudioSamples', expect: '420/420 exact'
}, async () => {
    const r = await experiment('roundtrip.duration-amplitude');
    assert.equal(r.measured.exact, r.measured.total);
    assert.equal(r.measured.total, 420);
});
