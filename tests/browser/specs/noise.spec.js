'use strict';

// F. Noise experiment UI. Math.random is seeded in the page (seedRandom
// fixture) so key choice and noise are reproducible. Only structure and
// consistency are asserted, never a particular decoder accuracy.

const { test, expect, openTab, chartState, CHART_CDN_URL } = require('../helpers/test');

test.use({ seedRandom: 20260001 });

const DONE = /^Experiment completed\. (\d+) total trials\. Correct: (\d+), Incorrect: (\d+), Missed: (\d+)\. Overall accuracy: (\d+\.\d\d)%\.$/;

async function run(page, { snr, trials }) {
    await page.locator('#snr').fill(String(snr));
    await page.locator('#trials').fill(String(trials));
    await page.getByRole('button', { name: 'Run Noise Test' }).click();
}

async function completed(page) {
    const status = page.locator('#noiseStatus');
    await expect(status).toHaveText(DONE);
    const [, total, correct, incorrect, missed, accuracy] = DONE.exec(await status.textContent());
    return { total: +total, correct: +correct, incorrect: +incorrect, missed: +missed, accuracy };
}

test.describe('noise experiment', () => {
    test.beforeEach(async ({ app }) => {
        await openTab(app, 'Noise Testing', 'noise');
    });

    test('NZ-01 a reduced run (max 0 dB, 10 trials) completes and displays consistent results and a chart', async ({ app }) => {
        await expect(app.locator('#noiseStatus')).toHaveText('Ready to test.');
        await run(app, { snr: 0, trials: 10 });
        const r = await completed(app);
        expect(r.total).toBe(20); // SNR -5 and 0 dB, 10 trials each
        expect(r.correct + r.incorrect + r.missed).toBe(20);
        await expect(app.locator('#correct')).toHaveText(String(r.correct));
        await expect(app.locator('#incorrect')).toHaveText(String(r.incorrect));
        await expect(app.locator('#accuracy')).toHaveText(`${(r.correct / 20 * 100).toFixed(2)}%`);
        expect(r.accuracy).toBe((r.correct / 20 * 100).toFixed(2));

        await expect.poll(async () => (await chartState(app, 'noiseChart')).paintedPixels > 0).toBe(true);
        const chart = await chartState(app, 'noiseChart');
        expect(chart.type).toBe('line');
        expect(chart.labels).toEqual(['-5', '0']);
        expect(chart.data).toHaveLength(2);
        expect(chart.data.every(v => v >= 0 && v <= 100)).toBe(true);
    });

    test('NZ-02 with the same seed the experiment output is identical after a reload', async ({ app }) => {
        await run(app, { snr: 5, trials: 10 });
        const first = await completed(app);
        const firstChart = (await chartState(app, 'noiseChart')).data;
        await app.reload();
        await openTab(app, 'Noise Testing', 'noise');
        await run(app, { snr: 5, trials: 10 });
        expect(await completed(app)).toEqual(first);
        expect((await chartState(app, 'noiseChart')).data).toEqual(firstChart);
    });

    test('NZ-03 invalid parameters are rejected with a message and nothing is computed', async ({ app }) => {
        const status = app.locator('#noiseStatus');
        for (const snr of ['7', '35', '-5', '2.5']) {
            await run(app, { snr, trials: 10 });
            await expect(status, `snr=${snr}`).toHaveText('Maximum SNR must be between 0 and 30 dB in steps of 5.');
        }
        for (const trials of ['5', '2000', '10.5']) {
            await run(app, { snr: 0, trials });
            await expect(status, `trials=${trials}`).toHaveText('Trials must be between 10 and 1000.');
        }
        await expect(app.locator('#accuracy')).toHaveText('--%');
        expect((await chartState(app, 'noiseChart')).exists).toBe(false);
    });

    test('NZ-04 repeated runs replace the chart (one instance) and follow the new SNR range', async ({ app }) => {
        const ids = [];
        for (const snr of [0, 10, 0]) {
            await run(app, { snr, trials: 10 });
            await completed(app);
            const s = await chartState(app, 'noiseChart');
            ids.push(s.id);
            expect(s.instances).toBe(1);
            expect(s.labels).toEqual(snr === 0 ? ['-5', '0'] : ['-5', '0', '5', '10']);
        }
        expect(new Set(ids).size).toBe(3); // destroyed and recreated each run
    });

    test('NZ-05 [CHAR] without Chart.js the run throws after showing counts and the status stays "Running"', async ({ page, guard }) => {
        guard.expectConsoleError(/Failed to load resource/);
        guard.expectPageError(/ReferenceError: Chart is not defined/);
        await page.route(CHART_CDN_URL, route => route.abort('internetdisconnected'));
        await page.goto('/index.html');
        await openTab(page, 'Noise Testing', 'noise');
        await run(page, { snr: 0, trials: 10 });
        await expect(page.locator('#accuracy')).toHaveText(/^\d+\.\d\d%$/);
        await expect(page.locator('#noiseStatus')).toHaveText('Running noise experiment...');
    });

    test('NZ-06 [SPEC] without Chart.js the experiment still completes and reports its status', async ({ page, guard }) => {
        test.fail(true, 'KNOWN DEFECT: initializeNoiseChart() calls new Chart() without checking that Chart.js loaded (analysis.js does check)');
        guard.expectConsoleError(/Failed to load resource/);
        await page.route(CHART_CDN_URL, route => route.abort('internetdisconnected'));
        await page.goto('/index.html');
        await openTab(page, 'Noise Testing', 'noise');
        await run(page, { snr: 0, trials: 10 });
        await expect(page.locator('#noiseStatus')).toHaveText(DONE, { timeout: 3000 });
    });
});
