'use strict';

// A. Loading and tab navigation of the unmodified site.

const { test, expect, openTab, tab } = require('../helpers/test');

const TABS = [
    { name: 'Encoder', panel: 'encoder', heading: 'DTMF Tone Generator', controls: ['#sequence', '#duration', '#pause', '#amplitude', '#playSequence', '#downloadWav'] },
    { name: 'Decoder', panel: 'decoder', heading: 'DTMF Signal Decoder', controls: ['#startMic', '#stopMic', '#audioFile', '#decodeFile', '#decodedOutput'] },
    { name: 'Signal Analysis', panel: 'analysis', heading: 'Signal Analysis', controls: ['#waveformChart', '#frequencyChart', '#frequencyResult'] },
    { name: 'Noise Testing', panel: 'noise', heading: 'Noise Robustness Testing', controls: ['#snr', '#trials', '#runNoiseTest', '#noiseChart'] }
];

test('NAV-01 page loads with title, initial state and no errors', async ({ app, guard }) => {
    await expect(app).toHaveTitle('DTMF Signal Lab');
    await expect(app.getByRole('heading', { level: 1, name: 'DTMF Signal Lab' })).toBeVisible();
    await expect(app.locator('section#encoder')).toBeVisible();
    await expect(app.locator('#encoderStatus')).toHaveText('Ready to generate tones.');
    expect(guard.log).toContain('[log] DTMF Signal Lab initialized successfully.');
    // Application globals defined by the six scripts, in index.html order.
    const globals = await app.evaluate(() => ['generateDTMFTone', 'goertzel', 'decodeAudioSamples', 'decodeAudioFile', 'updateAnalysis', 'runNoiseExperiment']
        .map(name => [name, typeof window[name]]));
    expect(globals.every(([, type]) => type === 'function')).toBe(true);
});

test('NAV-02 all four tabs are visible and exactly one panel is shown', async ({ app }) => {
    for (const t of TABS) await expect(tab(app, t.name)).toBeVisible();
    await expect(app.locator('section.panel:visible')).toHaveCount(1);
});

test('NAV-03 each tab shows its own panel and controls and hides the others', async ({ app }) => {
    for (const t of TABS) {
        await openTab(app, t.name, t.panel);
        await expect(tab(app, t.name)).toHaveClass(/\bactive\b/);
        await expect(app.locator(`section#${t.panel}`).getByRole('heading', { level: 2, name: t.heading })).toBeVisible();
        for (const control of t.controls) await expect(app.locator(`section#${t.panel} ${control}`)).toBeAttached();
        for (const other of TABS.filter(o => o !== t)) await expect(app.locator(`section#${other.panel}`)).toBeHidden();
        await expect(app.locator('section.panel:visible')).toHaveCount(1);
        await expect(app.locator('.tab.active')).toHaveCount(1);
    }
});

test('NAV-04 repeated switching (40 switches) keeps the application working', async ({ app }) => {
    for (let round = 0; round < 10; round++) {
        for (const t of TABS) await tab(app, t.name).click();
    }
    await expect(app.locator('section#noise')).toBeVisible();
    await openTab(app, 'Encoder', 'encoder');
    await app.locator('#encoder .key[data-key="7"]').click();
    await expect(app.locator('#sequence')).toHaveValue('7');
    await expect(app.locator('#encoderStatus')).toHaveText('Generated DTMF tone for 7');
});
