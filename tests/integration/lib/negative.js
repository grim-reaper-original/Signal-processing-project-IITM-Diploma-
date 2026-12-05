'use strict';

/*
 * Section C: inputs that contain no valid DTMF digit (or contain interference).
 * Noise is generated with the harness Rng (Box-Muller, both branches used).
 */

const S = require('../../harness/signals');
const M = require('../../harness/metrics');
const C = require('./common');
const { decodeTone } = require('./timing');

// Noise sigmas: the noise level of each SNR point used in noise.js (tone RMS
// 0.35/2 = 0.175, sigma = 0.175 / 10^(snr/20)) plus values around the RMS gate.
const SNR_EQUIVALENT_SIGMAS = Object.fromEntries(
    C.grid(-10, 30, 5).map(snr => [`snr${snr}dB`, C.round(0.175 / Math.pow(10, snr / 20), 6)]));

function noiseOnly(app, p = {
    sigmas: { gate0p0100: 0.01, gate0p0149: 0.0149, gate0p0150: 0.015, gate0p0200: 0.02, ...SNR_EQUIVALENT_SIGMAS },
    seeds: 3, secondsPerSeed: 60, chunkSeconds: 1
}) {
    const id = 'negative.noise-only';
    const bySigma = {};
    for (const [label, sigma] of Object.entries(p.sigmas)) {
        const stats = new M.DetectionStats();
        const decodedDigits = {};
        for (let s = 0; s < p.seeds; s++) {
            const rng = C.rngFor(id, label, s);
            for (let chunk = 0; chunk < p.secondsPerSeed / p.chunkSeconds; chunk++) {
                const hyp = C.decode(app, S.whiteNoise({ sigma, ms: p.chunkSeconds * 1000 }, rng));
                stats.add('', hyp, { durationSec: p.chunkSeconds });
                for (const d of hyp) decodedDigits[d] = (decodedDigits[d] || 0) + 1;
            }
        }
        const summary = C.statsSummary(stats);
        bySigma[label] = {
            sigma,
            secondsTested: p.seeds * p.secondsPerSeed,
            falseDigits: summary.counts.negativeFalseSymbols,
            falseAlarmsPerMinute: summary.falseAlarmsPerMinute,
            oneSecondTrialFalsePositiveRate: summary.falsePositiveRate,
            confidence95: summary.confidence95.falsePositiveRate,
            decodedDigits
        };
    }
    return {
        id,
        scope: 'noise-only',
        params: { ...p, generator: 'harness Rng.gaussian', trial: 'each 1 s chunk decoded independently' },
        analytic: {
            note: 'Frames are rejected when RMS < 0.015. For sigma = 0.01 the 320-sample frame RMS has standard deviation ' +
                'about sigma / sqrt(640) = 0.0004, so exceeding 0.015 is a > 12 sigma event: no false digits are expected. ' +
                'Above the gate, only the relative dominance test remains.'
        },
        measured: { bySigma }
    };
}

function singleFrequency(app, p = { phases: 16, toneMs: 300, amplitude: 0.25, sweepFromHz: 300, sweepToHz: 3800, sweepStepHz: 10, lowNoiseSigma: 0.005, padMs: 100 }) {
    const id = 'negative.single-frequency';
    const pad = x => C.padMs(x, p.padMs, p.padMs);

    const nominal = {};
    for (const f of C.DTMF_FREQUENCIES) {
        const outputs = [];
        for (let k = 0; k < p.phases; k++) {
            outputs.push(C.decode(app, pad(S.sine({ freq: f, amp: p.amplitude, phase: 2 * Math.PI * k / p.phases, ms: p.toneMs }))));
        }
        nominal[f] = { phasesEmittingDigits: outputs.filter(Boolean).length, phases: p.phases, outputs: [...new Set(outputs.filter(Boolean))] };
    }

    const sweepClean = [];
    const sweepNoisy = [];
    const rng = C.rngFor(id, 'sweep-noise');
    for (let f = p.sweepFromHz; f <= p.sweepToHz; f += p.sweepStepHz) {
        const tone = pad(S.sine({ freq: f, amp: p.amplitude, ms: p.toneMs }));
        const clean = C.decode(app, tone);
        if (clean) sweepClean.push({ frequency: f, decoded: clean });
        const noisy = C.decode(app, S.addWhiteNoise(tone, p.lowNoiseSigma, rng));
        if (noisy) sweepNoisy.push({ frequency: f, decoded: noisy });
    }
    const sweepCount = Math.floor((p.sweepToHz - p.sweepFromHz) / p.sweepStepHz) + 1;

    return {
        id,
        scope: 'negative',
        params: p,
        measured: {
            nominal,
            sweepClean: { frequenciesTested: sweepCount, emitting: sweepClean.length, cases: sweepClean },
            sweepWithLowNoise: { frequenciesTested: sweepCount, emitting: sweepNoisy.length, cases: sweepNoisy }
        }
    };
}

function dualGrid(app, p = { lowFromHz: 600, lowToHz: 1000, highFromHz: 1100, highToHz: 1750, stepHz: 10, toneMs: 300, ampEach: 0.25, padMs: 100 }) {
    const accept = C.REQUIREMENTS.frequencyAccept.value;
    const reject = C.REQUIREMENTS.frequencyReject.value;
    const classes = { withinAccept: 0, between: 0, beyondReject: 0 };
    const perKeyBeyond = {};
    const examplesBeyond = [];
    let tested = 0;
    let accepted = 0;
    for (let low = p.lowFromHz; low <= p.lowToHz; low += p.stepHz) {
        for (let high = p.highFromHz; high <= p.highToHz; high += p.stepHz) {
            tested++;
            const got = C.decode(app, C.padMs(S.dualTone({ low, high, ampLow: p.ampEach, ampHigh: p.ampEach, ms: p.toneMs }), p.padMs, p.padMs));
            if (got.length !== 1) continue;
            accepted++;
            const nominal = S.keyFrequencies(got);
            const dev = Math.max(Math.abs(low / nominal.low - 1), Math.abs(high / nominal.high - 1));
            if (dev <= accept) classes.withinAccept++;
            else if (dev < reject) classes.between++;
            else {
                classes.beyondReject++;
                perKeyBeyond[got] = (perKeyBeyond[got] || 0) + 1;
                if (examplesBeyond.length < 10) examplesBeyond.push({ low, high, decoded: got, maxDeviation: C.round(dev, 4) });
            }
        }
    }
    return {
        id: 'negative.dual-tone-grid',
        scope: 'negative',
        params: p,
        measured: { tested, accepted, classes, perKeyBeyondReject: perKeyBeyond, examplesBeyondReject: examplesBeyond }
    };
}

// Valid key plus a non-DTMF in-band interferer (fs = 8 kHz).
function outOfBandInterference(app, p = {
    keys: ['1', '5', '9', '#'], interferersHz: [50, 60, 120, 300, 500, 1100, 2000, 2500, 3000, 3400, 3900],
    levelsDb: [-20, -10, 0, 6], toneMs: 200, amplitude: 0.5, padMs: 100
}) {
    const byInterferer = {};
    for (const fi of p.interferersHz) {
        const byLevel = {};
        for (const level of p.levelsDb) {
            const stats = new M.DetectionStats();
            for (const key of p.keys) {
                const tone = S.dtmfTone(key, { ms: p.toneMs, amplitude: p.amplitude });
                const interferer = S.sine({ freq: fi, amp: (p.amplitude / 2) * Math.pow(10, level / 20), n: tone.length });
                const x = tone.map((v, i) => v + interferer[i]);
                stats.add(key, C.decode(app, C.padMs(x, p.padMs, p.padMs)));
            }
            const s = stats.summary().counts;
            byLevel[level] = { correct: s.exactMatches, of: p.keys.length, misses: s.deletions, substitutions: s.substitutions, insertions: s.insertions };
        }
        byInterferer[fi] = byLevel;
    }
    return {
        id: 'negative.out-of-band-interference',
        scope: 'interference',
        params: { ...p, level: 'interferer amplitude relative to each DTMF component (A/2)' },
        measured: { byInterferer }
    };
}

// Content above 4 kHz at 44.1 / 48 kHz input, through resampleAudio.
function aliasing(app, p = { rates: [44100, 48000], toneMs: 300, ampEach: 0.25, padMs: 100, interfererLevelsDb: [-20, -10, 0] }) {
    const byRate = {};
    for (const rate of p.rates) {
        const imagesOf = f => {
            const out = [];
            for (let m = 1; m * C.FS - f < rate / 2; m++) {
                for (const img of [m * C.FS - f, m * C.FS + f]) {
                    if (img > C.FS / 2 && img < rate / 2) out.push(img);
                }
            }
            return out;
        };
        const run = (low, high, ampLow = p.ampEach, ampHigh = p.ampEach) => {
            const x = S.dualTone({ low, high, ampLow, ampHigh, ms: p.toneMs, fs: rate });
            return C.decode(app, C.padMs(app.api.resampleAudio(x, rate, C.FS), p.padMs, p.padMs));
        };

        // (a) image-only: one or both tones replaced by an image above 4 kHz.
        const imageOnly = { tested: 0, decodedAsKey: 0, examples: [] };
        for (const key of C.KEYS) {
            const { low, high } = S.keyFrequencies(key);
            const variants = [
                ...imagesOf(low).map(img => ({ low: img, high, replaced: 'low' })),
                ...imagesOf(high).map(img => ({ low, high: img, replaced: 'high' })),
                { low: imagesOf(low)[0], high: imagesOf(high)[0], replaced: 'both' }
            ];
            for (const v of variants) {
                imageOnly.tested++;
                const got = run(v.low, v.high);
                if (got === key) {
                    imageOnly.decodedAsKey++;
                    if (imageOnly.examples.length < 8) imageOnly.examples.push({ key, ...v });
                }
            }
        }

        // (b) valid key "5" (770 + 1336) plus an interferer whose alias lands on a competing DTMF frequency.
        const interference = {};
        for (const competitor of [697, 852, 1209, 1477]) {
            const image = imagesOf(competitor)[0];
            const levels = {};
            for (const level of p.interfererLevelsDb) {
                const tone = S.dualTone({ low: 770, high: 1336, ampLow: p.ampEach, ampHigh: p.ampEach, ms: p.toneMs, fs: rate });
                const intr = S.sine({ freq: image, amp: p.ampEach * Math.pow(10, level / 20), n: tone.length, fs: rate });
                const x = tone.map((v, i) => v + intr[i]);
                levels[level] = C.decode(app, C.padMs(app.api.resampleAudio(x, rate, C.FS), p.padMs, p.padMs));
            }
            interference[competitor] = { imageHz: image, decodedByLevelDb: levels };
        }
        byRate[rate] = { imageOnly, keyFivePlusAliasedInterferer: interference };
    }
    return {
        id: 'negative.aliasing',
        scope: 'interference',
        params: p,
        analytic: { note: 'Images at m*8000 +- f fold onto f when resampled to 8 kHz without a low-pass filter (exactly, for integer ratios).' },
        measured: { byRate }
    };
}

module.exports = { noiseOnly, singleFrequency, dualGrid, outOfBandInterference, aliasing, SNR_EQUIVALENT_SIGMAS, decodeTone };
