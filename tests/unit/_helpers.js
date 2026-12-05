'use strict';

/*
 * Shared helpers for the P1 unit tests.
 *
 * Every test is declared through `unitCase`, which:
 *   - names it "<ID> [CHAR|SPEC] <title>"
 *       CHAR = characterisation: records what the application does today.
 *              It must pass; if it fails, behaviour has changed.
 *       SPEC = specification: states what the application should do.
 *   - prints the application function, the expected behaviour and (when
 *     known) the observed behaviour as test diagnostics;
 *   - for a SPEC test marked `knownFailure`, runs the body, requires it to
 *     FAIL, and reports the test as TODO with the actual failure message.
 *     If a known-failing SPEC starts to pass, the test FAILS so its status
 *     is updated deliberately rather than silently.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadApp } = require('../harness/load-app');

/*
 * Requirement thresholds used by SPEC tests. Each has a stated source; the
 * proposed ones are engineering choices that can be revised in one place.
 */
const REQUIREMENTS = Object.freeze({
    // ITU-T Q.24 receiver tolerances as cited in the verification plan
    // (must operate within ±1.5 %, must not operate beyond ±3.5 %).
    // To be confirmed against the course specification.
    frequencyAcceptFraction: 0.015,
    frequencyRejectFraction: 0.035,

    // Proposed: the Goertzel stage should measure an on-frequency DTMF tone
    // within 0.5 dB of its ideal power (A N / 2)^2, i.e. bin placement must
    // not bias sensitivity between keys by more than 0.5 dB.
    goertzelMaxLossDb: 0.5,

    // Proposed: resampler pass-band within 0.5 dB over the DTMF band, and
    // components above the new Nyquist frequency attenuated by >= 40 dB.
    resamplerPassbandDb: 0.5,
    resamplerAliasRejectionDb: 40,

    // Round-to-nearest quantisation bound (standard practice).
    wavMaxQuantisationErrorLsb: 0.5,

    // Proposed: white-noise frames must never validate as a digit.
    noiseFramesAccepted: 0
});

const VALID_KINDS = new Set(['CHAR', 'SPEC']);

function unitCase(meta, body) {
    const { id, kind, title, fn, expect, actual, knownFailure } = meta;

    if (!id || !title || !fn || !expect) {
        throw new Error(`unitCase ${id}: id, title, fn and expect are required`);
    }
    if (!VALID_KINDS.has(kind)) {
        throw new Error(`unitCase ${id}: kind must be CHAR or SPEC`);
    }
    if (knownFailure && kind !== 'SPEC') {
        throw new Error(`unitCase ${id}: only SPEC tests can be known failures`);
    }

    test(`${id} [${kind}] ${title}`, async t => {
        t.diagnostic(`function: ${fn}`);
        t.diagnostic(`expected: ${expect}`);
        if (actual) t.diagnostic(`actual: ${actual}`);

        if (!knownFailure) {
            await body(t);
            return;
        }

        let failure = null;
        try {
            await body(t);
        } catch (error) {
            failure = error;
        }

        if (!failure) {
            assert.fail(
                `${id} is marked as a known failure but now PASSES. ` +
                'Remove knownFailure after confirming the behaviour change.'
            );
        }

        const message = String(failure.message).split('\n')[0];
        t.diagnostic(`currently fails: ${message}`);
        t.todo(`KNOWN FAILURE: ${knownFailure}`);
    });
}

let sharedApp = null;

// One sandboxed application per test file (node --test runs each file in
// its own process). Strict random mode: unseeded Math.random throws.
function getApp() {
    if (!sharedApp) sharedApp = loadApp();
    return sharedApp;
}

// Independent direct DFT at an arbitrary frequency (float64).
// amplitude = 2|X|/N; phase = arg X with X = sum x[n] e^{-j 2 pi f n / fs}.
function dftAt(x, frequency, fs) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < x.length; n++) {
        const w = 2 * Math.PI * frequency * n / fs;
        re += x[n] * Math.cos(w);
        im -= x[n] * Math.sin(w);
    }
    return {
        re,
        im,
        amplitude: 2 * Math.hypot(re, im) / x.length,
        phase: Math.atan2(im, re)
    };
}

// Independent |X[k]|^2 for integer bin k of an N-point DFT.
function dftBinPower(x, k) {
    const N = x.length;
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
        const w = 2 * Math.PI * k * n / N;
        re += x[n] * Math.cos(w);
        im -= x[n] * Math.sin(w);
    }
    return re * re + im * im;
}

function energy(x) {
    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
    return sum;
}

function maxAbsDifference(a, b) {
    assert.equal(a.length, b.length, 'length mismatch');
    let max = 0;
    for (let i = 0; i < a.length; i++) {
        max = Math.max(max, Math.abs(a[i] - b[i]));
    }
    return max;
}

function assertClose(actual, expected, tolerance, label = '') {
    assert.ok(
        Math.abs(actual - expected) <= tolerance,
        `${label} expected ${expected} ± ${tolerance}, got ${actual}`
    );
}

function assertRelClose(actual, expected, relTolerance, label = '') {
    const scale = Math.max(Math.abs(expected), Number.MIN_VALUE);
    assert.ok(
        Math.abs(actual - expected) / scale <= relTolerance,
        `${label} expected ${expected} (rel ± ${relTolerance}), got ${actual}`
    );
}

// Errors thrown by the application are created in the sandbox realm, so
// `instanceof RangeError` (host class) is false. Check the name instead.
function assertThrowsNamed(fn, name, messagePattern) {
    let error = null;
    try {
        fn();
    } catch (caught) {
        error = caught;
    }
    assert.ok(error, `expected ${name} to be thrown, but nothing was thrown`);
    assert.equal(error.name, name, `expected ${name}, got ${error.name}: ${error.message}`);
    if (messagePattern) assert.match(String(error.message), messagePattern);
}

// Bytes of a Blob produced inside the sandbox.
async function blobBytes(blob) {
    return Buffer.from(await blob.arrayBuffer());
}

/*
 * Linear interpolation of a sinusoid with angular step w (rad/sample) at
 * fractional position mu gives (1-mu) e^{j0} + mu e^{jw} relative to the
 * sample before it, versus the ideal e^{j mu w}. The coherent gain seen by
 * a DFT is the average of h(mu) = ((1-mu) + mu e^{jw}) e^{-j mu w} over the
 * positions used, so it is bounded below by min over mu of Re h(mu).
 */
function linearInterpolationGainLowerBound(w, steps = 10000) {
    let min = Infinity;
    for (let i = 0; i <= steps; i++) {
        const mu = i / steps;
        const re = ((1 - mu) + mu * Math.cos(w)) * Math.cos(mu * w) +
            mu * Math.sin(w) * Math.sin(mu * w);
        min = Math.min(min, re);
    }
    return min;
}

module.exports = {
    REQUIREMENTS,
    unitCase,
    getApp,
    dftAt,
    dftBinPower,
    energy,
    maxAbsDifference,
    assertClose,
    assertRelClose,
    assertThrowsNamed,
    blobBytes,
    linearInterpolationGainLowerBound
};
