'use strict';

// Section D: app WAV encoder -> harness parser -> app resampler -> app decoder.

const { assert, unitCase, experiment, C } = require('./_it');

const SEQ = '0123456789*#';

unitCase({
    id: 'IT-WR-01', kind: 'SPEC', title: '8 kHz WAV written by the app, parsed independently, decodes exactly',
    fn: 'createWavBlob -> parseWav -> decodeAudioSamples', expect: 'header 8000 Hz/1 ch/16 bit, all frames, max error <= 2 LSB (analytic), decoded "0123456789*#"'
}, async () => {
    const m = (await experiment('wav.round-trip-8k')).measured;
    assert.deepEqual(m.header, { sampleRate: 8000, channels: 1, bitsPerSample: 16, frames: 20000 });
    assert.equal(m.framesEqualSourceLength, true);
    assert.ok(m.maxSampleErrorLsb <= 2, String(m.maxSampleErrorLsb));
    assert.equal(m.decoded, SEQ);
});

unitCase({
    id: 'IT-WR-02', kind: 'CHAR', title: 'WAV sample error is above the ideal 0.5 LSB (truncation + asymmetric scale)',
    fn: 'createWavBlob', expect: 'max sample error 1.4922 LSB (P1 W-07)'
}, async () => {
    const m = (await experiment('wav.round-trip-8k')).measured;
    assert.equal(m.maxSampleErrorLsb, 1.4922);
    assert.equal(m.bytes, 40044);
});

unitCase({
    id: 'IT-WR-03', kind: 'SPEC', title: 'clean DTMF at 8, 11.025, 16, 22.05, 32, 44.1 and 48 kHz decodes exactly on all three paths',
    fn: 'createWavBlob/parseWav/resampleAudio/decodeAudioFile', expect: 'every rate, mono WAV path, decodeAudioFile mono and stereo -> "0123456789*#"'
}, async () => {
    const m = (await experiment('wav.multi-rate-pipeline')).measured;
    for (const rate of [8000, 11025, 16000, 22050, 32000, 44100, 48000]) {
        const r = m.byRate[rate];
        assert.equal(r.parsedRate, rate);
        assert.equal(r.appWavParserResamplerDecoder, SEQ, `${rate} parser`);
        assert.equal(r.decodeAudioFileMono, SEQ, `${rate} mono`);
        assert.equal(r.decodeAudioFileStereo, SEQ, `${rate} stereo`);
    }
    assert.equal(m.allExact, true);
});

unitCase({
    id: 'IT-WR-04', kind: 'SPEC', title: 'resampler pass-band gain within ±0.5 dB at all DTMF frequencies',
    fn: 'resampleAudio', expect: 'every rate and frequency within ±0.5 dB',
    actual: '11025 Hz: -0.5164 dB at 1477 Hz and -0.632 dB at 1633 Hz; other rates within 0.16 dB',
    knownFailure: 'linear interpolation droops toward high frequencies at small, non-integer ratios (P1 RS-07 class)'
}, async () => {
    const m = (await experiment('wav.passband-alias')).measured;
    const limit = C.REQUIREMENTS.resamplerPassbandDb.value;
    for (const [rate, r] of Object.entries(m.byRate)) {
        assert.ok(r.passbandMinDb >= -limit && r.passbandMaxDb <= limit, `${rate}: ${r.passbandMinDb}..${r.passbandMaxDb}`);
    }
});

unitCase({
    id: 'IT-WR-05', kind: 'CHAR', title: 'pass-band failure is confined to 11025 Hz and to its top two frequencies',
    fn: 'resampleAudio', expect: '11025 Hz: 1477 and 1633 Hz outside ±0.5 dB, the rest inside; all other rates inside'
}, async () => {
    const m = (await experiment('wav.passband-alias')).measured;
    const outside = [];
    for (const [rate, r] of Object.entries(m.byRate)) {
        for (const [f, db] of Object.entries(r.passbandDb)) if (Math.abs(db) > 0.5) outside.push(`${rate}/${f}`);
    }
    assert.deepEqual(outside, ['11025/1477', '11025/1633']);
});

unitCase({
    id: 'IT-WR-06', kind: 'SPEC', title: 'images that fold into the DTMF band are attenuated by >= 40 dB',
    fn: 'resampleAudio', expect: 'alias rejection >= 40 dB at every rate with images',
    actual: '16/32/48 kHz: 0.0005 dB; 22.05 kHz: 2.45-5.84 dB; 44.1 kHz: 0.60-4.84 dB',
    knownFailure: 'no anti-alias filter (P1 RS-10)'
}, async () => {
    const m = (await experiment('wav.passband-alias')).measured;
    for (const [rate, r] of Object.entries(m.byRate)) {
        if (r.imagesTested > 0) assert.ok(r.aliasRejectionMinDb >= C.REQUIREMENTS.resamplerAliasRejectionDb.value, `${rate}: ${r.aliasRejectionMinDb}`);
    }
});

unitCase({
    id: 'IT-WR-07', kind: 'CHAR', title: 'integer-ratio rates are pure decimation: images pass at full level',
    fn: 'resampleAudio', expect: '16/32/48 kHz: pass-band and alias rejection both |x| <= 0.001 dB (analytic: 0 dB up to 16-bit quantisation)'
}, async () => {
    const m = (await experiment('wav.passband-alias')).measured;
    for (const rate of ['16000', '32000', '48000']) {
        const r = m.byRate[rate];
        assert.ok(Math.abs(r.passbandMinDb) <= 0.001 && Math.abs(r.passbandMaxDb) <= 0.001, rate);
        assert.ok(r.imagesTested > 0 && Math.abs(r.aliasRejectionMaxDb) <= 0.001, rate);
    }
    assert.equal(m.byRate['11025'].imagesTested, 0);
});
