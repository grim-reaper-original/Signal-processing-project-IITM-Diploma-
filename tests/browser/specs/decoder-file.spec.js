'use strict';

// C. Decoder, audio-file input. Files are built by the independent P0
// generator and WAV writer; expected sequences are known by construction.
// Decoding uses the browser's real AudioContext.decodeAudioData.

const { test, expect, openTab, decodeUpload } = require('../helpers/test');
const F = require('../helpers/wav-fixtures');

const UNDECODABLE = /Unable to decode audio data|EncodingError/;

test.describe('decoder: audio file', () => {
    test.beforeEach(async ({ app }) => {
        await openTab(app, 'Decoder', 'decoder');
    });

    test('DEC-01 a valid 8 kHz WAV decodes and the output is displayed', async ({ app }) => {
        await expect(app.locator('#decodedOutput')).toHaveText('---');
        await expect(app.locator('#decoderStatus')).toHaveText('Waiting for input.');
        const r = await decodeUpload(app, F.filePayload('five.wav', F.dtmfWav('5')));
        expect(r).toEqual({ status: 'Decoded 1 digit(s) from audio.', output: '5' });
    });

    test('DEC-02 each of the 12 keys decodes from its own file', async ({ app }) => {
        const got = {};
        for (const key of F.ALL_KEYS) {
            got[key] = (await decodeUpload(app, F.filePayload(`key-${key}.wav`, F.dtmfWav(key)))).output;
        }
        expect(got).toEqual(Object.fromEntries([...F.ALL_KEYS].map(k => [k, k])));
    });

    test('DEC-03 a 12-digit sequence decodes exactly', async ({ app }) => {
        const r = await decodeUpload(app, F.filePayload('all.wav', F.dtmfWav('0123456789*#')));
        expect(r).toEqual({ status: 'Decoded 12 digit(s) from audio.', output: '0123456789*#' });
    });

    test('DEC-04 repeated digits separated by 100 ms pauses are all detected', async ({ app }) => {
        const r = await decodeUpload(app, F.filePayload('repeats.wav', F.dtmfWav('11555#', { pauseMs: 100 })));
        expect(r.output).toBe('11555#');
    });

    test('DEC-05 a stereo 44.1 kHz WAV is mixed to mono and decoded', async ({ app }) => {
        const r = await decodeUpload(app, F.filePayload('stereo.wav', F.dtmfWav('2580', { sampleRate: 44100, channels: 2 })));
        expect(r.output).toBe('2580');
    });

    test('DEC-06 WAV files at 8, 11.025, 16, 22.05, 44.1 and 48 kHz decode exactly', async ({ app }) => {
        const got = {};
        for (const rate of [8000, 11025, 16000, 22050, 44100, 48000]) {
            got[rate] = (await decodeUpload(app, F.filePayload(`rate-${rate}.wav`, F.dtmfWav('147*', { sampleRate: rate })))).output;
        }
        expect(got).toEqual({ 8000: '147*', 11025: '147*', 16000: '147*', 22050: '147*', 44100: '147*', 48000: '147*' });
    });

    test('DEC-07 silence decodes to "no digits" without error', async ({ app }) => {
        const r = await decodeUpload(app, F.filePayload('silence.wav', F.silenceWav()));
        expect(r).toEqual({ status: 'Decoded 0 digit(s) from audio.', output: '(No DTMF digits detected)' });
    });

    test('DEC-08 pressing Decode without a file asks for a file', async ({ app }) => {
        await app.getByRole('button', { name: 'Decode Audio' }).click();
        await expect(app.locator('#decoderStatus')).toHaveText('Please select an audio file.');
        await expect(app.locator('#decodedOutput')).toHaveText('---');
    });

    test('DEC-09 an empty file fails with a message and the decoder keeps working', async ({ app, guard }) => {
        guard.expectConsoleError(UNDECODABLE);
        const r = await decodeUpload(app, F.filePayload('empty.wav', Buffer.alloc(0)));
        expect(r.status).toMatch(/^Decoding failed: /);
        expect(r.output).toBe('---');
        expect((await decodeUpload(app, F.filePayload('after.wav', F.dtmfWav('9')))).output).toBe('9');
    });

    test('DEC-10 [CHAR] a truncated WAV is decoded leniently by Chromium: no digits, no error', async ({ app }) => {
        // The header promises 1000 data bytes but the file ends after 16; decodeAudioData
        // returns what is present instead of rejecting, and the app reports no digits.
        const r = await decodeUpload(app, F.filePayload('truncated.wav', F.truncatedWav()));
        expect(r).toEqual({ status: 'Decoded 0 digit(s) from audio.', output: '(No DTMF digits detected)' });
        expect((await decodeUpload(app, F.filePayload('after.wav', F.dtmfWav('0')))).output).toBe('0');
    });

    test('DEC-12 a WAV with a corrupted RIFF header fails with a message and the decoder keeps working', async ({ app, guard }) => {
        guard.expectConsoleError(UNDECODABLE);
        const bytes = Buffer.from(F.dtmfWav('5'));
        bytes.write('JUNK', 0, 'latin1');
        bytes.write('XXXX', 8, 'latin1');
        const r = await decodeUpload(app, F.filePayload('corrupt.wav', bytes));
        expect(r.status).toMatch(/^Decoding failed: /);
        expect((await decodeUpload(app, F.filePayload('after.wav', F.dtmfWav('0')))).output).toBe('0');
    });

    test('DEC-11 an unsupported (text) file fails with a message', async ({ app, guard }) => {
        guard.expectConsoleError(UNDECODABLE);
        const r = await decodeUpload(app, F.filePayload('notes.txt', Buffer.from('this is not audio\n'.repeat(50)), 'text/plain'));
        expect(r.status).toMatch(/^Decoding failed: /);
        expect(r.output).toBe('---');
    });
});
