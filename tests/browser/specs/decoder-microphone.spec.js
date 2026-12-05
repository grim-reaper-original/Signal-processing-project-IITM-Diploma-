'use strict';

/*
 * D. Decoder, microphone input.
 *
 * Runs in the "chromium-fake-microphone" project: Chromium's built-in fake
 * capture device (--use-fake-device-for-media-stream) plays the deterministic
 * file from helpers/wav-fixtures.js (key "5": 200 ms tone, 100 ms silence,
 * looped) into a real getUserMedia MediaStream. The app's real MediaRecorder
 * (webm/opus), decodeAudioData and decoder process it. Permission is granted
 * or withheld with Playwright's permission API.
 *
 * What this does NOT prove: compatibility with physical microphones, OS audio
 * stacks, echo cancellation / AGC on real devices, or other browsers.
 *
 * The recording length is the input of these tests, so each recording lasts a
 * fixed 1.5 s of wall time (the only timed wait). Where the loop is cut is not
 * controlled, so the assertion is "only 5s, at least two", not an exact count.
 */

const { test, expect, openTab } = require('../helpers/test');

const RECORD_MS = 1500;

async function record(page) {
    await page.getByRole('button', { name: 'Start Microphone' }).click();
    await expect(page.locator('#micStatus')).toHaveText('Recording... Play DTMF tones near your microphone.');
    await page.waitForTimeout(RECORD_MS); // recording length (input), not a synchronisation wait
    await page.getByRole('button', { name: 'Stop Microphone' }).click();
    await expect(page.locator('#micStatus')).toHaveText(/^(Recording processed\.|Microphone decoding failed: .*)$/);
    return {
        mic: await page.locator('#micStatus').textContent(),
        output: await page.locator('#decodedOutput').textContent(),
        decoder: await page.locator('#decoderStatus').textContent()
    };
}

test.describe('decoder: microphone (fake capture device)', () => {
    test.beforeEach(async ({ app }) => {
        await openTab(app, 'Decoder', 'decoder');
    });

    test('MIC-01 permission granted: records, decodes the fake input and releases the device', async ({ app, context, probe, guard }) => {
        await context.grantPermissions(['microphone']);
        await expect(app.locator('#micStatus')).toHaveText('Microphone inactive.');
        await app.getByRole('button', { name: 'Start Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText('Recording... Play DTMF tones near your microphone.');
        let s = await probe.state();
        expect(s.getUserMediaCalls).toBe(1);
        expect(s.streams[0].tracks).toEqual([{ kind: 'audio', readyState: 'live', label: 'Fake Default Audio Input' }]);
        expect(await app.evaluate(() => micRecorder.state)).toBe('recording');

        await app.waitForTimeout(RECORD_MS);
        await app.getByRole('button', { name: 'Stop Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText('Recording processed.');
        const output = await app.locator('#decodedOutput').textContent();
        expect(output).toMatch(/^5{2,}$/);
        await expect(app.locator('#decoderStatus')).toHaveText(`Decoded ${output.length} digit(s) from audio.`);
        expect(await app.evaluate(() => micRecorder.state)).toBe('inactive');

        s = await probe.state();
        expect(s.streams[0].tracks[0].readyState).toBe('ended');
        expect(s.contexts).toHaveLength(1);
        expect(guard.log.some(l => /^\[log\] Recording sample rate: \d+$/.test(l))).toBe(true);
    });

    test('MIC-02 permission denied: message shown, no stream, decoder unaffected', async ({ app, probe, guard }) => {
        guard.expectConsoleError(/Permission denied/);
        await app.getByRole('button', { name: 'Start Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText('Permission denied');
        const s = await probe.state();
        expect(s.getUserMediaCalls).toBe(1);
        expect(s.streams).toHaveLength(0);
        await app.getByRole('button', { name: 'Stop Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText('Permission denied');
        await expect(app.locator('#decodedOutput')).toHaveText('---');
    });

    test('MIC-03 controls: Stop before Start does nothing; Start while recording does not open a second stream', async ({ app, context, probe }) => {
        await context.grantPermissions(['microphone']);
        await app.getByRole('button', { name: 'Stop Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText('Microphone inactive.');
        await app.getByRole('button', { name: 'Start Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText(/^Recording\.\.\./);
        await app.getByRole('button', { name: 'Start Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText(/^Recording\.\.\./);
        expect((await probe.state()).getUserMediaCalls).toBe(1);
        await app.getByRole('button', { name: 'Stop Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText(/^(Recording processed\.|Microphone decoding failed: .*)$/);
        expect((await probe.state()).streams.every(st => st.tracks.every(t => t.readyState === 'ended'))).toBe(true);
    });

    test('MIC-04 an immediately stopped (near-empty) recording is handled and releases the device', async ({ app, context, probe }) => {
        await context.grantPermissions(['microphone']);
        await app.getByRole('button', { name: 'Start Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText(/^Recording\.\.\./);
        await app.getByRole('button', { name: 'Stop Microphone' }).click();
        await expect(app.locator('#micStatus')).toHaveText(/^(Recording processed\.|Microphone decoding failed: .*)$/);
        const status = await app.locator('#micStatus').textContent();
        if (status === 'Recording processed.') {
            // Too short to hold two 40 ms frames of a tone: no digit can be reported.
            await expect(app.locator('#decodedOutput')).toHaveText(/^(\(No DTMF digits detected\)|5*)$/);
        }
        expect((await probe.state()).streams[0].tracks[0].readyState).toBe('ended');
        // The next session still works.
        const next = await record(app);
        expect(next.mic).toBe('Recording processed.');
        expect(next.output).toMatch(/^5{2,}$/);
    });

    test('MIC-05 three consecutive sessions each decode and leave no live tracks or extra contexts', async ({ app, context, probe }) => {
        await context.grantPermissions(['microphone']);
        for (let i = 0; i < 3; i++) {
            const r = await record(app);
            expect(r.mic, `session ${i + 1}`).toBe('Recording processed.');
            expect(r.output, `session ${i + 1}`).toMatch(/^5{2,}$/);
        }
        const s = await probe.state();
        expect(s.getUserMediaCalls).toBe(3);
        expect(s.streams.flatMap(st => st.tracks.map(t => t.readyState))).toEqual(['ended', 'ended', 'ended']);
        expect(s.contexts).toHaveLength(1);
    });
});
