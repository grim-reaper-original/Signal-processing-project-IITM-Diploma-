'use strict';

/*
 * Section D: application WAV encoder -> independent harness parser ->
 * application resampler -> application decoder, at several sample rates.
 * Also the application's decodeAudioFile() with the AudioContext stand-in
 * described in common.js (no browser resampling).
 */

const S = require('../../harness/signals');
const W = require('../../harness/wav');
const { dftAt } = require('../../unit/_helpers');
const C = require('./common');

const RATES = [8000, 11025, 16000, 22050, 32000, 44100, 48000];

async function appWavBytes(app, samples, rate) {
    return Buffer.from(await app.api.createWavBlob(samples, rate).arrayBuffer());
}

function asFile(bytes) {
    return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
}

async function wavRoundTrip(app, p = { sequence: '0123456789*#', toneMs: 100, pauseMs: 100, amplitude: 0.5, padMs: 100 }) {
    const source = C.padMs(C.appSequence(app, p.sequence, p.toneMs, p.pauseMs, p.amplitude), p.padMs, p.padMs);
    const bytes = await appWavBytes(app, source, C.FS);
    const parsed = W.parseWav(bytes);
    let maxErrorLsb = 0;
    for (let i = 0; i < source.length; i++) {
        maxErrorLsb = Math.max(maxErrorLsb, Math.abs(parsed.channelData[0][i] - source[i]) * 32768);
    }
    return {
        id: 'wav.round-trip-8k',
        scope: 'clean',
        params: p,
        measured: {
            bytes: bytes.length,
            header: { sampleRate: parsed.sampleRate, channels: parsed.channels, bitsPerSample: parsed.bitsPerSample, frames: parsed.frames },
            framesEqualSourceLength: parsed.frames === source.length,
            maxSampleErrorLsb: C.round(maxErrorLsb, 4),
            decoded: C.decode(app, parsed.channelData[0])
        },
        analytic: { maxSampleErrorLsbBound: 2, note: 'truncation (< 1 LSB) plus parser scale 1/32768 vs encoder 32767 (< 1 LSB)' }
    };
}

async function multiRate(app, p = { rates: RATES, sequence: '0123456789*#', toneMs: 100, pauseMs: 100, amplitude: 0.5, padMs: 100 }) {
    const byRate = {};
    for (const rate of p.rates) {
        const signal = S.dtmfSequence(p.sequence, {
            toneMs: p.toneMs, pauseMs: p.pauseMs, amplitude: p.amplitude, fs: rate, leadMs: p.padMs, tailMs: p.padMs
        });

        // Path 1: app WAV encoder -> harness parser -> app resampler -> app decoder.
        const bytes = await appWavBytes(app, signal, rate);
        const parsed = W.parseWav(bytes);
        const resampled = app.api.resampleAudio(parsed.channelData[0], parsed.sampleRate, C.FS);
        const viaParser = C.decode(app, resampled);

        // Path 2: app decodeAudioFile() (mono mix + resample + decode) on the same mono file.
        const mono = await app.api.decodeAudioFile(asFile(bytes));

        // Path 3: stereo file (written by the harness; the app encoder is mono-only), right = 0.5 x left.
        const stereoBytes = W.encodeWav([signal, signal.map(v => 0.5 * v)], { sampleRate: rate });
        const stereo = await app.api.decodeAudioFile(asFile(stereoBytes));

        byRate[rate] = {
            parsedRate: parsed.sampleRate,
            resampledLength: resampled.length,
            appWavParserResamplerDecoder: viaParser,
            decodeAudioFileMono: mono.sequence,
            decodeAudioFileStereo: stereo.sequence
        };
    }
    return {
        id: 'wav.multi-rate-pipeline',
        scope: 'clean',
        params: { ...p, audioContext: C.STUBS.AudioContext },
        measured: { byRate, allExact: Object.values(byRate).every(r =>
            r.appWavParserResamplerDecoder === p.sequence && r.decodeAudioFileMono === p.sequence && r.decodeAudioFileStereo === p.sequence) }
    };
}

// Pass-band gain and alias rejection measured through the WAV path.
async function passbandAlias(app, p = { rates: [11025, 16000, 22050, 32000, 44100, 48000], amplitude: 0.5 }) {
    const measure = async (freq, rate, at) => {
        const x = S.sine({ freq, amp: p.amplitude, n: rate, fs: rate }); // 1 s
        const parsed = W.parseWav(await appWavBytes(app, x, rate));
        const y = app.api.resampleAudio(parsed.channelData[0], rate, C.FS);
        return dftAt(y, at, C.FS).amplitude / p.amplitude;
    };

    const byRate = {};
    for (const rate of p.rates) {
        const passband = {};
        for (const f of C.DTMF_FREQUENCIES) passband[f] = C.round(20 * Math.log10(await measure(f, rate, f)), 4);

        const images = [];
        for (const f of C.DTMF_FREQUENCIES) {
            for (let m = 1; m * C.FS - f < rate / 2; m++) {
                for (const img of [m * C.FS - f, m * C.FS + f]) {
                    if (img > C.FS / 2 && img < rate / 2) {
                        const gain = await measure(img, rate, f);
                        images.push({ imageHz: img, aliasHz: f, rejectionDb: C.round(-20 * Math.log10(gain), 4) });
                    }
                }
            }
        }
        const gains = Object.values(passband);
        const rejections = images.map(i => i.rejectionDb);
        byRate[rate] = {
            passbandDb: passband,
            passbandMinDb: Math.min(...gains),
            passbandMaxDb: Math.max(...gains),
            imagesTested: images.length,
            aliasRejectionMinDb: images.length ? Math.min(...rejections) : null,
            aliasRejectionMaxDb: images.length ? Math.max(...rejections) : null,
            images
        };
    }
    return {
        id: 'wav.passband-alias',
        scope: 'clean',
        params: { ...p, signal: '1 s sine at the source rate, written by createWavBlob, parsed by the harness, resampled by resampleAudio', estimator: 'single-bin DFT over the 8000 output samples' },
        analytic: {
            note: 'Integer ratios (16k, 32k, 48k) are plain decimation: pass-band 0 dB (up to 16-bit quantisation) and alias rejection 0 dB. ' +
                'Non-integer ratios: gain between min_mu Re{((1-mu) + mu e^{jw}) e^{-j mu w}} and 1.'
        },
        measured: { byRate }
    };
}

module.exports = { wavRoundTrip, multiRate, passbandAlias, RATES };
