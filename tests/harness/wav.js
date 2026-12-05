'use strict';

/*
 * WAV (RIFF/WAVE) parsing and writing, independent of the application's
 * createWavBlob, so the app's output can be checked rather than trusted.
 *
 * parseWav supports PCM 8/16/24/32-bit integer and IEEE float 32/64-bit,
 * WAVE_FORMAT_EXTENSIBLE wrapping those, any channel count, unknown chunks
 * (skipped, including the RIFF pad byte after odd-sized chunks).
 *
 * Integer -> float normalisation: value / 2^(bits-1) (8-bit: (v-128)/128).
 *
 * encodeWav writes 16-bit PCM or 32-bit float. For 16-bit it offers:
 *   'round'               clip to [-1,1], round(x * 32767) (symmetric)
 *   'truncate-asymmetric' clip, trunc(x < 0 ? x*32768 : x*32767), which is
 *                         what js/encoder.js effectively does through
 *                         DataView.setInt16 (ToInt16 truncates toward zero).
 */

class WavFormatError extends Error {
    constructor(message) {
        super(message);
        this.name = 'WavFormatError';
    }
}

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xFFFE;

function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    // ArrayBuffer from another realm (e.g. the vm sandbox).
    if (Object.prototype.toString.call(input) === '[object ArrayBuffer]') {
        return new Uint8Array(input);
    }
    throw new TypeError('Expected a Buffer, Uint8Array, ArrayBuffer or typed array');
}

function ascii(bytes, offset, length) {
    return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function parseWav(input) {
    const bytes = toBytes(input);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (bytes.length < 12) throw new WavFormatError('File too short for a RIFF header');
    if (ascii(bytes, 0, 4) !== 'RIFF') throw new WavFormatError('Missing RIFF signature');
    if (ascii(bytes, 8, 4) !== 'WAVE') throw new WavFormatError('Missing WAVE signature');

    const riffSize = view.getUint32(4, true);
    const chunks = [];
    let fmt = null;
    let data = null;
    let offset = 12;

    while (offset + 8 <= bytes.length) {
        const id = ascii(bytes, offset, 4);
        const size = view.getUint32(offset + 4, true);
        const bodyStart = offset + 8;
        const bodyEnd = bodyStart + size;

        if (bodyEnd > bytes.length) {
            throw new WavFormatError(
                `Chunk '${id}' at ${offset} declares ${size} bytes but only ` +
                `${bytes.length - bodyStart} remain`
            );
        }

        chunks.push({ id, offset, size });

        if (id === 'fmt ') {
            if (size < 16) throw new WavFormatError('fmt chunk shorter than 16 bytes');
            let audioFormat = view.getUint16(bodyStart, true);
            const bitsPerSample = view.getUint16(bodyStart + 14, true);

            if (audioFormat === FORMAT_EXTENSIBLE) {
                if (size < 40) throw new WavFormatError('Extensible fmt chunk too short');
                audioFormat = view.getUint16(bodyStart + 24, true);
            }

            fmt = {
                audioFormat,
                channels: view.getUint16(bodyStart + 2, true),
                sampleRate: view.getUint32(bodyStart + 4, true),
                byteRate: view.getUint32(bodyStart + 8, true),
                blockAlign: view.getUint16(bodyStart + 12, true),
                bitsPerSample
            };
        } else if (id === 'data') {
            data = { start: bodyStart, size };
        }

        offset = bodyEnd + (size % 2); // RIFF chunks are word aligned
    }

    if (!fmt) throw new WavFormatError('Missing fmt chunk');
    if (!data) throw new WavFormatError('Missing data chunk');

    const { audioFormat, channels, sampleRate, byteRate, blockAlign, bitsPerSample } = fmt;

    if (channels < 1) throw new WavFormatError('Channel count must be >= 1');
    if (sampleRate < 1) throw new WavFormatError('Sample rate must be >= 1');

    const supported =
        (audioFormat === FORMAT_PCM && [8, 16, 24, 32].includes(bitsPerSample)) ||
        (audioFormat === FORMAT_FLOAT && [32, 64].includes(bitsPerSample));

    if (!supported) {
        throw new WavFormatError(
            `Unsupported encoding: format ${audioFormat}, ${bitsPerSample} bits`
        );
    }

    const bytesPerSample = bitsPerSample / 8;

    if (blockAlign !== channels * bytesPerSample) {
        throw new WavFormatError(
            `blockAlign ${blockAlign} != channels*bytesPerSample ${channels * bytesPerSample}`
        );
    }
    if (byteRate !== sampleRate * blockAlign) {
        throw new WavFormatError(`byteRate ${byteRate} != sampleRate*blockAlign`);
    }
    if (data.size % blockAlign !== 0) {
        throw new WavFormatError(`data size ${data.size} is not a whole number of frames`);
    }

    const frames = data.size / blockAlign;
    const channelData = Array.from({ length: channels }, () => new Float32Array(frames));
    const integers = audioFormat === FORMAT_PCM
        ? Array.from({ length: channels }, () => new Int32Array(frames))
        : null;

    for (let f = 0; f < frames; f++) {
        for (let c = 0; c < channels; c++) {
            const p = data.start + f * blockAlign + c * bytesPerSample;
            let value;

            if (audioFormat === FORMAT_FLOAT) {
                value = bitsPerSample === 32 ? view.getFloat32(p, true) : view.getFloat64(p, true);
            } else {
                let int;
                switch (bitsPerSample) {
                    case 8:
                        int = view.getUint8(p) - 128;
                        break;
                    case 16:
                        int = view.getInt16(p, true);
                        break;
                    case 24: {
                        const u = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
                        int = u & 0x800000 ? u - 0x1000000 : u;
                        break;
                    }
                    default:
                        int = view.getInt32(p, true);
                }
                integers[c][f] = int;
                value = int / Math.pow(2, bitsPerSample - 1);
            }

            channelData[c][f] = value;
        }
    }

    return {
        format: audioFormat === FORMAT_FLOAT ? 'float' : 'pcm',
        audioFormat,
        channels,
        sampleRate,
        byteRate,
        blockAlign,
        bitsPerSample,
        frames,
        durationSec: frames / sampleRate,
        riffSize,
        riffSizeMatchesFile: riffSize === bytes.length - 8,
        chunks,
        channelData,
        integers
    };
}

// Average of all channels.
function mixToMono(channelData) {
    if (!channelData.length) throw new RangeError('no channels');
    const frames = channelData[0].length;
    const out = new Float32Array(frames);
    for (const channel of channelData) {
        if (channel.length !== frames) throw new RangeError('channel lengths differ');
        for (let i = 0; i < frames; i++) out[i] += channel[i] / channelData.length;
    }
    return out;
}

// Returns an integer sample code; `+ 0` normalises -0 to 0.
function quantize16(x, mode) {
    const clipped = Math.max(-1, Math.min(1, x));
    if (mode === 'round') return Math.round(clipped * 32767) + 0;
    if (mode === 'truncate-asymmetric') {
        return Math.trunc(clipped < 0 ? clipped * 32768 : clipped * 32767) + 0;
    }
    throw new RangeError(`unknown quantization mode ${mode}`);
}

// channels: a Float32Array (mono) or an array of equal-length arrays.
function encodeWav(channels, {
    sampleRate = 8000,
    bitsPerSample = 16,
    quantization = 'round'
} = {}) {
    const list = ArrayBuffer.isView(channels) ? [channels] : channels;
    if (!list.length) throw new RangeError('no channels');
    const frames = list[0].length;
    if (list.some(c => c.length !== frames)) throw new RangeError('channel lengths differ');
    if (![16, 32].includes(bitsPerSample)) {
        throw new RangeError('encodeWav supports 16-bit PCM or 32-bit float');
    }

    const isFloat = bitsPerSample === 32;
    const bytesPerSample = bitsPerSample / 8;
    const blockAlign = list.length * bytesPerSample;
    const dataSize = frames * blockAlign;
    const buffer = Buffer.alloc(44 + dataSize);

    buffer.write('RIFF', 0, 'ascii');
    buffer.writeUInt32LE(36 + dataSize, 4);
    buffer.write('WAVE', 8, 'ascii');
    buffer.write('fmt ', 12, 'ascii');
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(isFloat ? FORMAT_FLOAT : FORMAT_PCM, 20);
    buffer.writeUInt16LE(list.length, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * blockAlign, 28);
    buffer.writeUInt16LE(blockAlign, 32);
    buffer.writeUInt16LE(bitsPerSample, 34);
    buffer.write('data', 36, 'ascii');
    buffer.writeUInt32LE(dataSize, 40);

    for (let f = 0; f < frames; f++) {
        for (let c = 0; c < list.length; c++) {
            const p = 44 + f * blockAlign + c * bytesPerSample;
            if (isFloat) {
                buffer.writeFloatLE(list[c][f], p);
            } else {
                buffer.writeInt16LE(quantize16(list[c][f], quantization), p);
            }
        }
    }

    return buffer;
}

module.exports = {
    WavFormatError,
    FORMAT_PCM,
    FORMAT_FLOAT,
    FORMAT_EXTENSIBLE,
    parseWav,
    mixToMono,
    quantize16,
    encodeWav
};
