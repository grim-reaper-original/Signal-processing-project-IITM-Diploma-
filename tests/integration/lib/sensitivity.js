'use strict';

/*
 * Section F: minimum detectable amplitude and processing time.
 */

const S = require('../../harness/signals');
const M = require('../../harness/metrics');
const W = require('../../harness/wav');
const { Rng } = require('../../harness/rng');
const C = require('./common');

// Smallest amplitude from which every larger grid value decodes exactly.
function minAmplitudeClean(app, p = { fromMilli: 20, toMilli: 40, stepTenthMilli: 5, toneMs: 200, padMs: 100 }) {
    const amplitudes = [];
    for (let a = p.fromMilli * 10; a <= p.toMilli * 10; a += p.stepTenthMilli) amplitudes.push(C.round(a / 10000, 6));
    const perKey = {};
    for (const key of C.KEYS) {
        const ok = amplitudes.map(a => C.decode(app, C.padMs(C.appTone(app, key, p.toneMs, a), p.padMs, p.padMs)) === key);
        let aMin = null;
        for (let i = ok.length - 1; i >= 0 && ok[i]; i--) aMin = amplitudes[i];

        // Analytic bracket: RMS of every 320-sample frame position inside the
        // steady tone, per unit amplitude, computed from the signal alone.
        const unit = S.dtmfTone(key, { ms: p.toneMs, amplitude: 1 });
        let minFactor = Infinity;
        let maxFactor = 0;
        for (let start = 0; start + C.FRAME <= unit.length; start += 1) {
            const r = S.rms(unit.subarray(start, start + C.FRAME));
            minFactor = Math.min(minFactor, r);
            maxFactor = Math.max(maxFactor, r);
        }
        perKey[key] = {
            measuredMinAmplitude: aMin,
            analyticBracket: [C.round(0.015 / maxFactor, 6), C.round(0.015 / minFactor, 6)]
        };
    }
    return {
        id: 'sensitivity.min-amplitude-clean',
        scope: 'clean',
        params: { ...p, amplitudes: `${amplitudes[0]}..${amplitudes[amplitudes.length - 1]} step ${p.stepTenthMilli / 10000}` },
        analytic: {
            note: 'Clean frames are rejected only by the RMS gate (0.015). A full frame of a tone of amplitude A has RMS = A * f, ' +
                'f in [min, max] over frame positions, so the decoder should start accepting between 0.015/max and 0.015/min ' +
                '(analyticBracket). The bracket ignores partial frames at the tone edges.'
        },
        measured: { perKey }
    };
}

// Detection versus amplitude at a fixed absolute noise level, no padding
// (noise only during the tone, so false alarms in silence are excluded).
function minAmplitudeNoisy(app, p = {
    sigma: 0.02, fromCenti: 2, toCenti: 30, seeds: 3, trialsPerKeyPerSeed: 4, toneMs: 200,
    criterion: 'exact accuracy >= 0.95 and Wilson 95% lower bound >= 0.90, for this and every larger grid amplitude'
}) {
    const id = 'sensitivity.min-amplitude-noisy';
    const amplitudes = C.grid(p.fromCenti, p.toCenti, 1, 0.01);
    const curve = [];
    for (const a of amplitudes) {
        const stats = new M.DetectionStats();
        for (let s = 0; s < p.seeds; s++) {
            for (const key of C.KEYS) {
                for (let t = 0; t < p.trialsPerKeyPerSeed; t++) {
                    const tone = C.appTone(app, key, p.toneMs, a);
                    const hyp = C.decode(app, S.addWhiteNoise(tone, p.sigma, new Rng(C.seedFor(id, a, s, key, t))));
                    stats.add(key, hyp);
                }
            }
        }
        const summary = C.statsSummary(stats);
        const exact = summary.confidence95.exactSequenceAccuracy;
        curve.push({
            amplitude: a,
            snrDb: C.round(20 * Math.log10((a / 2) / p.sigma), 3),
            exact: exact.p,
            exactLower95: exact.lo,
            truePositiveRate: summary.truePositiveRate,
            insertionRate: summary.insertionRate,
            meets: exact.p >= 0.95 && exact.lo >= 0.9
        });
    }
    let aMin = null;
    for (let i = curve.length - 1; i >= 0 && curve[i].meets; i--) aMin = curve[i].amplitude;
    return {
        id,
        scope: 'noisy',
        params: { ...p, amplitudes: `${amplitudes[0]}..${amplitudes[amplitudes.length - 1]} step 0.01`, trialsPerAmplitude: p.seeds * 12 * p.trialsPerKeyPerSeed },
        measured: { minDetectableAmplitude: aMin, curve }
    };
}

// Wall-clock processing time. NOT deterministic: excluded from determinism checks.
async function processingTime(app, p = { repeats: 5, warmup: 1, audioSeconds: 60, seedLabel: 0 }) {
    const id = 'performance.processing-time';
    const rng = C.rngFor(id, p.seedLabel);
    const digits = Math.round(p.audioSeconds / 0.3);
    const sequence = Array.from({ length: digits }, () => rng.pick(C.KEYS)).join('');
    const signal = C.appSequence(app, sequence, 200, 100, 0.5);
    const audioSec = signal.length / C.FS;

    let decodedOk = false;
    const decodeTiming = M.timeIt(() => { decodedOk = C.decode(app, signal) === sequence; }, p);

    const big = S.sine({ freq: 1000, amp: 0.5, n: 48000 * p.audioSeconds, fs: 48000 });
    const resampleTiming = M.timeIt(() => app.api.resampleAudio(big, 48000, C.FS), p);

    const frame = S.dtmfTone('5', { n: C.FRAME });
    const frames = 20000;
    const frameTiming = M.timeIt(() => { for (let i = 0; i < frames; i++) app.api.validateDTMFFrame(frame); }, p);

    const tenSeconds = S.dtmfSequence(sequence.slice(0, 33), { toneMs: 200, pauseMs: 100, fs: 48000 });
    const stereo = W.encodeWav([tenSeconds, tenSeconds], { sampleRate: 48000 });
    const file = { arrayBuffer: async () => stereo.buffer.slice(stereo.byteOffset, stereo.byteOffset + stereo.length) };
    const fileTimes = [];
    for (let r = 0; r < p.warmup + p.repeats; r++) {
        const start = performance.now();
        await app.api.decodeAudioFile(file);
        if (r >= p.warmup) fileTimes.push(performance.now() - start);
    }
    const fileAudioSec = tenSeconds.length / 48000;

    return {
        id,
        scope: 'performance',
        deterministic: false,
        params: { ...p, decodeSignal: `${digits} digits, 200 ms tone / 100 ms pause`, fileDecode: '10 s stereo 48 kHz WAV via decodeAudioFile (stub AudioContext)' },
        measured: {
            decode: { audioSec, medianMs: C.round(decodeTiming.medianMs, 3), p95Ms: C.round(decodeTiming.p95Ms, 3), realTimeFactor: C.round(M.realTimeFactor(decodeTiming.medianMs, audioSec), 8), decodedCorrectly: decodedOk },
            resample48kTo8k: { audioSec: p.audioSeconds, medianMs: C.round(resampleTiming.medianMs, 3), realTimeFactor: C.round(M.realTimeFactor(resampleTiming.medianMs, p.audioSeconds), 8) },
            validateFrame: { microsecondsPerFrame: C.round(frameTiming.medianMs * 1000 / frames, 4) },
            decodeAudioFile: { audioSec: C.round(fileAudioSec, 4), medianMs: C.round(M.percentile(fileTimes, 0.5), 3), realTimeFactor: C.round(M.realTimeFactor(M.percentile(fileTimes, 0.5), fileAudioSec), 8) }
        }
    };
}

module.exports = { minAmplitudeClean, minAmplitudeNoisy, processingTime };
