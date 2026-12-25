'use strict';

// Section C: inputs that must not (or need not) produce digits.

const { assert, unitCase, experiment } = require('./_it');

unitCase({
    id: 'IT-NG-01', kind: 'CHAR', title: 'white noise well below the RMS gate (sigma <= 0.01) never produces digits',
    fn: 'decodeAudioSamples', expect: '0 digits in 180 s each for sigma 0.01, 0.009841 (25 dB eq.) and 0.005534 (30 dB eq.); analytic: > 12 sigma event'
}, async () => {
    const b = (await experiment('negative.noise-only')).measured.bySigma;
    for (const k of ['gate0p0100', 'snr25dB', 'snr30dB']) {
        assert.equal(b[k].falseDigits, 0, k);
        assert.equal(b[k].secondsTested, 180, k);
    }
});

unitCase({
    id: 'IT-NG-02', kind: 'SPEC', title: 'white noise at or above the RMS gate produces no digits',
    fn: 'decodeAudioSamples', expect: '0 false digits for every sigma >= 0.015',
    actual: '27-82 false digits per minute (e.g. sigma 0.015: 92 digits / 180 s; sigma 0.02: 229)',
    knownFailure: 'once frame RMS passes 0.015 only the relative dominance test remains, which random noise often satisfies'
}, async () => {
    const b = (await experiment('negative.noise-only')).measured.bySigma;
    for (const [k, v] of Object.entries(b)) {
        if (v.sigma >= 0.015) assert.equal(v.falseDigits, 0, k);
    }
});

unitCase({
    id: 'IT-NG-03', kind: 'CHAR', title: 'false-alarm rate rises sharply at the gate and saturates above it',
    fn: 'decodeAudioSamples', expect: 'FA/min: 0 at sigma 0.01, 0.0149 and 0.02, 0.33 at 0.015; at most 0.33 for SNR-equivalent sigma (-10..20 dB) ' +
        '(P6-03 tone-energy check; before: 27 at 0.0149, 30.7 at 0.015, 76.3 at 0.02, 67.7-82.3 above; the title keeps the earlier behaviour because it is the registered test name)'
}, async () => {
    const b = (await experiment('negative.noise-only')).measured.bySigma;
    assert.equal(b.gate0p0149.falseDigits, 0);
    assert.equal(b.gate0p0150.falseDigits, 1);
    assert.equal(b.gate0p0200.falseDigits, 0);
    for (const k of ['snr-10dB', 'snr-5dB', 'snr0dB', 'snr5dB', 'snr10dB', 'snr15dB', 'snr20dB']) {
        assert.ok(b[k].falseAlarmsPerMinute >= 0 && b[k].falseAlarmsPerMinute <= 0.34, `${k}: ${b[k].falseAlarmsPerMinute}`);
        const ci = b[k].confidence95;
        assert.ok(ci.lo <= ci.p && ci.p <= ci.hi, k);
    }
});

unitCase({
    id: 'IT-NG-04', kind: 'SPEC', title: 'a single DTMF frequency never decodes as a digit',
    fn: 'decodeAudioSamples', expect: '0 of 16 phases emit digits for each of the 8 nominal frequencies',
    actual: 'met since P6 (tone-presence check in validateDTMFFrame); before P6: 852 Hz -> "7"/"77", 941 Hz -> "*", 1209 Hz -> "***"... at all 16 phases ' +
        '(Goertzel leakage of a single strong tone into a neighbouring group bin passed the dominance test)'
}, async () => {
    const r = await experiment('negative.single-frequency');
    for (const [f, v] of Object.entries(r.measured.nominal)) assert.equal(v.phasesEmittingDigits, 0, `${f} Hz`);
});

unitCase({
    id: 'IT-NG-05', kind: 'CHAR', title: 'single-tone sweep 300-3800 Hz: number of frequencies that emit digits',
    fn: 'decodeAudioSamples', expect: 'clean: 7/351; with sigma 0.005 noise: 22/351; no nominal emitters ' +
        '(P6-03 tone-energy check; before: 25/351 and 85/351. Before P6-01: clean 32/351, nominal emitters 852, 941, 1209 Hz)'
}, async () => {
    const m = (await experiment('negative.single-frequency')).measured;
    assert.equal(m.sweepClean.emitting, 7);
    assert.equal(m.sweepWithLowNoise.emitting, 22);
    const emitters = Object.entries(m.nominal).filter(([, v]) => v.phasesEmittingDigits > 0).map(([f]) => f);
    assert.deepEqual(emitters, []);
});

unitCase({
    id: 'IT-NG-06', kind: 'SPEC', title: 'dual tones farther than 3.5 % from every DTMF pair are rejected',
    fn: 'decodeAudioSamples', expect: '0 acceptances beyond the reject limit on a 10 Hz grid',
    actual: '545 acceptances beyond the limit (1048 accepted of 2706 pairs)',
    knownFailure: 'no deviation check; the nearest bin wins if it dominates its group'
}, async () => {
    const m = (await experiment('negative.dual-tone-grid')).measured;
    assert.equal(m.classes.beyondReject, 0);
});

unitCase({
    id: 'IT-NG-07', kind: 'CHAR', title: 'dual-tone grid acceptance counts',
    fn: 'decodeAudioSamples', expect: '2706 tested, 609 accepted: 109 within ±1.5 %, 288 between, 212 beyond ±3.5 % ' +
        '(P6-03 tone-energy check; before: 957 accepted, 110 within, 385 between, 462 beyond. Before P6-01: 1048, 110, 393, 545)'
}, async () => {
    const m = (await experiment('negative.dual-tone-grid')).measured;
    assert.deepEqual([m.tested, m.accepted, m.classes.withinAccept, m.classes.between, m.classes.beyondReject], [2706, 609, 109, 288, 212]);
});

unitCase({
    id: 'IT-NG-08', kind: 'CHAR', title: 'single out-of-band or in-band interferer (50-3900 Hz, -20..+6 dB) does not disturb decoding',
    fn: 'decodeAudioSamples', expect: '4/4 keys correct for every interferer frequency and level'
}, async () => {
    const m = (await experiment('negative.out-of-band-interference')).measured;
    for (const [f, levels] of Object.entries(m.byInterferer)) {
        for (const [db, v] of Object.entries(levels)) assert.equal(v.correct, v.of, `${f} Hz @ ${db} dB`);
    }
});

unitCase({
    id: 'IT-NG-09', kind: 'SPEC', title: 'tones above 4 kHz in 44.1/48 kHz input are not decoded after resampling',
    fn: 'resampleAudio + decodeAudioSamples', expect: '0 image-only signals decoded as their key',
    actual: '44.1 kHz: 108/108; 48 kHz: 132/132 decoded as the aliased key',
    knownFailure: 'resampleAudio has no anti-alias low-pass filter (P1 RS-07/RS-10)'
}, async () => {
    const m = (await experiment('negative.aliasing')).measured;
    for (const rate of ['44100', '48000']) assert.equal(m.byRate[rate].imageOnly.decodedAsKey, 0, rate);
});

unitCase({
    id: 'IT-NG-10', kind: 'CHAR', title: 'key 5 plus an aliased interferer: harmless at -20/-10 dB, miss or substitution at 0 dB',
    fn: 'resampleAudio + decodeAudioSamples', expect: '"5" at -20 and -10 dB; at 0 dB "" except 48 kHz with the 1477 Hz image (6523 Hz) -> "6"'
}, async () => {
    const m = (await experiment('negative.aliasing')).measured;
    for (const rate of ['44100', '48000']) {
        for (const [f, v] of Object.entries(m.byRate[rate].keyFivePlusAliasedInterferer)) {
            assert.equal(v.decodedByLevelDb[-20], '5', `${rate}/${f}`);
            assert.equal(v.decodedByLevelDb[-10], '5', `${rate}/${f}`);
            const expected0 = rate === '48000' && f === '1477' ? '6' : '';
            assert.equal(v.decodedByLevelDb[0], expected0, `${rate}/${f} @ 0 dB`);
        }
    }
});
