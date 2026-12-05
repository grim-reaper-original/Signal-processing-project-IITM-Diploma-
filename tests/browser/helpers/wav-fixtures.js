'use strict';

/*
 * Deterministic WAV fixtures for the browser tests.
 *
 * Signals come from the independent P0 generator (tests/harness/signals.js)
 * and are written by the independent P0 encoder (tests/harness/wav.js), so
 * the expected sequence is known by construction and never comes from the
 * decoder under test. No randomness is used.
 */

const fs = require('node:fs');
const path = require('node:path');
const S = require('../../harness/signals');
const W = require('../../harness/wav');

const ALL_KEYS = '123456789*0#';

// Mono or stereo 16-bit PCM WAV of a DTMF sequence with silent lead/tail.
function dtmfWav(sequence, {
    sampleRate = 8000, toneMs = 120, pauseMs = 100, amplitude = 0.5, leadMs = 100, tailMs = 100, channels = 1
} = {}) {
    const mono = S.dtmfSequence(sequence, { toneMs, pauseMs, amplitude, fs: sampleRate, leadMs, tailMs });
    const data = channels === 1 ? [mono] : [mono, mono.map(v => 0.5 * v)];
    return Buffer.from(W.encodeWav(data, { sampleRate }));
}

function silenceWav({ sampleRate = 8000, ms = 500 } = {}) {
    return Buffer.from(W.encodeWav([S.silence({ ms, fs: sampleRate })], { sampleRate }));
}

// A file whose RIFF header claims 1000 data bytes that are not there.
function truncatedWav() {
    return dtmfWav('5').subarray(0, 60);
}

// Playwright setInputFiles payload.
function filePayload(name, buffer, mimeType = 'audio/wav') {
    return { name, mimeType, buffer };
}

// Fake microphone input: key "5" (200 ms tone, 100 ms silence). Chromium loops
// the file, so any recording of the fake device contains only "5" tones.
function fakeMicrophoneWav() {
    return dtmfWav('5', { sampleRate: 48000, toneMs: 200, pauseMs: 0, leadMs: 0, tailMs: 100 });
}

function writeFakeMicrophoneFile(file) {
    const bytes = fakeMicrophoneWav();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) fs.writeFileSync(file, bytes);
    return file;
}

module.exports = { ALL_KEYS, dtmfWav, silenceWav, truncatedWav, filePayload, fakeMicrophoneWav, writeFakeMicrophoneFile };
