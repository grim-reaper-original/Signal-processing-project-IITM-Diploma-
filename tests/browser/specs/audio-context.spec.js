'use strict';

// G. Browser audio: AudioContext, real decodeAudioData sample-rate handling,
// and resource use over repeated operations. Environment values are recorded
// as attachments (audio-environment.json, decode-rates.json).

const { test, expect, openTab, decodeUpload } = require('../helpers/test');
const F = require('../helpers/wav-fixtures');
const { parseWav } = require('../../harness/wav');

// Decode WAV bytes through the app's own context with the browser's real
// decodeAudioData, then through the app's decodeAudioFile.
function decodeInPage(page, bytes) {
    return page.evaluate(async data => {
        const array = new Uint8Array(data);
        const ctx = getAudioContext();
        const buffer = await ctx.decodeAudioData(array.slice().buffer);
        const result = await decodeAudioFile(new Blob([array], { type: 'audio/wav' }));
        return {
            contextRate: ctx.sampleRate,
            bufferRate: buffer.sampleRate,
            bufferLength: buffer.length,
            channels: buffer.numberOfChannels,
            durationSec: buffer.duration,
            resampledLength: result.samples.length,
            sequence: result.sequence
        };
    }, [...bytes]);
}

test.describe('browser audio', () => {
    test('AUD-01 AudioContext is available and the audio environment is recorded', async ({ app, browser }, testInfo) => {
        const env = await app.evaluate(async () => {
            const ctx = getAudioContext();
            if (ctx.state === 'suspended') await ctx.resume();
            return {
                userAgent: navigator.userAgent,
                sampleRate: ctx.sampleRate,
                state: ctx.state,
                baseLatency: ctx.baseLatency,
                outputLatency: ctx.outputLatency,
                maxChannelCount: ctx.destination.maxChannelCount,
                mediaRecorderOpus: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus'),
                getUserMedia: Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
                secureContext: window.isSecureContext
            };
        });
        await testInfo.attach('audio-environment.json', { body: JSON.stringify({ browserVersion: browser.version(), ...env }, null, 2), contentType: 'application/json' });
        expect(env.state).toBe('running');
        expect(env.sampleRate).toBeGreaterThanOrEqual(8000);
        expect(env.secureContext).toBe(true);
        expect(env.getUserMedia).toBe(true);
        expect(env.mediaRecorderOpus).toBe(true);
    });

    test('AUD-02 real decodeAudioData resamples every file to the context rate; the app then resamples to 8 kHz', async ({ app }, testInfo) => {
        const rows = [];
        for (const rate of [8000, 11025, 22050, 44100, 48000]) {
            const bytes = F.dtmfWav('0123456789*#', { sampleRate: rate });
            const seconds = parseWav(bytes).durationSec; // from the independent parser
            const r = await decodeInPage(app, bytes);
            rows.push({ fileRate: rate, fileSeconds: seconds, ...r });
            expect(r.bufferRate, `file ${rate} Hz`).toBe(r.contextRate);
            expect(r.sequence, `file ${rate} Hz`).toBe('0123456789*#');
            // Duration is preserved by the browser (within two output samples) and by the app's resampler (within one 8 kHz sample).
            expect(Math.abs(r.durationSec - seconds)).toBeLessThan(2 / r.contextRate);
            expect(Math.abs(r.resampledLength - seconds * 8000)).toBeLessThanOrEqual(1);
        }
        await testInfo.attach('decode-rates.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
    });

    for (const rate of [44100, 22050, 16000]) {
        test.describe(`emulated ${rate} Hz audio hardware`, () => {
            test.use({ contextSampleRate: rate });
            test(`AUD-03 decoding through the UI is exact when the default context runs at ${rate} Hz`, async ({ app, probe }) => {
                await openTab(app, 'Decoder', 'decoder');
                const r = await decodeUpload(app, F.filePayload('seq.wav', F.dtmfWav('0123456789*#', { sampleRate: 48000 })));
                expect(r.output).toBe('0123456789*#');
                expect((await probe.state()).contexts).toEqual([{ state: 'running', sampleRate: rate }]);
            });
        });
    }

    test('AUD-04 repeated playback and decoding reuse one AudioContext and leave no active sources', async ({ app, probe }) => {
        await openTab(app, 'Encoder', 'encoder');
        for (const key of '1234') await app.locator(`#encoder .key[data-key="${key}"]`).click();
        await openTab(app, 'Decoder', 'decoder');
        for (let i = 0; i < 10; i++) {
            expect((await decodeUpload(app, F.filePayload(`r${i}.wav`, F.dtmfWav('8')))).output).toBe('8');
        }
        await openTab(app, 'Encoder', 'encoder');
        await app.locator('#sequence').fill('99');
        await app.getByRole('button', { name: 'Generate & Play Sequence' }).click();
        await expect.poll(async () => {
            const s = await probe.state();
            return s.sourcesStarted === 5 && s.active === 0;
        }, { timeout: 5000 }).toBe(true);
        const s = await probe.state();
        expect(s.contexts).toEqual([{ state: 'running', sampleRate: s.contexts[0].sampleRate }]);
        expect(s.sourcesEnded).toBe(5);
    });

    test('AUD-05 [CHAR] the app never closes its AudioContext; it is released only with the page', async ({ app, context, probe }) => {
        await openTab(app, 'Decoder', 'decoder');
        await decodeUpload(app, F.filePayload('a.wav', F.dtmfWav('4')));
        expect((await probe.state()).contexts[0].state).toBe('running');
        expect(await app.evaluate(() => /\.close\(/.test(getAudioContext.toString() + decodeAudioFile.toString() + playSamples.toString()))).toBe(false);
        await app.close();
        expect(context.pages()).toHaveLength(0);
    });
});
