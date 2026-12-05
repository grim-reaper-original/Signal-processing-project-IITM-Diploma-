'use strict';

// B. Encoder: keypad, sequence field, playback (observed through the Web Audio
// graph, never through speakers) and WAV download (parsed independently).

const { test, expect, openTab } = require('../helpers/test');
const { parseWav } = require('../../harness/wav');

const KEYS = '123456789*0#';
const LOW = { 1: 697, 2: 697, 3: 697, 4: 770, 5: 770, 6: 770, 7: 852, 8: 852, 9: 852, '*': 941, 0: 941, '#': 941 };
const HIGH = { 1: 1209, 4: 1209, 7: 1209, '*': 1209, 2: 1336, 5: 1336, 8: 1336, 0: 1336, 3: 1477, 6: 1477, 9: 1477, '#': 1477 };

// Single-bin DFT amplitude (independent of the application's Goertzel).
function amplitudeAt(x, f, fs) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < x.length; n++) {
        re += x[n] * Math.cos(2 * Math.PI * f * n / fs);
        im -= x[n] * Math.sin(2 * Math.PI * f * n / fs);
    }
    return 2 * Math.hypot(re, im) / x.length;
}

async function downloadWav(page) {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download WAV' }).click();
    const download = await pending;
    const file = await download.path();
    return { name: download.suggestedFilename(), bytes: require('node:fs').readFileSync(file) };
}

test.describe('encoder', () => {
    test.beforeEach(async ({ app }) => {
        await openTab(app, 'Encoder', 'encoder');
    });

    test('ENC-01 all 12 keypad keys append to the sequence and each starts one tone', async ({ app, probe }) => {
        for (const key of KEYS) {
            await app.locator(`#encoder .key[data-key="${key}"]`).click();
            await expect(app.locator('#encoderStatus')).toHaveText(`Generated DTMF tone for ${key}`);
        }
        await expect(app.locator('#sequence')).toHaveValue(KEYS);
        const s = await probe.state();
        expect(s.sourcesStarted).toBe(12);
        expect(s.contexts).toHaveLength(1);
        expect(s.contexts[0].state).toBe('running');
    });

    test('ENC-02 the sequence is cleared by editing the field (the UI has no clear button)', async ({ app }) => {
        await expect(app.getByRole('button', { name: /clear/i })).toHaveCount(0);
        await app.locator('#encoder .key[data-key="1"]').click();
        await app.locator('#encoder .key[data-key="2"]').click();
        await expect(app.locator('#sequence')).toHaveValue('12');
        await app.locator('#sequence').fill('');
        await expect(app.locator('#sequence')).toHaveValue('');
        await app.locator('#encoder .key[data-key="#"]').click();
        await expect(app.locator('#sequence')).toHaveValue('#');
    });

    test('ENC-03 playback starts one buffer source and stops by itself when the buffer ends', async ({ app, probe }) => {
        // The UI has no stop control; playback ends when the 1.1 s buffer has been played.
        await expect(app.getByRole('button', { name: /stop/i }).filter({ hasNot: app.locator('#stopMic') })).toHaveCount(0);
        await app.locator('#sequence').fill('159#');
        await app.getByRole('button', { name: 'Generate & Play Sequence' }).click();
        await expect(app.locator('#encoderStatus')).toHaveText('Playing sequence: 159#');
        let s = await probe.state();
        expect(s.sourcesStarted).toBe(1);
        await expect.poll(async () => (await probe.state()).sourcesEnded, { timeout: 5000 }).toBe(1);
        s = await probe.state();
        expect(s.active).toBe(0);
        const length = await app.evaluate(() => generatedSequence.length);
        expect(length).toBe(4 * 1600 + 3 * 800);
    });

    test('ENC-04 [CHAR] pressing play again while playing starts a second, overlapping source', async ({ app, probe }) => {
        await app.locator('#sequence').fill('159#');
        const play = app.getByRole('button', { name: 'Generate & Play Sequence' });
        await play.click();
        await play.click();
        await expect.poll(async () => (await probe.state()).sourcesStarted).toBe(2);
        expect((await probe.state()).maxActive).toBe(2);
        await expect.poll(async () => (await probe.state()).active, { timeout: 5000 }).toBe(0);
        expect((await probe.state()).contexts).toHaveLength(1);
    });

    test('ENC-05 [SPEC] repeated playback never overlaps (at most one active source)', async ({ app, probe }) => {
        test.fail(true, 'KNOWN DEFECT: playSamples() starts a new AudioBufferSourceNode without stopping the previous one');
        await app.locator('#sequence').fill('159#');
        const play = app.getByRole('button', { name: 'Generate & Play Sequence' });
        await play.click();
        await play.click();
        await expect.poll(async () => (await probe.state()).sourcesStarted).toBe(2);
        expect((await probe.state()).maxActive).toBe(1);
    });

    test('ENC-06 downloaded WAV is a valid 8 kHz mono 16-bit file with the expected tones', async ({ app }) => {
        await app.locator('#sequence').fill('159#');
        const { name, bytes } = await downloadWav(app);
        await expect(app.locator('#encoderStatus')).toHaveText('WAV file downloaded successfully.');
        expect(name).toBe('dtmf-sequence.wav');
        expect(bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
        expect(bytes.subarray(8, 12).toString('latin1')).toBe('WAVE');

        const wav = parseWav(bytes);
        expect({ rate: wav.sampleRate, ch: wav.channels, bits: wav.bitsPerSample, frames: wav.frames })
            .toEqual({ rate: 8000, ch: 1, bits: 16, frames: 4 * 1600 + 3 * 800 });
        expect(bytes.length).toBe(44 + 2 * wav.frames);

        const x = wav.channelData[0];
        // Each 200 ms tone carries its two DTMF frequencies (~A/2 = 0.25 each); pauses are silent.
        [...'159#'].forEach((key, i) => {
            const tone = x.subarray(i * 2400, i * 2400 + 1600);
            expect(amplitudeAt(tone, LOW[key], 8000)).toBeGreaterThan(0.2);
            expect(amplitudeAt(tone, HIGH[key], 8000)).toBeGreaterThan(0.2);
            for (const f of [697, 770, 852, 941, 1209, 1336, 1477].filter(f => f !== LOW[key] && f !== HIGH[key])) {
                expect(amplitudeAt(tone, f, 8000)).toBeLessThan(0.02);
            }
            if (i < 3) expect(Math.max(...x.subarray(i * 2400 + 1600, i * 2400 + 2400).map(Math.abs))).toBe(0);
        });
    });

    test('ENC-07 empty or invalid input is rejected with a message and produces no audio or file', async ({ app, probe }) => {
        let downloads = 0;
        app.on('download', () => { downloads++; });
        const status = app.locator('#encoderStatus');
        const play = app.getByRole('button', { name: 'Generate & Play Sequence' });

        await app.getByRole('button', { name: 'Download WAV' }).click();
        await expect(status).toHaveText('Enter a sequence first.');
        await play.click();
        await expect(status).toHaveText('Enter a valid DTMF sequence.');

        await app.locator('#sequence').fill('12A');
        await play.click();
        await expect(status).toHaveText('Enter a valid DTMF sequence.');
        await app.getByRole('button', { name: 'Download WAV' }).click();
        await expect(status).toHaveText('Enter a valid DTMF sequence.');

        await app.locator('#sequence').fill('12');
        for (const [field, value] of [['#duration', '20'], ['#duration', '1500'], ['#pause', '-5'], ['#amplitude', '0'], ['#amplitude', '1.5']]) {
            await app.locator('#duration').fill('200');
            await app.locator('#pause').fill('100');
            await app.locator('#amplitude').fill('0.5');
            await app.locator(field).fill(value);
            await status.evaluate(el => { el.textContent = ''; });
            await play.click();
            await expect(status, `${field}=${value}`).toHaveText('Invalid encoder settings.');
        }
        expect((await probe.state()).sourcesStarted).toBe(0);
        expect(downloads).toBe(0);
    });

    test('ENC-08 [CHAR] Download WAV does not apply the playback range checks (20 ms tone accepted)', async ({ app }) => {
        await app.locator('#sequence').fill('1');
        await app.locator('#duration').fill('20');
        const { bytes } = await downloadWav(app);
        await expect(app.locator('#encoderStatus')).toHaveText('WAV file downloaded successfully.');
        expect(parseWav(bytes).frames).toBe(160);
    });
});
