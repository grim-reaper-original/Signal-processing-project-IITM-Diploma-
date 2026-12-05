'use strict';

/*
 * Unit tests: createWavBlob(samples, sampleRate = 8000) in js/encoder.js.
 *
 * Implementation: 44-byte canonical header (PCM, mono, 16-bit), then each
 * sample is clipped to [-1, 1] and written with DataView.setInt16 as
 * (s < 0 ? s * 32768 : s * 32767). setInt16 applies ECMAScript ToInt16,
 * which TRUNCATES toward zero. The harness parser (tests/harness/wav.js) and
 * quantize16('truncate-asymmetric') are independent implementations of the
 * format and of that rule.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const W = require('../harness/wav');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { createWavBlob, generateSequence } = app.api;

async function wav(samples, sampleRate) {
    const blob = sampleRate === undefined ? createWavBlob(samples) : createWavBlob(samples, sampleRate);
    return { blob, bytes: await H.blobBytes(blob) };
}

function int16At(bytes, index) {
    return bytes.readInt16LE(44 + 2 * index);
}

// Dense grid over [-1, 1] plus seeded random values, all representable in float32.
function testValues() {
    const values = [];
    for (let i = 0; i <= 20000; i++) values.push(Math.fround(-1 + 2 * i / 20000));
    const rng = new Rng(deriveSeed('W-values'));
    for (let i = 0; i < 5000; i++) values.push(Math.fround(rng.uniform(-1, 1)));
    return Float32Array.from(values);
}

H.unitCase({
    id: 'W-01', kind: 'SPEC',
    title: 'canonical PCM header fields',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'RIFF, size 36+2N, WAVE, "fmt " 16, format 1, 1 channel, 8000 Hz, 16000 B/s, align 2, 16 bits, "data" 2N; MIME audio/wav'
}, async () => {
    const samples = generateSequence('123', 100, 50, 0.5);
    const { blob, bytes } = await wav(samples);
    const n = samples.length;
    assert.equal(blob.type, 'audio/wav');
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.readUInt32LE(4), 36 + 2 * n);
    assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(bytes.readUInt32LE(16), 16);
    assert.equal(bytes.readUInt16LE(20), 1);
    assert.equal(bytes.readUInt16LE(22), 1);
    assert.equal(bytes.readUInt32LE(24), 8000);
    assert.equal(bytes.readUInt32LE(28), 16000);
    assert.equal(bytes.readUInt16LE(32), 2);
    assert.equal(bytes.readUInt16LE(34), 16);
    assert.equal(bytes.toString('ascii', 36, 40), 'data');
    assert.equal(bytes.readUInt32LE(40), 2 * n);

    const parsed = W.parseWav(bytes);
    assert.equal(parsed.riffSizeMatchesFile, true);
    assert.deepEqual(parsed.chunks.map(c => c.id), ['fmt ', 'data']);
});

H.unitCase({
    id: 'W-02', kind: 'SPEC',
    title: 'sample count: file is 44 + 2N bytes and holds exactly N frames',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'N = 0, 1, 2, 1600, 12345 -> length 44 + 2N, parsed frames N'
}, async () => {
    for (const n of [0, 1, 2, 1600, 12345]) {
        const { bytes } = await wav(new Float32Array(n).fill(0.25));
        assert.equal(bytes.length, 44 + 2 * n, `N=${n}`);
        assert.equal(W.parseWav(bytes).frames, n, `N=${n}`);
    }
});

H.unitCase({
    id: 'W-03', kind: 'SPEC',
    title: 'sampleRate argument sets the rate and byte rate',
    fn: 'createWavBlob (js/encoder.js)',
    expect: '44100 Hz -> rate 44100, byte rate 88200'
}, async () => {
    const parsed = W.parseWav((await wav(new Float32Array(10), 44100)).bytes);
    assert.equal(parsed.sampleRate, 44100);
    assert.equal(parsed.byteRate, 88200);
});

H.unitCase({
    id: 'W-04', kind: 'CHAR',
    title: 'clipping: values beyond full scale saturate to 32767 / -32768',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'clip to [-1, 1] first; +1 -> trunc(32767) = 32767, -1 -> trunc(-32768) = -32768',
    actual: '2, Infinity, 1.0000001 -> 32767; -2, -Infinity -> -32768 (asymmetric full scale)'
}, async () => {
    const input = Float32Array.from([2, -2, 1, -1, Infinity, -Infinity, 1.0000001]);
    const { bytes } = await wav(input);
    assert.deepEqual(
        input.map((_, i) => int16At(bytes, i)),
        Float32Array.from([32767, -32768, 32767, -32768, 32767, -32768, 32767]));
});

H.unitCase({
    id: 'W-05', kind: 'CHAR',
    title: 'quantisation is trunc(x * 32767) for x >= 0 and trunc(x * 32768) for x < 0',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'identical to the independent rule quantize16(x, "truncate-asymmetric") for 25001 values; ' +
        'whole file byte-identical to the harness writer in that mode',
    actual: 'identical'
}, async () => {
    const values = testValues();
    const { bytes } = await wav(values);
    for (let i = 0; i < values.length; i++) {
        const expected = W.quantize16(values[i], 'truncate-asymmetric');
        if (int16At(bytes, i) !== expected) {
            assert.fail(`x=${values[i]}: app ${int16At(bytes, i)} vs rule ${expected}`);
        }
    }
    assert.ok(bytes.equals(W.encodeWav(values, { quantization: 'truncate-asymmetric' })));
});

H.unitCase({
    id: 'W-06', kind: 'CHAR',
    title: 'truncation error is below 1 LSB and biased toward zero by about 0.5 LSB in magnitude',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'with s = 32767 or 32768, e = x s - q is in [0, 1) for x >= 0 and (-1, 0] for x < 0; ' +
        'for values spread uniformly within each LSB, mean(|x s| - |q|) is about 0.5',
    actual: 'max |e| = 0.9997 LSB on the test grid; mean magnitude loss 0.50 LSB'
}, async () => {
    const values = testValues();
    const { bytes } = await wav(values);
    let maxError = 0;
    let magnitudeLoss = 0;
    for (let i = 0; i < values.length; i++) {
        const scale = values[i] < 0 ? 32768 : 32767;
        const exact = values[i] * scale;
        const q = int16At(bytes, i);
        maxError = Math.max(maxError, Math.abs(exact - q));
        magnitudeLoss += Math.abs(exact) - Math.abs(q);
        assert.ok(Math.abs(q) <= Math.abs(exact) + 1e-9, 'truncation never increases magnitude');
    }
    assert.ok(maxError < 1, `max error ${maxError}`);
    H.assertClose(magnitudeLoss / values.length, 0.5, 0.02, 'mean magnitude loss (LSB)');
});

H.unitCase({
    id: 'W-07', kind: 'SPEC',
    title: `quantisation error is at most ${H.REQUIREMENTS.wavMaxQuantisationErrorLsb} LSB (round to nearest)`,
    fn: 'createWavBlob (js/encoder.js)',
    expect: '|x s - q| <= 0.5 for every in-range sample, using the encoder\'s own scale s',
    actual: 'errors up to 0.9997 LSB because setInt16 truncates',
    knownFailure: 'samples are truncated, not rounded'
}, async () => {
    const values = testValues();
    const { bytes } = await wav(values);
    let maxError = 0;
    for (let i = 0; i < values.length; i++) {
        const scale = values[i] < 0 ? 32768 : 32767;
        maxError = Math.max(maxError, Math.abs(values[i] * scale - int16At(bytes, i)));
    }
    assert.ok(maxError <= H.REQUIREMENTS.wavMaxQuantisationErrorLsb + 1e-9,
        `max quantisation error ${maxError.toFixed(4)} LSB`);
});

H.unitCase({
    id: 'W-08', kind: 'CHAR',
    title: 'NaN samples are written as 0 without any error',
    fn: 'createWavBlob (js/encoder.js)',
    expect: 'Math.max(-1, Math.min(1, NaN)) = NaN; ToInt16(NaN) = 0',
    actual: 'NaN -> 0 silently'
}, async () => {
    const { bytes } = await wav(Float32Array.from([NaN, 0.5]));
    assert.equal(int16At(bytes, 0), 0);
    assert.equal(int16At(bytes, 1), 16383); // trunc(0.5 * 32767) = trunc(16383.5)
});
