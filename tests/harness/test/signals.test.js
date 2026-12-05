'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const S = require('../signals');
const { Rng } = require('../rng');

// Independent single-bin DFT amplitude estimate: 2/N * |sum x[n] e^{-j w n}|.
// Exact for a sinusoid with an integer number of cycles in the window.
function toneAmplitude(x, freq, fs) {
    let re = 0, im = 0;
    for (let n = 0; n < x.length; n++) {
        const w = 2 * Math.PI * freq * n / fs;
        re += x[n] * Math.cos(w);
        im -= x[n] * Math.sin(w);
    }
    return 2 * Math.hypot(re, im) / x.length;
}

test('keypad tables: 16 keys, 12 supported, standard frequencies', () => {
    assert.deepEqual([...S.LOW_FREQUENCIES], [697, 770, 852, 941]);
    assert.deepEqual([...S.HIGH_FREQUENCIES], [1209, 1336, 1477, 1633]);
    assert.equal(S.ALL_KEYS.length, 16);
    assert.deepEqual([...S.SUPPORTED_KEYS], '123456789*0#'.split(''));
    assert.deepEqual(S.keyFrequencies('5'), { low: 770, high: 1336 });
    assert.deepEqual(S.keyFrequencies('#'), { low: 941, high: 1477 });
    assert.deepEqual(S.keyFrequencies('D'), { low: 941, high: 1633 });
    for (const key of S.ALL_KEYS) {
        const { low, high } = S.keyFrequencies(key);
        assert.equal(S.keyForFrequencies(low, high), key);
    }
    assert.equal(S.keyForFrequencies(700, 1209), null);
    assert.throws(() => S.keyFrequencies('X'), RangeError);
    assert.throws(() => S.keyFrequencies('12'), RangeError);
});

test('msToSamples uses floor(fs*ms/1000)', () => {
    assert.equal(S.msToSamples(200), 1600);
    assert.equal(S.msToSamples(0.1), 0);
    assert.equal(S.msToSamples(10.07), 80);
    assert.equal(S.msToSamples(100, 44100), 4410);
    assert.throws(() => S.msToSamples(-1), RangeError);
    assert.throws(() => S.msToSamples(NaN), RangeError);
    assert.throws(() => S.msToSamples(10, 0), RangeError);
});

test('sine: amplitude, phase and RMS', () => {
    const x = S.sine({ freq: 1000, amp: 0.8, ms: 1000 });
    assert.ok(x instanceof Float32Array);
    assert.equal(x.length, 8000);
    assert.ok(Math.abs(S.rms(x) - 0.8 / Math.SQRT2) < 1e-6);
    assert.ok(Math.abs(toneAmplitude(x, 1000, 8000) - 0.8) < 1e-6);
    const c = S.sine({ freq: 1000, phase: Math.PI / 2, n: 1 });
    assert.ok(Math.abs(c[0] - 1) < 1e-7);
});

test('dtmfTone: length, peak, component amplitudes (A/2 each)', () => {
    for (const key of S.SUPPORTED_KEYS) {
        const x = S.dtmfTone(key, { ms: 1000, amplitude: 0.5 });
        const { low, high } = S.keyFrequencies(key);
        assert.equal(x.length, 8000);
        assert.ok(Math.max(...x.map(Math.abs)) <= 0.5 + 1e-6);
        assert.ok(Math.abs(toneAmplitude(x, low, 8000) - 0.25) < 1e-5, key);
        assert.ok(Math.abs(toneAmplitude(x, high, 8000) - 0.25) < 1e-5, key);
        assert.ok(Math.abs(S.rms(x) - 0.25) < 1e-5, key);
    }
});

test('dtmfTone: twist is 20*log10(ampLow/ampHigh), symmetric about A/2', () => {
    for (const twistDb of [-12, -6, 0, 6, 20]) {
        const x = S.dtmfTone('1', { ms: 1000, amplitude: 0.5, twistDb });
        const aL = toneAmplitude(x, 697, 8000);
        const aH = toneAmplitude(x, 1209, 8000);
        assert.ok(Math.abs(20 * Math.log10(aL / aH) - twistDb) < 1e-3, `twist ${twistDb}`);
        assert.ok(Math.abs(Math.sqrt(aL * aH) - 0.25) < 1e-5);
    }
});

test('dtmfTone: deviation is a fraction applied per group', () => {
    // 1 s window: shifted frequencies 770*1.02 = 785.4 Hz is not integer, so
    // compare energy at the shifted frequency versus the nominal one.
    const x = S.dtmfTone('5', { ms: 1000, deviationLow: 0.02, deviationHigh: 0 });
    assert.ok(toneAmplitude(x, 785.4, 8000) > 0.24);
    assert.ok(toneAmplitude(x, 770, 8000) < 0.01);
    // 785.4 Hz has a non-integer number of cycles in 1 s, so its leakage
    // perturbs the 1336 Hz estimate slightly (measured ~5e-5); allow 1e-3.
    assert.ok(Math.abs(toneAmplitude(x, 1336, 8000) - 0.25) < 1e-3);
});

test('dtmfTone: agrees with the application formula A*(sinL+sinH)/2', () => {
    const x = S.dtmfTone('9', { ms: 200, amplitude: 0.7 });
    for (let n = 0; n < x.length; n++) {
        const t = n / 8000;
        const expected = 0.7 * (Math.sin(2 * Math.PI * 852 * t) + Math.sin(2 * Math.PI * 1477 * t)) / 2;
        assert.ok(Math.abs(x[n] - expected) < 1e-6);
    }
});

test('dtmfTone: explicit sample count overrides ms; invalid input rejected', () => {
    assert.equal(S.dtmfTone('1', { n: 123 }).length, 123);
    assert.throws(() => S.dtmfTone('1', { deviation: NaN }), RangeError);
    assert.throws(() => S.dtmfTone('1', { amplitude: Infinity }), RangeError);
    assert.throws(() => S.dtmfTone('1', { n: -1 }), RangeError);
});

test('silence, concat, pad and delay', () => {
    assert.equal(S.silence({ ms: 100 }).length, 800);
    assert.ok(S.silence({ n: 5 }).every(v => v === 0));
    const a = new Float32Array([1, 2]);
    const b = new Float32Array([3]);
    assert.deepEqual([...S.concat(a, b)], [1, 2, 3]);
    assert.deepEqual([...S.pad(a, { before: 2, after: 1 })], [0, 0, 1, 2, 0]);
    assert.equal(S.pad(a, { beforeMs: 10, afterMs: 5 }).length, 80 + 2 + 40);
    assert.deepEqual([...S.delay(a, 3)], [0, 0, 0, 1, 2]);
    assert.throws(() => S.delay(a, 1.5), RangeError);
    assert.throws(() => S.silence({}), RangeError);
});

test('dtmfSequence: length = k*tone + (k-1)*pause + lead + tail', () => {
    const x = S.dtmfSequence('123', { toneMs: 50, pauseMs: 40, leadMs: 10, tailMs: 20 });
    assert.equal(x.length, 3 * 400 + 2 * 320 + 80 + 160);
    // Silent regions are exactly zero.
    assert.ok(x.subarray(0, 80).every(v => v === 0));
    assert.ok(x.subarray(80 + 400, 80 + 400 + 320).every(v => v === 0));
    assert.ok(S.rms(x.subarray(80, 480)) > 0.2);
    assert.equal(S.dtmfSequence(['7'], { toneMs: 100 }).length, 800);
});

test('rms and sigmaForSnr', () => {
    assert.equal(S.rms(new Float32Array(0)), 0);
    assert.ok(Math.abs(S.rms(new Float32Array([3, -4])) - Math.sqrt(12.5)) < 1e-12);
    assert.ok(Math.abs(S.sigmaForSnr(1, 20) - 0.1) < 1e-12);
    assert.ok(Math.abs(S.sigmaForSnr(0.25, 0) - 0.25) < 1e-12);
});

test('noise functions require an explicit Rng', () => {
    assert.throws(() => S.whiteNoise({ sigma: 1, n: 10 }), TypeError);
    assert.throws(() => S.addWhiteNoise(new Float32Array(3), 1), TypeError);
    assert.throws(() => S.addWhiteNoise(new Float32Array(3), -1, new Rng(1)), RangeError);
});

test('whiteNoise / addWhiteNoise: realised sigma, determinism, no mutation', () => {
    const noise = S.whiteNoise({ sigma: 0.05, n: 100000 }, new Rng(11));
    assert.ok(Math.abs(S.rms(noise) / 0.05 - 1) < 0.01);

    const clean = S.dtmfTone('3', { ms: 100 });
    const copy = Float32Array.from(clean);
    const a = S.addWhiteNoise(clean, 0.1, new Rng(4));
    const b = S.addWhiteNoise(clean, 0.1, new Rng(4));
    const c = S.addWhiteNoise(clean, 0.1, new Rng(5));
    assert.deepEqual(clean, copy);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
});

test('addNoiseAtSnr: realised SNR within 0.1 dB', () => {
    const clean = S.dtmfTone('0', { ms: 25000 }); // 200k samples
    for (const snrDb of [-5, 0, 10, 20]) {
        const noisy = S.addNoiseAtSnr(clean, snrDb, new Rng(1000 + snrDb));
        const noise = noisy.map((v, i) => v - clean[i]);
        const measured = 20 * Math.log10(S.rms(clean) / S.rms(noise));
        assert.ok(Math.abs(measured - snrDb) < 0.1, `${snrDb} dB -> ${measured}`);
    }
});

test('addNoiseAtSnr: referenceRms overrides the signal RMS', () => {
    const zeros = new Float32Array(50000);
    const noisy = S.addNoiseAtSnr(zeros, 0, new Rng(2), { referenceRms: 0.2 });
    assert.ok(Math.abs(S.rms(noisy) / 0.2 - 1) < 0.02);
});
