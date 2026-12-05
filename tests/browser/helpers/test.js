'use strict';

/*
 * Shared Playwright fixtures for the P4 browser tests.
 *
 *   guard      (automatic) records console errors, uncaught page exceptions and
 *              network requests. Every test fails at teardown on an error,
 *              exception or external request it did not declare with
 *              guard.expectConsoleError(regex) / guard.expectPageError(regex).
 *              A declared error that never happens also fails the test.
 *   network    (automatic) the site may only reach 127.0.0.1. The Chart.js
 *              CDN URL used by index.html is answered with the pinned npm copy
 *              (chart.js 4.6.2, dist/chart.umd.min.js, byte-identical to what
 *              the CDN served when P4 was written). Every other external
 *              request is aborted and reported.
 *   probe      (automatic) a test-only init script that observes, without
 *              changing behaviour: AudioContext instances, AudioBufferSourceNodes
 *              (active from start() until an immediate stop() or "ended"),
 *              and MediaStreams from getUserMedia.
 *   contextSampleRate option; when a number, an AudioContext created without
 *              options (as the app does) is created at that rate, emulating
 *              audio hardware whose default rate is not 48 kHz.
 *   seedRandom option; when a number, Math.random in the page is replaced by
 *              a seeded mulberry32 generator (noise experiments only).
 *   app        the page after loading index.html, with Chart.js present.
 */

const fs = require('node:fs');
const path = require('node:path');
const base = require('@playwright/test');

const { expect } = base;

const CHART_CDN_URL = 'https://cdn.jsdelivr.net/npm/chart.js';
// chart.js "exports" hides dist/ and package.json, so locate the package directly.
const CHART_DIR = path.join(__dirname, '..', 'node_modules', 'chart.js');
const CHART_LOCAL = path.join(CHART_DIR, 'dist', 'chart.umd.min.js');
const CHART_VERSION = JSON.parse(fs.readFileSync(path.join(CHART_DIR, 'package.json'), 'utf8')).version;

// Runs in the page before any application script.
function installProbe(contextSampleRate) {
    const probe = { contexts: [], sourcesStarted: 0, sourcesEnded: 0, active: 0, maxActive: 0, streams: [], getUserMediaCalls: 0 };
    Object.defineProperty(window, '__p4', { value: probe, enumerable: false });

    const NativeAudioContext = window.AudioContext;
    if (NativeAudioContext) {
        class ProbedAudioContext extends NativeAudioContext {
            constructor(...args) {
                // Hardware emulation for tests only: a default-rate context uses the given rate.
                if (contextSampleRate && args.length === 0) args = [{ sampleRate: contextSampleRate }];
                super(...args);
                probe.contexts.push(this);
            }
        }
        window.AudioContext = ProbedAudioContext;
    }

    // A source counts as active from start() until it is stopped explicitly
    // (stop() is synchronous) or its "ended" event fires, whichever is first.
    const finished = new WeakSet();
    const finish = node => {
        if (finished.has(node)) return;
        finished.add(node);
        probe.sourcesEnded++;
        probe.active--;
    };
    const nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function start(...args) {
        probe.sourcesStarted++;
        probe.active++;
        probe.maxActive = Math.max(probe.maxActive, probe.active);
        this.addEventListener('ended', () => finish(this), { once: true });
        return nativeStart.apply(this, args);
    };
    const nativeStop = AudioScheduledSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function stop(...args) {
        const result = nativeStop.apply(this, args);
        if (!args.length || args[0] <= this.context.currentTime) finish(this);
        return result;
    };

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const nativeGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async constraints => {
            probe.getUserMediaCalls++;
            const stream = await nativeGum(constraints);
            probe.streams.push(stream);
            return stream;
        };
    }
}

function seedMathRandom(seed) {
    let a = seed >>> 0;
    Math.random = function random() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

class Guard {
    constructor() {
        this.consoleErrors = [];
        this.pageErrors = [];
        this.external = [];
        this.log = [];
        this.expectedConsole = [];
        this.expectedPage = [];
    }

    expectConsoleError(pattern) {
        this.expectedConsole.push({ pattern, seen: 0 });
    }

    expectPageError(pattern) {
        this.expectedPage.push({ pattern, seen: 0 });
    }

    problems() {
        const out = [];
        const match = (list, expected, label) => {
            for (const text of list) {
                const e = expected.find(x => x.pattern.test(text));
                if (e) e.seen++;
                else out.push(`unexpected ${label}: ${text}`);
            }
            for (const e of expected) if (e.seen === 0) out.push(`expected ${label} ${e.pattern} did not occur`);
        };
        match(this.consoleErrors, this.expectedConsole, 'console error');
        match(this.pageErrors, this.expectedPage, 'page exception');
        for (const url of this.external) out.push(`external request blocked: ${url}`);
        return out;
    }
}

const test = base.test.extend({
    seedRandom: [null, { option: true }],
    contextSampleRate: [null, { option: true }],

    guard: [async ({ page }, use, testInfo) => {
        const guard = new Guard();
        page.on('console', msg => {
            const text = msg.text();
            guard.log.push(`[${msg.type()}] ${text}`);
            if (msg.type() === 'error') guard.consoleErrors.push(text);
        });
        page.on('pageerror', error => {
            guard.log.push(`[pageerror] ${error.name}: ${error.message}`);
            guard.pageErrors.push(`${error.name}: ${error.message}`);
        });
        await page.route(url => !/^http:\/\/127\.0\.0\.1[:/]/.test(url.href) && !/^(blob|data):/.test(url.href), async route => {
            const url = route.request().url();
            if (url === CHART_CDN_URL) {
                await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync(CHART_LOCAL) });
            } else {
                guard.external.push(url);
                await route.abort('blockedbyclient');
            }
        });

        await use(guard);

        await testInfo.attach('browser-log.txt', { body: guard.log.join('\n') || '(empty)', contentType: 'text/plain' });
        const problems = guard.problems();
        expect(problems, 'console errors, page exceptions and external requests').toEqual([]);
    }, { auto: true }],

    probe: [async ({ page, seedRandom, contextSampleRate }, use) => {
        await page.addInitScript(installProbe, contextSampleRate);
        if (seedRandom !== null) await page.addInitScript(seedMathRandom, seedRandom);
        await use({
            state: () => page.evaluate(() => ({
                contexts: window.__p4.contexts.map(c => ({ state: c.state, sampleRate: c.sampleRate })),
                sourcesStarted: window.__p4.sourcesStarted,
                sourcesEnded: window.__p4.sourcesEnded,
                active: window.__p4.active,
                maxActive: window.__p4.maxActive,
                getUserMediaCalls: window.__p4.getUserMediaCalls,
                streams: window.__p4.streams.map(s => ({ active: s.active, tracks: s.getTracks().map(t => ({ kind: t.kind, readyState: t.readyState, label: t.label })) }))
            }))
        });
    }, { auto: true }],

    app: async ({ page, guard, probe }, use) => {
        void guard;
        void probe;
        await page.goto('/index.html');
        await expect.poll(() => page.evaluate(() => typeof Chart === 'function' && Chart.version)).toBe(CHART_VERSION);
        await use(page);
    }
});

// ---------------------------------------------------------------- helpers

const tab = (page, name) => page.getByRole('button', { name, exact: true });

async function openTab(page, name, panelId) {
    await tab(page, name).click();
    await expect(page.locator(`section#${panelId}`)).toBeVisible();
}

// Upload a payload and press "Decode Audio"; resolves when decoding finished.
async function decodeUpload(page, payload) {
    await page.locator('#audioFile').setInputFiles(payload);
    await page.getByRole('button', { name: 'Decode Audio' }).click();
    const status = page.locator('#decoderStatus');
    await expect(status).toHaveText(/^(Decoded \d+ digit\(s\) from audio\.|Decoding failed: .*)$/);
    return {
        status: await status.textContent(),
        output: await page.locator('#decodedOutput').textContent()
    };
}

// State of the Chart.js chart attached to a canvas, read in the page.
function chartState(page, canvasId) {
    return page.evaluate(id => {
        const canvas = document.getElementById(id);
        const chart = Chart.getChart(canvas);
        if (!chart) return { exists: false, instances: Object.keys(Chart.instances).length };
        let painted = 0;
        if (canvas.width > 0 && canvas.height > 0) {
            const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) painted++;
        }
        const ds = chart.data.datasets[0];
        return {
            exists: true,
            id: chart.id,
            type: chart.config.type,
            instances: Object.keys(Chart.instances).length,
            canvasWidth: canvas.width,
            canvasHeight: canvas.height,
            paintedPixels: painted,
            labels: chart.data.labels.map(String),
            data: ds.data.slice(),
            colors: Array.isArray(ds.backgroundColor) ? ds.backgroundColor.slice() : ds.backgroundColor
        };
    }, canvasId);
}

function readFixture(file) {
    return fs.readFileSync(path.resolve(file));
}

module.exports = { test, expect, openTab, tab, decodeUpload, chartState, readFixture, CHART_CDN_URL, CHART_VERSION, CHART_LOCAL };
