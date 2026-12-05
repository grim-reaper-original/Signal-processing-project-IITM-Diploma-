'use strict';

/*
 * Reference signal generators for experiments.
 *
 * These are written independently of the application's generator so they
 * can be used to check it. All arithmetic is in float64; outputs are
 * Float32Array (the application's sample type).
 *
 * Conventions (match the application unless stated):
 * - Default sample rate 8000 Hz.
 * - Duration to samples: floor(fs * ms / 1000).
 * - dtmfTone amplitude A means each component has amplitude A/2, so the peak
 *   is <= A and the clean RMS is A/2 (as in js/dsp.js generateDTMFTone).
 * - Twist T dB = 20*log10(ampLow / ampHigh). It is applied symmetrically:
 *   ampLow = A/2 * 10^(T/40), ampHigh = A/2 * 10^(-T/40).
 * - Frequency deviation is a FRACTION: 0.015 means +1.5 %.
 * - Phase restarts at the start of every tone, as in the application.
 * - All randomness comes from an explicit Rng argument; nothing here uses
 *   Math.random.
 */

const {
    assertFiniteNumber,
    assertNonNegativeInteger
} = require('./util');

const DEFAULT_SAMPLE_RATE = 8000;

const LOW_FREQUENCIES = Object.freeze([697, 770, 852, 941]);
const HIGH_FREQUENCIES = Object.freeze([1209, 1336, 1477, 1633]);
const KEYPAD_ROWS = Object.freeze(['123A', '456B', '789C', '*0#D']);
const ALL_KEYS = Object.freeze(KEYPAD_ROWS.join('').split(''));
const SUPPORTED_KEYS = Object.freeze('123456789*0#'.split(''));

function keyFrequencies(key) {
    for (let row = 0; row < 4; row++) {
        const col = KEYPAD_ROWS[row].indexOf(key);
        if (col !== -1 && typeof key === 'string' && key.length === 1) {
            return { low: LOW_FREQUENCIES[row], high: HIGH_FREQUENCIES[col] };
        }
    }
    throw new RangeError(`Unknown DTMF key: ${JSON.stringify(key)}`);
}

function keyForFrequencies(low, high) {
    const row = LOW_FREQUENCIES.indexOf(low);
    const col = HIGH_FREQUENCIES.indexOf(high);
    return row === -1 || col === -1 ? null : KEYPAD_ROWS[row][col];
}

function checkSampleRate(fs) {
    assertFiniteNumber(fs, 'fs');
    if (fs <= 0) throw new RangeError(`fs must be positive, got ${fs}`);
}

function msToSamples(ms, fs = DEFAULT_SAMPLE_RATE) {
    assertFiniteNumber(ms, 'ms');
    checkSampleRate(fs);
    if (ms < 0) throw new RangeError(`ms must be >= 0, got ${ms}`);
    return Math.floor(fs * ms / 1000);
}

// Length from either an explicit sample count `n` or a duration `ms`.
function resolveLength({ n, ms, fs = DEFAULT_SAMPLE_RATE }) {
    if (n !== undefined) {
        assertNonNegativeInteger(n, 'n');
        return n;
    }
    if (ms === undefined) {
        throw new RangeError('Specify either n (samples) or ms (milliseconds)');
    }
    return msToSamples(ms, fs);
}

// Sum of sinusoids: components = [{ freq, amp, phase }].
function sumOfSines(components, { n, ms, fs = DEFAULT_SAMPLE_RATE } = {}) {
    checkSampleRate(fs);
    const length = resolveLength({ n, ms, fs });

    for (const c of components) {
        assertFiniteNumber(c.freq, 'freq');
        assertFiniteNumber(c.amp ?? 1, 'amp');
        assertFiniteNumber(c.phase ?? 0, 'phase');
    }

    const out = new Float32Array(length);

    for (let i = 0; i < length; i++) {
        let value = 0;
        for (const c of components) {
            value += (c.amp ?? 1) * Math.sin(2 * Math.PI * c.freq * i / fs + (c.phase ?? 0));
        }
        out[i] = value;
    }

    return out;
}

function sine({ freq, amp = 1, phase = 0, n, ms, fs = DEFAULT_SAMPLE_RATE }) {
    return sumOfSines([{ freq, amp, phase }], { n, ms, fs });
}

function dualTone({
    low, high,
    ampLow = 0.25, ampHigh = 0.25,
    phaseLow = 0, phaseHigh = 0,
    n, ms, fs = DEFAULT_SAMPLE_RATE
}) {
    return sumOfSines(
        [
            { freq: low, amp: ampLow, phase: phaseLow },
            { freq: high, amp: ampHigh, phase: phaseHigh }
        ],
        { n, ms, fs }
    );
}

// Component amplitudes for a given overall amplitude and twist.
function twistAmplitudes(amplitude, twistDb = 0) {
    assertFiniteNumber(amplitude, 'amplitude');
    assertFiniteNumber(twistDb, 'twistDb');
    const half = amplitude / 2;
    return {
        ampLow: half * Math.pow(10, twistDb / 40),
        ampHigh: half * Math.pow(10, -twistDb / 40)
    };
}

function dtmfTone(key, {
    ms = 200,
    n,
    amplitude = 0.5,
    fs = DEFAULT_SAMPLE_RATE,
    twistDb = 0,
    deviation = 0,
    deviationLow = deviation,
    deviationHigh = deviation,
    phaseLow = 0,
    phaseHigh = 0
} = {}) {
    const { low, high } = keyFrequencies(key);
    assertFiniteNumber(deviationLow, 'deviationLow');
    assertFiniteNumber(deviationHigh, 'deviationHigh');
    const { ampLow, ampHigh } = twistAmplitudes(amplitude, twistDb);

    return dualTone({
        low: low * (1 + deviationLow),
        high: high * (1 + deviationHigh),
        ampLow,
        ampHigh,
        phaseLow,
        phaseHigh,
        n,
        ms: n === undefined ? ms : undefined,
        fs
    });
}

function silence({ n, ms, fs = DEFAULT_SAMPLE_RATE } = {}) {
    return new Float32Array(resolveLength({ n, ms, fs }));
}

function concat(...signals) {
    const total = signals.reduce((sum, s) => sum + s.length, 0);
    const out = new Float32Array(total);
    let offset = 0;
    for (const s of signals) {
        out.set(s, offset);
        offset += s.length;
    }
    return out;
}

// Surround with silence. Give `before`/`after` in samples or *Ms in ms.
function pad(signal, {
    before, after, beforeMs = 0, afterMs = 0, fs = DEFAULT_SAMPLE_RATE
} = {}) {
    const lead = before !== undefined ? resolveLength({ n: before }) : msToSamples(beforeMs, fs);
    const tail = after !== undefined ? resolveLength({ n: after }) : msToSamples(afterMs, fs);
    return concat(new Float32Array(lead), signal, new Float32Array(tail));
}

// Prepend `samples` zeros (used to vary onset relative to the frame grid).
function delay(signal, samples) {
    assertNonNegativeInteger(samples, 'samples');
    return concat(new Float32Array(samples), signal);
}

// Tones separated by pauses, like the application's generateSequence, plus
// optional leading/trailing silence and per-tone options.
function dtmfSequence(keys, {
    toneMs = 200,
    pauseMs = 100,
    amplitude = 0.5,
    fs = DEFAULT_SAMPLE_RATE,
    leadMs = 0,
    tailMs = 0,
    toneOptions = {}
} = {}) {
    const list = typeof keys === 'string' ? keys.split('') : [...keys];
    const parts = [silence({ ms: leadMs, fs })];

    list.forEach((key, index) => {
        parts.push(dtmfTone(key, { ...toneOptions, ms: toneMs, amplitude, fs }));
        if (index < list.length - 1) {
            parts.push(silence({ ms: pauseMs, fs }));
        }
    });

    parts.push(silence({ ms: tailMs, fs }));
    return concat(...parts);
}

// RMS of a signal. Returns 0 for an empty signal (the app returns NaN).
function rms(signal) {
    if (signal.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < signal.length; i++) {
        sum += signal[i] * signal[i];
    }
    return Math.sqrt(sum / signal.length);
}

function sigmaForSnr(signalRms, snrDb) {
    assertFiniteNumber(signalRms, 'signalRms');
    assertFiniteNumber(snrDb, 'snrDb');
    return signalRms / Math.pow(10, snrDb / 20);
}

function requireRng(rng) {
    if (!rng || typeof rng.gaussian !== 'function') {
        throw new TypeError('An Rng instance is required (no implicit randomness)');
    }
}

function whiteNoise({ sigma, n, ms, fs = DEFAULT_SAMPLE_RATE }, rng) {
    requireRng(rng);
    assertFiniteNumber(sigma, 'sigma');
    if (sigma < 0) throw new RangeError('sigma must be >= 0');
    const out = new Float32Array(resolveLength({ n, ms, fs }));
    for (let i = 0; i < out.length; i++) {
        out[i] = sigma * rng.gaussian();
    }
    return out;
}

// Returns a new array; the input is not modified.
function addWhiteNoise(signal, sigma, rng) {
    requireRng(rng);
    assertFiniteNumber(sigma, 'sigma');
    if (sigma < 0) throw new RangeError('sigma must be >= 0');
    const out = new Float32Array(signal.length);
    for (let i = 0; i < signal.length; i++) {
        out[i] = signal[i] + sigma * rng.gaussian();
    }
    return out;
}

// SNR is relative to `referenceRms` (default: RMS of the whole input signal,
// which is how the application's addAWGN defines it).
function addNoiseAtSnr(signal, snrDb, rng, { referenceRms } = {}) {
    const ref = referenceRms === undefined ? rms(signal) : referenceRms;
    return addWhiteNoise(signal, sigmaForSnr(ref, snrDb), rng);
}

module.exports = {
    DEFAULT_SAMPLE_RATE,
    LOW_FREQUENCIES,
    HIGH_FREQUENCIES,
    KEYPAD_ROWS,
    ALL_KEYS,
    SUPPORTED_KEYS,
    keyFrequencies,
    keyForFrequencies,
    msToSamples,
    sumOfSines,
    sine,
    dualTone,
    twistAmplitudes,
    dtmfTone,
    silence,
    concat,
    pad,
    delay,
    dtmfSequence,
    rms,
    sigmaForSnr,
    whiteNoise,
    addWhiteNoise,
    addNoiseAtSnr
};
