'use strict';

/*
 * Runs node:test files one at a time per process and classifies every result.
 *
 * Classes:
 *   PASS              test passed, no todo/skip marker
 *   EXPECTED_FAILURE  test passed AND carries todo "KNOWN FAILURE: ..."; this is
 *                     how the P1 unitCase wrapper reports a knownFailure SPEC
 *                     test whose body failed as expected (tests/unit/_helpers.js)
 *   UNEXPECTED        anything else: a failing test (including a failing todo,
 *                     which node:test itself does not count as a failure), a
 *                     skipped test, a todo without the KNOWN FAILURE marker, a
 *                     file that fails to load, a cancelled test, a nonzero exit
 *                     from the test process with no failing test, or no tests.
 *
 * Each file runs in its own `node --test` process because the P1 wrapper
 * defines tests from tests/unit/_helpers.js, so node:test reports that file,
 * not the test file, as the location of every unitCase test.
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPORTER = pathToFileURL(path.join(__dirname, 'reporter.mjs')).href;
const KNOWN_FAILURE_PREFIX = 'KNOWN FAILURE:';

function runNodeTest(file, cwd) {
    return new Promise(resolve => {
        const started = process.hrtime.bigint();
        const child = spawn(process.execPath, ['--test', `--test-reporter=${REPORTER}`, '--test-reporter-destination=stdout', file], {
            cwd,
            env: { ...process.env, NODE_TEST_CONTEXT: undefined },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('close', (code, signal) => resolve({
            code, signal, stdout, stderr, wallMs: Number(process.hrtime.bigint() - started) / 1e6
        }));
    });
}

function classify(record) {
    if (record.kind === 'suite') {
        return record.event === 'fail' ? { status: 'UNEXPECTED', reason: 'suite or hook failed' } : null;
    }
    if (record.event === 'fail') {
        return { status: 'UNEXPECTED', reason: record.todo !== null ? 'failed (marked todo)' : 'failed' };
    }
    if (record.skip !== null) return { status: 'UNEXPECTED', reason: `skipped: ${record.skip === true ? '' : record.skip}`.trim() };
    if (record.todo !== null) {
        if (typeof record.todo === 'string' && record.todo.startsWith(KNOWN_FAILURE_PREFIX)) {
            return { status: 'EXPECTED_FAILURE', reason: record.todo.slice(KNOWN_FAILURE_PREFIX.length).trim() };
        }
        return { status: 'UNEXPECTED', reason: `todo without "${KNOWN_FAILURE_PREFIX}" marker` };
    }
    return { status: 'PASS', reason: null };
}

// Run one test file and return its classified results.
async function runTestFile(file, cwd) {
    const proc = await runNodeTest(file, cwd);
    const results = [];
    const problems = [];
    let summary = null;
    let fileLevel = null;

    for (const line of proc.stdout.split('\n')) {
        if (!line.trim()) continue;
        let record;
        try {
            record = JSON.parse(line);
        } catch {
            problems.push(`unparseable reporter line: ${line.slice(0, 120)}`);
            continue;
        }
        if (record.event === 'summary') {
            summary = record;
            continue;
        }
        // node:test reports a file that defines no tests, or fails to load, as one
        // test named after the file. Never count that as a real test result.
        if (record.kind === 'test' && record.nesting === 0 && record.name === file) {
            fileLevel = record;
            continue;
        }
        const c = classify(record);
        if (c) results.push({ name: record.name, kind: record.kind, nesting: record.nesting, status: c.status, reason: c.reason, error: record.error, durationMs: record.durationMs });
    }

    if (fileLevel) {
        results.push({
            name: `${file} (file)`, kind: 'test', nesting: 0, status: 'UNEXPECTED',
            reason: fileLevel.event === 'fail' ? 'test file failed to load or run' : 'test file defined no tests',
            error: fileLevel.error, durationMs: fileLevel.durationMs
        });
    }
    const tests = results.filter(r => r.kind === 'test');
    if (!summary) problems.push('no test summary reported (process crashed or reporter failed)');
    else {
        const counts = summary.counts;
        if (counts.cancelled > 0) problems.push(`${counts.cancelled} test(s) cancelled`);
        if (counts.tests !== tests.length) {
            problems.push(`node:test counted ${counts.tests} tests but ${tests.length} test results were classified`);
        }
    }
    for (const r of results) if (r.kind !== 'test') problems.push(`${r.kind} "${r.name}": ${r.reason}${r.error ? `: ${r.error}` : ''}`);
    if (tests.length === 0) problems.push('no tests reported');
    const unexpectedCount = results.filter(r => r.status === 'UNEXPECTED').length;
    if (proc.code !== 0 && unexpectedCount === 0) problems.push(`test process exited with code ${proc.code}${proc.signal ? ` (signal ${proc.signal})` : ''} without a failing test`);

    return {
        file,
        exitCode: proc.code,
        wallMs: proc.wallMs,
        results: tests,
        problems,
        stderr: proc.stderr.trim()
    };
}

// Run files with a small worker pool; results come back in the order given.
async function runFiles(files, cwd, concurrency) {
    const out = new Array(files.length);
    let next = 0;
    async function worker() {
        while (next < files.length) {
            const i = next++;
            out[i] = await runTestFile(files[i], cwd);
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
    return out;
}

/*
 * Compare classified results with the committed inventory for one suite.
 * inventory: { "<file>": { "<test name>": "PASS" | "EXPECTED_FAILURE" } }
 * Returns a list of human-readable inventory issues (empty = consistent).
 */
function compareInventory(fileRuns, inventory, discoveredFiles) {
    const issues = [];
    const inventoryFiles = Object.keys(inventory).sort();
    for (const f of discoveredFiles) if (!inventory[f]) issues.push(`${f}: test file exists but is not in the inventory`);
    for (const f of inventoryFiles) if (!discoveredFiles.includes(f)) issues.push(`${f}: listed in the inventory but missing on disk`);

    for (const run of fileRuns) {
        const expected = inventory[run.file];
        if (!expected) continue;
        const seen = new Map();
        for (const r of run.results) {
            if (seen.has(r.name)) issues.push(`${run.file}: duplicate test name "${r.name}"`);
            seen.set(r.name, r.status);
        }
        for (const [name, status] of Object.entries(expected)) {
            if (!seen.has(name)) issues.push(`${run.file}: missing test "${name}"`);
            else if (seen.get(name) !== status && seen.get(name) !== 'UNEXPECTED') {
                issues.push(`${run.file}: "${name}" is ${seen.get(name)}, inventory says ${status}`);
            }
        }
        for (const name of seen.keys()) if (!(name in expected)) issues.push(`${run.file}: test "${name}" is not in the inventory`);
    }
    return issues;
}

module.exports = { runTestFile, runFiles, classify, compareInventory, KNOWN_FAILURE_PREFIX };
