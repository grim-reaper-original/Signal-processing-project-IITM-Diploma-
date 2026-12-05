'use strict';

// Section F: minimum detectable amplitude and processing time.

const { assert, unitCase, experiment, C } = require('./_it');

const GRID_STEP = 0.0005;

unitCase({
    id: 'IT-SP-01', kind: 'CHAR', title: 'clean minimum detectable amplitude matches the analytic RMS-gate bracket',
    fn: 'decodeAudioSamples (RMS gate 0.015)', expect: 'per key A_min in 0.0300-0.0305 and inside [0.015/maxRMS, 0.015/minRMS] widened by one grid step (0.0005)'
}, async () => {
    const m = (await experiment('sensitivity.min-amplitude-clean')).measured;
    for (const k of C.KEYS) {
        const { measuredMinAmplitude: a, analyticBracket: [lo, hi] } = m.perKey[k];
        assert.ok(a >= 0.03 && a <= 0.0305, `${k}: ${a}`);
        assert.ok(a >= lo - GRID_STEP && a <= hi + GRID_STEP, `${k}: ${a} not in [${lo}, ${hi}] ± step`);
    }
});

unitCase({
    id: 'IT-SP-02', kind: 'CHAR', title: 'minimum detectable amplitude with sigma = 0.02 noise (no padding)',
    fn: 'decodeAudioSamples', expect: 'A_min = 0.03 (exact 0.993, Wilson lower 0.962); at 0.02 exact 0.917 does not meet the criterion'
}, async () => {
    const m = (await experiment('sensitivity.min-amplitude-noisy')).measured;
    assert.equal(m.minDetectableAmplitude, 0.03);
    const at = a => m.curve.find(c => c.amplitude === a);
    assert.equal(at(0.02).meets, false);
    assert.equal(at(0.03).exact, 0.993056);
    assert.ok(m.curve.filter(c => c.amplitude >= 0.03).every(c => c.meets));
});

unitCase({
    id: 'IT-SP-03', kind: 'SPEC', title: 'decoding and file decoding run faster than real time',
    fn: 'decodeAudioSamples, resampleAudio, decodeAudioFile', expect: 'real-time factor < 1 for decode, 48k->8k resample and decodeAudioFile; long decode correct',
    actual: 'machine-dependent; values recorded in the baseline but never compared'
}, async t => {
    const m = (await experiment('performance.processing-time')).measured;
    const max = C.REQUIREMENTS.realTimeFactorMax.value;
    assert.equal(m.decode.decodedCorrectly, true);
    for (const k of ['decode', 'resample48kTo8k', 'decodeAudioFile']) assert.ok(m[k].realTimeFactor < max, `${k}: ${m[k].realTimeFactor}`);
    t.diagnostic(`RTF decode ${m.decode.realTimeFactor}, resample ${m.resample48kTo8k.realTimeFactor}, file ${m.decodeAudioFile.realTimeFactor}`);
});
