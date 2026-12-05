'use strict';

// E. Analysis tab and charts. The Analysis tab has no controls of its own;
// updateAnalysis() runs after each successful decode on the Decoder tab.

const { test, expect, openTab, decodeUpload, chartState, CHART_CDN_URL } = require('../helpers/test');
const F = require('../helpers/wav-fixtures');

const FREQS = ['697', '770', '852', '941', '1209', '1336', '1477', '1633'];
const GREEN = '#34d399'; // low tone highlight (analysis.js)
const YELLOW = '#facc15'; // high tone highlight
const GREY = '#64748b';

function expectedColours(low, high) {
    return FREQS.map(f => (f === String(low) ? GREEN : f === String(high) ? YELLOW : GREY));
}

async function decodeKey(page, key) {
    await openTab(page, 'Decoder', 'decoder');
    return decodeUpload(page, F.filePayload(`${key}.wav`, F.dtmfWav(key)));
}

async function expectPainted(page, id) {
    await expect.poll(async () => {
        const s = await chartState(page, id);
        return s.exists && s.canvasWidth > 0 && s.canvasHeight > 0 && s.paintedPixels > 0;
    }, { message: `${id} rendered` }).toBe(true);
}

test.describe('analysis charts', () => {
    test('ANA-01 before any decode no chart exists and the placeholder text is shown', async ({ app }) => {
        await openTab(app, 'Signal Analysis', 'analysis');
        await expect(app.locator('#frequencyResult')).toHaveText('No signal analyzed yet.');
        expect(await chartState(app, 'waveformChart')).toEqual({ exists: false, instances: 0 });
        expect(await chartState(app, 'frequencyChart')).toEqual({ exists: false, instances: 0 });
    });

    test('ANA-02 decoding "5" creates and renders the waveform and Goertzel charts', async ({ app }) => {
        expect((await decodeKey(app, '5')).output).toBe('5');
        await openTab(app, 'Signal Analysis', 'analysis');
        await expectPainted(app, 'waveformChart');
        await expectPainted(app, 'frequencyChart');

        const wave = await chartState(app, 'waveformChart');
        expect(wave.type).toBe('line');
        expect(wave.labels).toHaveLength(160); // 320-sample frame, every 2nd sample
        expect(wave.labels[1]).toBe('0.25'); // ms
        expect(Math.max(...wave.data.map(Math.abs))).toBeGreaterThan(0.1);

        const freq = await chartState(app, 'frequencyChart');
        expect(freq.type).toBe('bar');
        expect(freq.labels).toEqual(FREQS);
        expect(freq.colors).toEqual(expectedColours(770, 1336));
        const power = Object.fromEntries(FREQS.map((f, i) => [f, freq.data[i]]));
        // The highlighted bars are the strongest bin of their group, as displayed.
        expect(Math.max(...['697', '770', '852', '941'].map(f => power[f]))).toBe(power['770']);
        expect(Math.max(...['1209', '1336', '1477', '1633'].map(f => power[f]))).toBe(power['1336']);
        expect(freq.data.every(v => Number.isFinite(v) && v >= 0)).toBe(true);
        expect(freq.instances).toBe(2);
        await expect(app.locator('#frequencyResult')).toContainText('Detected key: 5');
        await expect(app.locator('#frequencyResult')).toContainText('Low frequency: 770 Hz');
        await expect(app.locator('#frequencyResult')).toContainText('High frequency: 1336 Hz');
    });

    test('ANA-03 a new signal updates the same chart instances (no duplicates)', async ({ app }) => {
        await decodeKey(app, '1');
        const first = await chartState(app, 'frequencyChart');
        expect(first.colors).toEqual(expectedColours(697, 1209));
        await decodeKey(app, '#');
        const second = await chartState(app, 'frequencyChart');
        expect(second.id).toBe(first.id);
        expect(second.colors).toEqual(expectedColours(941, 1477));
        expect(second.data).not.toEqual(first.data);
        expect(second.instances).toBe(2);
        await openTab(app, 'Signal Analysis', 'analysis');
        await expect(app.locator('#frequencyResult')).toContainText('Detected key: #');
    });

    test('ANA-04 twelve consecutive updates keep exactly two chart instances', async ({ app }) => {
        const ids = new Set();
        for (const key of F.ALL_KEYS) {
            await decodeKey(app, key);
            const s = await chartState(app, 'frequencyChart');
            ids.add(s.id);
            expect(s.instances).toBe(2);
        }
        expect(ids.size).toBe(1);
        await openTab(app, 'Signal Analysis', 'analysis');
        await expectPainted(app, 'frequencyChart');
    });

    test('ANA-05 [CHAR] a decode without a valid frame shows a message and leaves the previous charts unchanged', async ({ app }) => {
        await decodeKey(app, '9');
        const before = await chartState(app, 'frequencyChart');
        await openTab(app, 'Decoder', 'decoder');
        await decodeUpload(app, F.filePayload('silence.wav', F.silenceWav()));
        await openTab(app, 'Signal Analysis', 'analysis');
        await expect(app.locator('#frequencyResult')).toHaveText('No valid DTMF frame found in this audio.');
        const after = await chartState(app, 'frequencyChart');
        expect(after.data).toEqual(before.data); // still the "9" spectrum
        expect(after.colors).toEqual(expectedColours(852, 1477));
    });

    test('ANA-06 leaving and returning to the tab, and resizing, keep the charts rendered', async ({ app }) => {
        await decodeKey(app, '0');
        for (const [name, id] of [['Encoder', 'encoder'], ['Noise Testing', 'noise'], ['Signal Analysis', 'analysis']]) await openTab(app, name, id);
        await expectPainted(app, 'waveformChart');
        const wide = await chartState(app, 'waveformChart');
        await app.setViewportSize({ width: 800, height: 900 });
        await expect.poll(async () => (await chartState(app, 'waveformChart')).canvasWidth).toBeLessThan(wide.canvasWidth);
        await expectPainted(app, 'waveformChart');
        expect((await chartState(app, 'waveformChart')).instances).toBe(2);
    });

    test('ANA-07 [CHAR] with the Chart.js CDN unreachable, decoding still works and the analysis reports it', async ({ page, guard }) => {
        guard.expectConsoleError(/Failed to load resource/);
        await page.route(CHART_CDN_URL, route => route.abort('internetdisconnected'));
        await page.goto('/index.html');
        expect(await page.evaluate(() => typeof Chart)).toBe('undefined');
        expect((await decodeKey(page, '3')).output).toBe('3');
        await openTab(page, 'Signal Analysis', 'analysis');
        await expect(page.locator('#frequencyResult')).toHaveText('Chart.js could not be loaded.');
    });
});
