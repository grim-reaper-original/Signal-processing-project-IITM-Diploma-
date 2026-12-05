'use strict';

/*
 * P4 Playwright configuration.
 *
 * - The real static site is served unchanged by server.js on 127.0.0.1.
 * - Chromium runs as the full browser in new headless mode (channel
 *   "chromium"). The headless shell rejects getUserMedia with
 *   NotSupportedError, so it cannot exercise the microphone path.
 * - The "microphone" project starts Chromium with its built-in fake capture
 *   device fed from a deterministic WAV file (see helpers/wav-fixtures.js).
 * - No retries: a test that only passes on retry is a failure.
 */

const path = require('node:path');
const { defineConfig } = require('@playwright/test');
const { writeFakeMicrophoneFile } = require('./helpers/wav-fixtures');

const PORT = Number(process.env.P4_PORT || 4173);
const FAKE_MIC_WAV = writeFakeMicrophoneFile(path.join(__dirname, '.generated', 'fake-microphone.wav'));

module.exports = defineConfig({
    testDir: path.join(__dirname, 'specs'),
    outputDir: path.join(__dirname, 'test-results'),
    fullyParallel: false,
    workers: 2,
    retries: 0,
    forbidOnly: true,
    timeout: 30_000,
    expect: { timeout: 10_000 },
    reporter: [
        ['list'],
        ['html', { outputFolder: path.join(__dirname, 'playwright-report'), open: 'never' }],
        ['json', { outputFile: path.join(__dirname, 'test-results', 'results.json') }]
    ],
    use: {
        baseURL: `http://127.0.0.1:${PORT}`,
        channel: 'chromium',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'off',
        acceptDownloads: true,
        viewport: { width: 1280, height: 900 }
    },
    projects: [
        {
            name: 'chromium',
            testIgnore: /decoder-microphone\.spec\.js/
        },
        {
            name: 'chromium-fake-microphone',
            testMatch: /decoder-microphone\.spec\.js/,
            use: {
                launchOptions: {
                    args: [
                        '--use-fake-device-for-media-stream',
                        `--use-file-for-fake-audio-capture=${FAKE_MIC_WAV}`
                    ]
                }
            }
        }
    ],
    webServer: {
        command: `node "${path.join(__dirname, 'server.js')}" --port ${PORT}`,
        url: `http://127.0.0.1:${PORT}/index.html`,
        reuseExistingServer: false,
        timeout: 15_000,
        stdout: 'ignore',
        stderr: 'pipe'
    }
});

module.exports.FAKE_MIC_WAV = FAKE_MIC_WAV;
