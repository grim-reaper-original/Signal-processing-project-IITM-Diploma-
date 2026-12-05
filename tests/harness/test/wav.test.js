'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const W = require('../wav');

// Hand-written 46-byte mono 16-bit file: header + samples 0x7FFF and 0x8000.
const GOLDEN_PCM16 = Uint8Array.from([
    0x52, 0x49, 0x46, 0x46, 0x28, 0x00, 0x00, 0x00, // "RIFF", size 40
    0x57, 0x41, 0x56, 0x45,                         // "WAVE"
    0x66, 0x6d, 0x74, 0x20, 0x10, 0x00, 0x00, 0x00, // "fmt ", 16
    0x01, 0x00, 0x01, 0x00,                         // PCM, 1 channel
    0x40, 0x1f, 0x00, 0x00,                         // 8000 Hz
    0x80, 0x3e, 0x00, 0x00,                         // 16000 B/s
    0x02, 0x00, 0x10, 0x00,                         // align 2, 16 bits
    0x64, 0x61, 0x74, 0x61, 0x04, 0x00, 0x00, 0x00, // "data", 4
    0xff, 0x7f, 0x00, 0x80                          // 32767, -32768
]);

// Generic builder for edge-case files (written byte by byte in the test).
function buildWav({ format = 1, channels = 1, rate = 8000, bits = 16, data, extraChunks = [], fmtSize = 16 }) {
    const bytesPerSample = bits / 8;
    const blockAlign = channels * bytesPerSample;
    const parts = [];
    const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
    const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
    const chunk = (id, body) => Buffer.concat([
        Buffer.from(id, 'ascii'), u32(body.length), body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
    ]);
    const fmtBody = Buffer.concat([
        u16(format), u16(channels), u32(rate), u32(rate * blockAlign), u16(blockAlign), u16(bits),
        Buffer.alloc(fmtSize - 16)
    ]);
    parts.push(chunk('fmt ', fmtBody));
    for (const [id, body] of extraChunks) parts.push(chunk(id, body));
    parts.push(chunk('data', Buffer.from(data)));
    const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), ...parts]);
    return Buffer.concat([Buffer.from('RIFF', 'ascii'), u32(body.length), body]);
}

test('parseWav: hand-written golden file', () => {
    const w = W.parseWav(GOLDEN_PCM16);
    assert.equal(w.format, 'pcm');
    assert.equal(w.channels, 1);
    assert.equal(w.sampleRate, 8000);
    assert.equal(w.byteRate, 16000);
    assert.equal(w.blockAlign, 2);
    assert.equal(w.bitsPerSample, 16);
    assert.equal(w.frames, 2);
    assert.equal(w.riffSize, 40);
    assert.equal(w.riffSizeMatchesFile, true);
    assert.deepEqual([...w.integers[0]], [32767, -32768]);
    assert.deepEqual([...w.channelData[0]], [Math.fround(32767 / 32768), -1]);
    assert.deepEqual(w.chunks.map(c => c.id), ['fmt ', 'data']);
});

test('parseWav: accepts Buffer, Uint8Array, ArrayBuffer and offset views', () => {
    const asArrayBuffer = GOLDEN_PCM16.buffer.slice(0);
    assert.equal(W.parseWav(asArrayBuffer).frames, 2);
    assert.equal(W.parseWav(Buffer.from(GOLDEN_PCM16)).frames, 2);
    const shifted = new Uint8Array(GOLDEN_PCM16.length + 3);
    shifted.set(GOLDEN_PCM16, 3);
    assert.equal(W.parseWav(shifted.subarray(3)).frames, 2);
    assert.throws(() => W.parseWav('RIFF'), TypeError);
});

test('parseWav: skips unknown odd-sized chunk and its pad byte', () => {
    const file = buildWav({
        data: [0x00, 0x40, 0x00, 0xc0],
        extraChunks: [['LIST', Buffer.from([1, 2, 3])]]
    });
    const w = W.parseWav(file);
    assert.deepEqual(w.chunks.map(c => c.id), ['fmt ', 'LIST', 'data']);
    assert.deepEqual([...w.channelData[0]], [0.5, -0.5]);
});

test('parseWav: stereo de-interleaving and mixToMono', () => {
    // frames: (L=16384, R=-16384), (L=32767, R=32767)
    const w = W.parseWav(buildWav({ channels: 2, data: [0x00, 0x40, 0x00, 0xc0, 0xff, 0x7f, 0xff, 0x7f] }));
    assert.equal(w.frames, 2);
    assert.deepEqual([...w.integers[0]], [16384, 32767]);
    assert.deepEqual([...w.integers[1]], [-16384, 32767]);
    const mono = W.mixToMono(w.channelData);
    assert.equal(mono[0], 0);
    assert.equal(mono[1], Math.fround(32767 / 32768));
    assert.throws(() => W.mixToMono([new Float32Array(2), new Float32Array(3)]), RangeError);
});

test('parseWav: 8-bit unsigned, 24-bit signed, 32-bit float, extensible', () => {
    const u8 = W.parseWav(buildWav({ bits: 8, data: [0, 128, 255, 0] }));
    assert.deepEqual([...u8.channelData[0]], [-1, 0, 127 / 128, -1]);

    const s24 = W.parseWav(buildWav({ bits: 24, data: [0x00, 0x00, 0x80, 0xff, 0xff, 0x7f] }));
    assert.deepEqual([...s24.integers[0]], [-8388608, 8388607]);
    assert.equal(s24.channelData[0][0], -1);

    const f = Buffer.alloc(8);
    f.writeFloatLE(0.25, 0);
    f.writeFloatLE(-1.5, 4);
    const f32 = W.parseWav(buildWav({ format: 3, bits: 32, data: f }));
    assert.equal(f32.format, 'float');
    assert.equal(f32.integers, null);
    assert.deepEqual([...f32.channelData[0]], [0.25, -1.5]);

    // WAVE_FORMAT_EXTENSIBLE with PCM sub-format.
    const ext = buildWav({ format: 0xFFFE, data: [0x00, 0x40], fmtSize: 40 });
    const fmtBody = 12 + 8;
    ext.writeUInt16LE(22, fmtBody + 16);       // cbSize
    ext.writeUInt16LE(1, fmtBody + 24);        // sub-format GUID starts with 0x0001 (PCM)
    assert.deepEqual([...W.parseWav(ext).channelData[0]], [0.5]);
});

test('parseWav: malformed input is rejected with WavFormatError', () => {
    assert.throws(() => W.parseWav(new Uint8Array(4)), W.WavFormatError);
    const notRiff = Buffer.from(GOLDEN_PCM16); notRiff.write('RIFX', 0, 'ascii');
    assert.throws(() => W.parseWav(notRiff), /RIFF/);
    const notWave = Buffer.from(GOLDEN_PCM16); notWave.write('AVI ', 8, 'ascii');
    assert.throws(() => W.parseWav(notWave), /WAVE/);
    assert.throws(() => W.parseWav(GOLDEN_PCM16.subarray(0, 45)), /declares 4 bytes/);
    assert.throws(() => W.parseWav(buildWav({ format: 2, data: [0, 0] })), /Unsupported/);
    assert.throws(() => W.parseWav(buildWav({ bits: 16, data: [0, 0, 0] })), /whole number of frames/);
    const badAlign = Buffer.from(GOLDEN_PCM16); badAlign.writeUInt16LE(4, 32);
    assert.throws(() => W.parseWav(badAlign), /blockAlign/);
    const noData = Buffer.from(GOLDEN_PCM16.subarray(0, 36));
    noData.writeUInt32LE(28, 4);
    assert.throws(() => W.parseWav(noData), /Missing data/);
    const dataOnly = Buffer.concat([Buffer.from(GOLDEN_PCM16.subarray(0, 12)), Buffer.from(GOLDEN_PCM16.subarray(36))]);
    assert.throws(() => W.parseWav(dataOnly), /Missing fmt/);
});

test('encodeWav: header fields and byte-exact golden output', () => {
    const encoded = W.encodeWav(new Float32Array([1, -1]), { quantization: 'truncate-asymmetric' });
    assert.deepEqual([...encoded], [...GOLDEN_PCM16]);

    const stereo = W.encodeWav([new Float32Array(3), new Float32Array(3)], { sampleRate: 44100 });
    const w = W.parseWav(stereo);
    assert.equal(w.channels, 2);
    assert.equal(w.sampleRate, 44100);
    assert.equal(w.byteRate, 44100 * 4);
    assert.equal(w.frames, 3);
    assert.equal(stereo.length, 44 + 12);
    assert.throws(() => W.encodeWav(new Float32Array(1), { bitsPerSample: 24 }), RangeError);
    assert.throws(() => W.encodeWav([new Float32Array(1), new Float32Array(2)]), RangeError);
});

test('quantize16: rounding modes and clipping', () => {
    assert.equal(W.quantize16(1.5, 'round'), 32767);
    assert.equal(W.quantize16(-1.5, 'round'), -32767);
    assert.equal(W.quantize16(-1.5, 'truncate-asymmetric'), -32768);
    assert.equal(W.quantize16(0.99999, 'truncate-asymmetric'), 32766);
    assert.equal(W.quantize16(-0.00001, 'truncate-asymmetric'), 0);
    assert.throws(() => W.quantize16(0, 'dither'), RangeError);
});

test('encodeWav -> parseWav round trip error bounds', () => {
    const x = new Float32Array(4001);
    for (let i = 0; i < x.length; i++) x[i] = -1 + 2 * i / (x.length - 1);

    const rounded = W.parseWav(W.encodeWav(x, { quantization: 'round' })).channelData[0];
    const truncated = W.parseWav(W.encodeWav(x, { quantization: 'truncate-asymmetric' })).channelData[0];
    let maxRound = 0, maxTrunc = 0;
    for (let i = 0; i < x.length; i++) {
        maxRound = Math.max(maxRound, Math.abs(rounded[i] - x[i]));
        maxTrunc = Math.max(maxTrunc, Math.abs(truncated[i] - x[i]));
    }
    const lsb = 1 / 32768;
    // Parser divides by 32768 while 'round' scales by 32767: error <= 0.5 LSB + 1/32768 scale skew.
    assert.ok(maxRound <= 1.5 * lsb, `round ${maxRound / lsb} LSB`);
    assert.ok(maxTrunc <= 2 * lsb, `truncate ${maxTrunc / lsb} LSB`);

    const floats = W.parseWav(W.encodeWav(x, { bitsPerSample: 32 })).channelData[0];
    assert.deepEqual(floats, x);
});
