'use strict';

/*
 * P4 browser suite for tests/run-all.js.
 *
 * Runs Playwright (tests/browser/playwright.config.js) as a child process and
 * classifies its JSON report with the same three classes as P0-P2:
 *
 *   PASS              status "expected", expectedStatus "passed"
 *   EXPECTED_FAILURE  status "expected", expectedStatus "failed" (test.fail)
 *                     AND a "fail" annotation starting "KNOWN DEFECT:"
 *   UNEXPECTED        everything else: failed, timed out, interrupted,
 *                     skipped, flaky (passed only on retry), a test.fail()
 *                     without the KNOWN DEFECT marker, or a known defect that
 *                     unexpectedly passes (Playwright reports it "unexpected").
 *
 * Missing Playwright or Chromium is a failure, never a skip.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const BROWSER_DIR = path.join(ROOT, 'tests', 'browser');
const SPECS_DIR = path.join(BROWSER_DIR, 'specs');
const CONFIG = path.join(BROWSER_DIR, 'playwright.config.js');
const CLI = path.join(BROWSER_DIR, 'node_modules', '@playwright', 'test', 'cli.js');
const RESULTS = path.join(BROWSER_DIR, 'test-results', 'results.json');
const KNOWN_DEFECT_PREFIX = 'KNOWN DEFECT:';

// Paths under tests/browser that Playwright or npm write to (git-ignored).
const GENERATED = ['node_modules', 'test-results', 'playwright-report', '.generated'];

function classifyPlaywrightTest(test) {
    const failAnnotation = (test.annotations || []).find(a => a.type === 'fail');
    const last = (test.results || [])[test.results.length - 1];
    const error = last && last.error ? String(last.error.message || last.error.value || '').split('\n').slice(0, 4).join('\n') : null;
    if (test.status === 'skipped' || test.expectedStatus === 'skipped') return { status: 'UNEXPECTED', reason: 'skipped', error };
    if (test.status === 'flaky') return { status: 'UNEXPECTED', reason: 'flaky (passed only on retry)', error };
    if (test.status === 'expected' && test.expectedStatus === 'passed') return { status: 'PASS', reason: null, error: null };
    if (test.status === 'expected' && test.expectedStatus === 'failed') {
        if (failAnnotation && String(failAnnotation.description || '').startsWith(KNOWN_DEFECT_PREFIX)) {
            return { status: 'EXPECTED_FAILURE', reason: failAnnotation.description.slice(KNOWN_DEFECT_PREFIX.length).trim(), error: null };
        }
        return { status: 'UNEXPECTED', reason: `test.fail() without "${KNOWN_DEFECT_PREFIX}" annotation`, error };
    }
    if (test.expectedStatus === 'failed') return { status: 'UNEXPECTED', reason: 'known defect now passes (remove test.fail after review)', error };
    return { status: 'UNEXPECTED', reason: `failed (${last ? last.status : 'no result'})`, error };
}

// Flatten a Playwright JSON report into per-file classified results.
function classifyReport(report) {
    const byFile = new Map();
    const walk = (suite, titles) => {
        for (const spec of suite.specs || []) {
            for (const test of spec.tests || []) {
                const file = `tests/browser/specs/${path.basename(spec.file)}`;
                const name = [test.projectName, ...titles, spec.title].filter(Boolean).join(' › ');
                const c = classifyPlaywrightTest(test);
                if (!byFile.has(file)) byFile.set(file, []);
                byFile.get(file).push({ name, kind: 'test', status: c.status, reason: c.reason, error: c.error, durationMs: (test.results || []).reduce((a, r) => a + (r.duration || 0), 0) });
            }
        }
        for (const child of suite.suites || []) walk(child, child.title && !child.title.endsWith('.js') ? [...titles, child.title] : titles);
    };
    for (const s of report.suites || []) walk(s, []);
    return byFile;
}

// PIDs of processes that inherited this run's marker environment variable
// (Playwright, the static server, Chromium and its helpers), via Linux /proc.
// Any such process alive after Playwright exits has leaked.
function processesWithMarker(marker) {
    if (process.platform !== 'linux' || !fs.existsSync('/proc')) return null;
    const needle = `P4_RUN_MARKER=${marker}`;
    const pids = [];
    for (const entry of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;
        try {
            if (fs.readFileSync(`/proc/${entry}/environ`, 'latin1').split('\0').includes(needle)) pids.push(Number(entry));
        } catch {
            // exited, or not ours to read
        }
    }
    return pids.sort((a, b) => a - b);
}

function discoverSpecs() {
    if (!fs.existsSync(SPECS_DIR)) return [];
    return fs.readdirSync(SPECS_DIR).filter(f => f.endsWith('.spec.js')).sort().map(f => `tests/browser/specs/${f}`);
}

function runPlaywright(marker) {
    return new Promise(resolve => {
        const started = Date.now();
        const child = spawn(process.execPath, [CLI, 'test', '--config', CONFIG], {
            cwd: BROWSER_DIR,
            env: { ...process.env, FORCE_COLOR: '0', P4_RUN_MARKER: marker },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', c => { stdout += c; });
        child.stderr.on('data', c => { stderr += c; });
        child.on('close', code => resolve({ code, stdout, stderr, wallMs: Date.now() - started }));
    });
}

/*
 * Returns { runs: [{ file, results, problems, wallMs, exitCode, stderr }], problems, environment }
 * in the same shape runner.runFiles() produces, plus suite-level problems.
 */
async function runBrowserSuite() {
    const problems = [];
    const files = discoverSpecs();
    if (!fs.existsSync(CLI)) {
        problems.push('Playwright is not installed: run `npm ci --prefix tests/browser` and `npx --prefix tests/browser playwright install chromium` (see tests/browser/README.md)');
        return { files, runs: [], problems, environment: null };
    }
    const marker = `dtmf-p4-${process.pid}-${Date.now()}`;
    if (fs.existsSync(RESULTS)) fs.rmSync(RESULTS);
    const proc = await runPlaywright(marker);
    let report = null;
    try {
        report = JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
    } catch (error) {
        problems.push(`no Playwright JSON report (${error.message}); exit ${proc.code}; ${proc.stderr.trim().split('\n').slice(-5).join(' | ')}`);
        return { files, runs: [], problems, environment: null, stdout: proc.stdout, stderr: proc.stderr };
    }
    for (const e of report.errors || []) problems.push(`Playwright error: ${String(e.message || e.value || e).split('\n')[0]}`);

    const byFile = classifyReport(report);
    const runs = files.map(file => ({ file, results: byFile.get(file) || [], problems: [], wallMs: (byFile.get(file) || []).reduce((a, r) => a + r.durationMs, 0), exitCode: proc.code, stderr: '' }));
    for (const [file] of byFile) if (!files.includes(file)) problems.push(`results for ${file}, which is not under tests/browser/specs`);
    for (const run of runs) if (run.results.length === 0) run.problems.push('no tests reported for this spec file');

    const all = [...byFile.values()].flat();
    const stats = report.stats || {};
    const reported = (stats.expected || 0) + (stats.unexpected || 0) + (stats.flaky || 0) + (stats.skipped || 0);
    if (reported !== all.length) problems.push(`Playwright stats count ${reported} tests but ${all.length} were classified`);
    if (proc.code !== 0 && !all.some(r => r.status === 'UNEXPECTED')) problems.push(`Playwright exited with code ${proc.code} without an unexpected test result`);

    // No process started by this run may outlive it.
    const leaked = processesWithMarker(marker);
    if (leaked && leaked.length) problems.push(`processes from this run still alive after Playwright exited: ${leaked.join(', ')}`);

    const attachment = findAttachment(report, 'audio-environment.json');
    const env = attachment ? JSON.parse(attachment) : null;

    return { files, runs, problems, environment: env, wallMs: proc.wallMs, leakCheck: leaked ? `checked (/proc environ marker): ${leaked.length} leaked` : 'not available on this platform', stdout: proc.stdout };
}

function findAttachment(report, name) {
    let found = null;
    const walk = suite => {
        for (const spec of suite.specs || []) {
            for (const test of spec.tests || []) {
                for (const r of test.results || []) {
                    for (const a of r.attachments || []) {
                        if (a.name === name && a.body && !found) found = Buffer.from(a.body, 'base64').toString('utf8');
                    }
                }
            }
        }
        for (const child of suite.suites || []) walk(child);
    };
    for (const s of report.suites || []) walk(s);
    return found;
}

module.exports = { runBrowserSuite, classifyPlaywrightTest, classifyReport, discoverSpecs, GENERATED, KNOWN_DEFECT_PREFIX };
