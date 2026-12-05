'use strict';

/*
 * Shared infrastructure for the P2 integration experiments.
 *
 * - The application is the shared sandbox from the P1 helpers (unmodified
 *   js/dsp.js, encoder.js, decoder.js, noise.js), plus two browser stand-ins
 *   installed into the sandbox:
 *     Chart         - no-op chart, so noise.js runNoiseExperiment() can finish.
 *     AudioContext  - decodeAudioData() parses WAV bytes with the independent
 *                     harness parser and returns them at the FILE's sample rate.
 *                     A real browser would also resample to the context rate;
 *                     that step is not reproduced.
 * - Every random quantity is drawn from Rng(deriveSeed("P2", experimentId, ...)).
 * - Requirements carry a source tag:
 *     cited    - external figure as cited in the verification plan; confirm
 *                against the course specification.
 *     proposed - engineering target chosen for this project.
 *     analytic - follows from the application's own design or from maths.
 */

const { getApp, REQUIREMENTS: P1_REQUIREMENTS } = require('../../unit/_helpers');
const S = require('../../harness/signals');
const M = require('../../harness/metrics');
const W = require('../../harness/wav');
const { Rng, deriveSeed } = require('../../harness/rng');

const FS = 8000;
const FRAME = 320;
const HOP = 80;
const KEYS = [...S.SUPPORTED_KEYS];
const DTMF_FREQUENCIES = [...S.LOW_FREQUENCIES, ...S.HIGH_FREQUENCIES];
const SEED_NAMESPACE = 'P2';
const SEED_SCHEME = 'seed = deriveSeed("P2", experimentId, ...labels) (tests/harness/rng.js)';

const REQUIREMENTS = Object.freeze({
    cleanRoundTripExact: { value: 1, unit: 'fraction', source: 'analytic', note: 'every clean, well-formed sequence decodes exactly' },
    frequencyAccept: { value: P1_REQUIREMENTS.frequencyAcceptFraction, unit: 'fraction', source: 'cited', note: 'ITU-T Q.24: must operate within ±1.5 %' },
    frequencyReject: { value: P1_REQUIREMENTS.frequencyRejectFraction, unit: 'fraction', source: 'cited', note: 'ITU-T Q.24: must not operate beyond ±3.5 %' },
    minAcceptDurationMs: { value: 40, unit: 'ms', source: 'cited', note: 'tones of 40 ms or longer must be accepted' },
    maxRejectDurationMs: { value: 20, unit: 'ms', source: 'cited', note: 'tones shorter than about 23 ms must be rejected; tested at 20 ms' },
    minInterDigitPauseMs: { value: 40, unit: 'ms', source: 'cited', note: 'a 40 ms pause must separate repeated digits' },
    noiseOnlyDigits: { value: 0, unit: 'digits', source: 'proposed', note: 'noise without DTMF produces no digits' },
    singleToneDigits: { value: 0, unit: 'digits', source: 'analytic', note: 'DTMF needs one tone from each group' },
    aliasImageDigits: { value: 0, unit: 'digits', source: 'proposed', note: 'content above 4 kHz never decodes as a digit' },
    resamplerPassbandDb: { value: P1_REQUIREMENTS.resamplerPassbandDb, unit: 'dB', source: 'proposed', note: 'DTMF band gain within ±0.5 dB' },
    resamplerAliasRejectionDb: { value: P1_REQUIREMENTS.resamplerAliasRejectionDb, unit: 'dB', source: 'proposed', note: 'images attenuated by >= 40 dB' },
    highSnrExactAccuracy: { value: 0.99, snrDb: 20, unit: 'fraction', source: 'proposed', note: 'exact accuracy >= 0.99 at SNR >= 20 dB in both protocols' },
    realTimeFactorMax: { value: 1, unit: 'ratio', source: 'analytic', note: 'decoding must be faster than real time' }
});

class ChartStub {
    constructor(canvas, config) {
        this.canvas = canvas;
        this.config = config;
    }
    update() {}
    destroy() {}
}

class AudioContextStub {
    constructor() {
        this.state = 'running';
    }
    async resume() {}
    async decodeAudioData(arrayBuffer) {
        const wav = W.parseWav(arrayBuffer);
        return {
            numberOfChannels: wav.channels,
            length: wav.frames,
            sampleRate: wav.sampleRate,
            duration: wav.durationSec,
            getChannelData: channel => wav.channelData[channel]
        };
    }
}

const STUBS = Object.freeze({
    Chart: 'no-op stand-in for Chart.js (noise.js chart only)',
    AudioContext: 'decodeAudioData() = independent harness WAV parser, no resampling to a context rate'
});

let stubsInstalled = false;

function getIntegrationApp() {
    const app = getApp();
    if (!stubsInstalled) {
        app.context.Chart = ChartStub;
        app.context.AudioContext = AudioContextStub;
        stubsInstalled = true;
    }
    return app;
}

function seedFor(...labels) {
    return deriveSeed(SEED_NAMESPACE, ...labels);
}

function rngFor(...labels) {
    return new Rng(seedFor(...labels));
}

function decode(app, signal) {
    return app.api.decodeAudioSamples(signal).sequence;
}

function padMs(signal, beforeMs = 100, afterMs = 100) {
    return S.pad(signal, { beforeMs, afterMs });
}

function appTone(app, key, ms, amplitude) {
    return Float32Array.from(app.api.generateDTMFTone(key, ms, amplitude));
}

function appSequence(app, keys, toneMs, pauseMs, amplitude) {
    return Float32Array.from(app.api.generateSequence(keys, toneMs, pauseMs, amplitude));
}

// Stable rounding for reported floating-point values (does not affect decisions).
function round(value, digits = 6) {
    if (value === null || !Number.isFinite(value)) return value;
    const r = Number(value.toFixed(digits));
    return Object.is(r, -0) ? 0 : r;
}

function wilsonRounded(k, n) {
    const w = M.wilson(k, n);
    return w && { k, n, p: round(w.p), lo: round(w.lo), hi: round(w.hi) };
}

// Plain-data summary of a DetectionStats instance (rates rounded).
function statsSummary(stats) {
    const s = stats.summary();
    const out = { counts: s.counts };
    for (const key of ['truePositiveRate', 'missRate', 'substitutionRate', 'insertionRate',
        'digitErrorRate', 'exactSequenceAccuracy', 'precision', 'falsePositiveRate', 'falseAlarmsPerMinute']) {
        out[key] = round(s[key]);
    }
    out.confidence95 = {
        truePositiveRate: wilsonRounded(s.counts.hits, s.counts.referenceSymbols),
        exactSequenceAccuracy: wilsonRounded(s.counts.exactMatches, s.counts.trials),
        falsePositiveRate: wilsonRounded(s.counts.negativeTrialsWithOutput, s.counts.negativeTrials)
    };
    return out;
}

// Integer grid helper: values from..to inclusive in integer units, scaled.
function grid(from, to, step, scale = 1) {
    const out = [];
    for (let i = from; i <= to; i += step) out.push(round(i * scale, 10));
    return out;
}

// Offset of a frequency from the centre of the Goertzel bin the decoder
// uses for nominal frequency `nominal` (N = 320, fs = 8000), in bins.
function binOffset(frequency, nominal) {
    const k = Math.round(FRAME * nominal / FS);
    return (frequency - k * FS / FRAME) * FRAME / FS;
}

module.exports = {
    FS,
    FRAME,
    HOP,
    KEYS,
    DTMF_FREQUENCIES,
    SEED_NAMESPACE,
    SEED_SCHEME,
    REQUIREMENTS,
    STUBS,
    getIntegrationApp,
    seedFor,
    rngFor,
    decode,
    padMs,
    appTone,
    appSequence,
    round,
    wilsonRounded,
    statsSummary,
    grid,
    binOffset
};
