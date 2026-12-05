#!/usr/bin/env node
'use strict';

/*
 * Unified regression run for the DTMF Signal Lab (P3).
 *
 *   node tests/run-all.js [--suite ID ...] [--json FILE] [--concurrency N]
 *   node tests/run-all.js --write-inventory      (deliberate; see tests/README.md)
 *
 * Suites, in order:
 *   P3-selfcheck  the classifier is run on fixture files with known outcomes
 *   P0            tests/harness/test/*.test.js
 *   P1            tests/unit/*.test.js
 *   P2            tests/integration/*.test.js
 *   P2-baseline   committed baseline integrity + reproduction (read-only)
 * plus a final check that no application, test or baseline file changed.
 *
 * Every suite runs even if an earlier one fails. Exit code 0 only when every
 * selected suite has no unexpected failure, no inventory issue and no failed
 * check. Expected failures (registered known-failing SPEC tests) are reported
 * separately and are never counted as passes.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runFiles, compareInventory } = require('./regression/runner');
const { snapshot, diffSnapshots, ROOT } = require('./regression/baseline-check');

const INVENTORY_FILE = path.join(__dirname, 'regression', 'inventory.json');
const GHA = process.env.GITHUB_ACTIONS === 'true';

const SUITES = [
    { id: 'P3-selfcheck', title: 'P3 runner self-check', type: 'selfcheck' },
    { id: 'P0', title: 'P0 harness', type: 'tests', dir: 'tests/harness/test' },
    { id: 'P1', title: 'P1 unit', type: 'tests', dir: 'tests/unit' },
    { id: 'P2', title: 'P2 integration', type: 'tests', dir: 'tests/integration' },
    { id: 'P2-baseline', title: 'P2 baseline integrity', type: 'baseline' }
];

// Files that must not change while the pipeline runs.
const PROTECTED = ['index.html', 'css', 'js', 'tests/harness', 'tests/unit', 'tests/integration'];

// ---------------------------------------------------------------- arguments
function parseArgs(argv) {
    const args = { suites: [], json: null, concurrency: Math.max(1, Math.min(4, os.cpus().length)), writeInventory: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--suite') args.suites.push(argv[++i]);
        else if (a === '--json') args.json = argv[++i];
        else if (a === '--concurrency') args.concurrency = Number(argv[++i]);
        else if (a === '--write-inventory') args.writeInventory = true;
        else if (a === '--help' || a === '-h') {
            process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n/, '').replace(/^ \* ?/gm, '') + '\n');
            process.exit(0);
        } else throw new Error(`Unknown argument ${a}`);
    }
    for (const s of args.suites) if (!SUITES.some(x => x.id === s)) throw new Error(`Unknown suite ${s}; known: ${SUITES.map(x => x.id).join(', ')}`);
    if (!Number.isInteger(args.concurrency) || args.concurrency < 1) throw new Error('--concurrency must be a positive integer');
    return args;
}

// ---------------------------------------------------------------- output
const out = text => process.stdout.write(`${text}\n`);
const group = title => out(GHA ? `::group::${title}` : `\n=== ${title} ===`);
const endGroup = () => { if (GHA) out('::endgroup::'); };
const ghaEscape = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const annotate = (title, message) => { if (GHA) out(`::error title=${ghaEscape(title).replace(/[:,]/g, ' ')}::${ghaEscape(message)}`); };

function discover(dir) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs).filter(f => f.endsWith('.test.js')).sort().map(f => `${dir}/${f}`);
}

function loadInventory() {
    if (!fs.existsSync(INVENTORY_FILE)) return null;
    return JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8'));
}

function protectedSnapshot() {
    const snap = {};
    for (const p of PROTECTED) {
        const abs = path.join(ROOT, p);
        if (!fs.existsSync(abs)) continue;
        if (fs.statSync(abs).isDirectory()) {
            for (const [k, v] of Object.entries(snapshot(abs))) snap[`${p}/${k}`] = v;
        } else {
            for (const [k, v] of Object.entries(snapshot(path.dirname(abs)))) if (k === path.basename(abs)) snap[p] = v;
        }
    }
    return snap;
}

// ---------------------------------------------------------------- suites
function tally(results) {
    return {
        tests: results.length,
        pass: results.filter(r => r.status === 'PASS').length,
        expectedFailures: results.filter(r => r.status === 'EXPECTED_FAILURE').length,
        unexpected: results.filter(r => r.status === 'UNEXPECTED').length
    };
}

async function runTestSuite(suite, inventory, concurrency) {
    const files = discover(suite.dir);
    const runs = await runFiles(files, ROOT, concurrency);
    const results = runs.flatMap(r => r.results.map(t => ({ ...t, file: r.file })));
    const problems = runs.flatMap(r => r.problems.map(p => `${r.file}: ${p}`));
    const suiteInventory = inventory && inventory.suites && inventory.suites[suite.id];
    const inventoryIssues = suiteInventory ? compareInventory(runs, suiteInventory, files)
        : [`no inventory for suite ${suite.id} in ${path.relative(ROOT, INVENTORY_FILE)}`];
    if (files.length === 0) problems.push(`no test files found in ${suite.dir}`);
    const counts = tally(results);
    const ok = counts.unexpected === 0 && problems.length === 0 && inventoryIssues.length === 0;
    return { suite, ok, files, runs, results, counts, problems, inventoryIssues };
}

// The classifier must label fixture files exactly as expected, and the
// inventory comparison must flag every kind of drift.
async function runSelfCheck(concurrency) {
    const fx = 'tests/regression/fixtures';
    const expected = {
        [`${fx}/expected.fixture.js`]: {
            'FX-01 [CHAR] passing characterisation test': 'PASS',
            'FX-02 [SPEC] known failure that still fails': 'EXPECTED_FAILURE'
        },
        [`${fx}/unexpected.fixture.js`]: {
            'FX-10 plain failing test': 'UNEXPECTED',
            'FX-11 [SPEC] known failure that now passes': 'UNEXPECTED',
            'FX-12 skipped test': 'UNEXPECTED',
            'FX-13 failing todo test': 'UNEXPECTED',
            'FX-14 passing todo without KNOWN FAILURE marker': 'UNEXPECTED'
        },
        [`${fx}/crash.fixture.js`]: { [`${fx}/crash.fixture.js (file)`]: 'UNEXPECTED' },
        [`${fx}/empty.fixture.js`]: { [`${fx}/empty.fixture.js (file)`]: 'UNEXPECTED' }
    };
    const files = Object.keys(expected);
    const runs = await runFiles(files, ROOT, concurrency);
    const checks = [];
    for (const run of runs) {
        const got = Object.fromEntries(run.results.map(r => [r.name, r.status]));
        const same = JSON.stringify(got, Object.keys(got).sort()) === JSON.stringify(expected[run.file], Object.keys(expected[run.file]).sort()) &&
            Object.keys(got).length === Object.keys(expected[run.file]).length;
        checks.push({ name: `classify ${path.basename(run.file)}`, ok: same && run.problems.length === 0, detail: same ? Object.values(got).join(', ') : `got ${JSON.stringify(got)}; problems ${run.problems.join('; ')}` });
    }
    const expectedRun = runs.find(r => r.file.endsWith('expected.fixture.js'));
    checks.push({ name: 'unexpected-failure fixtures give nonzero test-process exit', ok: runs.filter(r => r.file !== expectedRun.file && !r.file.endsWith('empty.fixture.js')).every(r => r.exitCode !== 0), detail: runs.map(r => `${path.basename(r.file)}=${r.exitCode}`).join(', ') });

    // Inventory drift detection on synthetic data.
    const inv = { 'a.test.js': { T1: 'PASS', T2: 'EXPECTED_FAILURE', T3: 'PASS' }, 'gone.test.js': { G: 'PASS' } };
    const fake = [{ file: 'a.test.js', results: [{ name: 'T1', status: 'PASS' }, { name: 'T2', status: 'PASS' }, { name: 'T4', status: 'PASS' }] },
        { file: 'new.test.js', results: [] }];
    const issues = compareInventory(fake, inv, ['a.test.js', 'new.test.js']);
    const want = ['new.test.js: test file exists but is not in the inventory', 'gone.test.js: listed in the inventory but missing on disk',
        'a.test.js: "T2" is PASS, inventory says EXPECTED_FAILURE', 'a.test.js: missing test "T3"', 'a.test.js: test "T4" is not in the inventory'];
    checks.push({ name: 'inventory drift detected (new/missing file, missing/new test, reclassification)', ok: JSON.stringify(issues) === JSON.stringify(want), detail: issues.length + ' issues' });

    return { suite: SUITES[0], ok: checks.every(c => c.ok), checks, counts: { checks: checks.length, passed: checks.filter(c => c.ok).length } };
}

async function runBaselineSuite() {
    const { checkBaseline } = require('./regression/baseline-check');
    const r = await checkBaseline();
    return { suite: SUITES[4], ok: r.checks.length > 0 && r.checks.every(c => c.ok), checks: r.checks, baselineDir: r.baselineDir, timing: r.timing,
        counts: { checks: r.checks.length, passed: r.checks.filter(c => c.ok).length } };
}

// ---------------------------------------------------------------- reporting
function printTestSuiteDetail(s) {
    for (const run of s.runs) {
        const c = tally(run.results);
        out(`  ${path.relative(s.suite.dir, run.file).padEnd(36)} ${String(c.tests).padStart(3)} tests  ${String(c.pass).padStart(3)} pass  ${String(c.expectedFailures).padStart(2)} expected-fail  ${String(c.unexpected).padStart(2)} unexpected  (${(run.wallMs / 1000).toFixed(1)} s)`);
    }
    const xf = s.results.filter(r => r.status === 'EXPECTED_FAILURE');
    if (xf.length) {
        out('  Expected failures (known defects, NOT passes):');
        for (const r of xf) out(`    XFAIL  ${r.name}`);
    }
    const bad = s.results.filter(r => r.status === 'UNEXPECTED');
    for (const r of bad) {
        out(`    FAIL   ${r.name}  [${r.file}]  ${r.reason}${r.error ? `\n           ${r.error.replace(/\n/g, '\n           ')}` : ''}`);
        annotate(`${s.suite.title}: unexpected failure`, `${r.file}: ${r.name}: ${r.reason}${r.error ? ` - ${r.error}` : ''}`);
    }
    for (const p of s.problems) { out(`    PROBLEM ${p}`); annotate(`${s.suite.title}: problem`, p); }
    for (const i of s.inventoryIssues) { out(`    INVENTORY ${i}`); annotate(`${s.suite.title}: inventory`, i); }
    for (const run of s.runs) {
        if (run.results.some(r => r.status === 'UNEXPECTED') || run.problems.length) {
            if (run.stderr) out(`    stderr of ${run.file}:\n      ${run.stderr.split('\n').slice(0, 20).join('\n      ')}`);
        }
    }
}

function printChecks(s) {
    for (const c of s.checks) {
        out(`  ${c.ok ? 'OK  ' : 'FAIL'}  ${c.name}${c.detail ? ` - ${c.detail}` : ''}`);
        if (!c.ok) annotate(`${s.suite.title}: check failed`, `${c.name}: ${c.detail}`);
    }
}

function summaryRows(results) {
    const rows = [];
    for (const s of results) {
        if (s.suite.type === 'tests') {
            rows.push([s.suite.title, s.files.length, s.counts.tests, s.counts.pass, s.counts.expectedFailures, s.counts.unexpected, s.inventoryIssues.length + s.problems.length, s.ok ? 'PASS' : 'FAIL']);
        } else {
            rows.push([s.suite.title, '-', `${s.counts.checks} checks`, s.counts.passed, '-', s.counts.checks - s.counts.passed, '-', s.ok ? 'PASS' : 'FAIL']);
        }
    }
    return rows;
}

const HEAD = ['Suite', 'Files', 'Tests', 'Pass', 'Expected fail', 'Unexpected', 'Inventory/problems', 'Result'];

function printTable(rows) {
    const all = [HEAD, ...rows].map(r => r.map(String));
    const w = HEAD.map((_, i) => Math.max(...all.map(r => r[i].length)));
    const line = r => r.map((c, i) => (i === 0 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ');
    out(line(all[0]));
    out(w.map(n => '-'.repeat(n)).join('  '));
    for (const r of all.slice(1)) out(line(r));
}

function markdown(rows, overall, totals, integrity, partial) {
    const lines = [`## DTMF regression: ${overall ? 'PASS' : 'FAIL'}${partial ? ' (partial run)' : ''}`, '',
        `| ${HEAD.join(' | ')} |`, `|${HEAD.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`), '',
        `Tests P0-P2: **${totals.tests}** total, **${totals.pass}** passed, **${totals.expectedFailures}** expected failures (known defects, not passes), **${totals.unexpected}** unexpected failures.`,
        '', `Protected files unchanged: **${integrity.ok ? 'yes' : 'NO'}**`];
    return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------- inventory writing
async function writeInventory(concurrency) {
    const suites = {};
    for (const suite of SUITES.filter(s => s.type === 'tests')) {
        const files = discover(suite.dir);
        const runs = await runFiles(files, ROOT, concurrency);
        const bad = runs.flatMap(r => [...r.problems, ...r.results.filter(t => t.status === 'UNEXPECTED').map(t => `${t.name}: ${t.reason}`)].map(x => `${r.file}: ${x}`));
        if (bad.length) throw new Error(`refusing to write an inventory while there are unexpected results:\n  ${bad.join('\n  ')}`);
        suites[suite.id] = Object.fromEntries(runs.map(r => [r.file, Object.fromEntries(r.results.map(t => [t.name, t.status]))]));
        const c = tally(runs.flatMap(r => r.results));
        out(`${suite.id}: ${files.length} files, ${c.tests} tests, ${c.pass} pass, ${c.expectedFailures} expected failures`);
    }
    const previous = loadInventory();
    const doc = {
        description: 'Registered tests and their expected classification. PASS or EXPECTED_FAILURE (a knownFailure SPEC test that fails as documented). ' +
            'Any difference from this file fails tests/run-all.js. Update only deliberately with --write-inventory and review the diff.',
        suites
    };
    fs.writeFileSync(INVENTORY_FILE, JSON.stringify(doc, null, 2) + '\n');
    out(`wrote ${path.relative(ROOT, INVENTORY_FILE)}${previous ? ' (replaced previous inventory: review with git diff)' : ''}`);
}

// ---------------------------------------------------------------- main
async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.writeInventory) {
        await writeInventory(args.concurrency);
        return;
    }
    const selected = args.suites.length ? SUITES.filter(s => args.suites.includes(s.id)) : SUITES;
    const partial = selected.length !== SUITES.length;
    const started = Date.now();
    const before = protectedSnapshot();
    const inventory = loadInventory();

    out(`DTMF Signal Lab regression run: Node ${process.version} on ${os.platform()} ${os.arch()}, ${os.cpus().length} CPUs${partial ? `, suites: ${selected.map(s => s.id).join(', ')}` : ''}`);

    const results = [];
    for (const suite of selected) {
        group(suite.title);
        const t0 = Date.now();
        let r;
        try {
            if (suite.type === 'selfcheck') r = await runSelfCheck(args.concurrency);
            else if (suite.type === 'tests') r = await runTestSuite(suite, inventory, args.concurrency);
            else r = await runBaselineSuite();
        } catch (error) {
            r = { suite, ok: false, checks: [{ name: 'suite runner', ok: false, detail: error.stack.split('\n').slice(0, 4).join(' | ') }], counts: { checks: 1, passed: 0 } };
        }
        r.wallSeconds = (Date.now() - t0) / 1000;
        if (suite.type === 'tests' && r.runs) printTestSuiteDetail(r);
        else printChecks(r);
        out(`  ${suite.title}: ${r.ok ? 'PASS' : 'FAIL'} (${r.wallSeconds.toFixed(1)} s)`);
        endGroup();
        results.push(r);
    }

    const changes = diffSnapshots(before, protectedSnapshot());
    const integrity = { ok: changes.length === 0, changes, files: Object.keys(before).length };

    const testSuites = results.filter(r => r.suite.type === 'tests' && r.counts.tests !== undefined);
    const totals = testSuites.reduce((a, s) => ({
        tests: a.tests + s.counts.tests, pass: a.pass + s.counts.pass,
        expectedFailures: a.expectedFailures + s.counts.expectedFailures, unexpected: a.unexpected + s.counts.unexpected
    }), { tests: 0, pass: 0, expectedFailures: 0, unexpected: 0 });
    const overall = results.every(r => r.ok) && integrity.ok;
    const rows = summaryRows(results);

    out('\n=== Regression summary ===');
    printTable(rows);
    out('');
    out(`Tests (P0-P2): ${totals.tests} total | ${totals.pass} passed | ${totals.expectedFailures} expected failures (known defects, not passes) | ${totals.unexpected} unexpected failures`);
    const baseline = results.find(r => r.suite.id === 'P2-baseline');
    out(`Baseline verification: ${baseline ? `${baseline.ok ? 'PASS' : 'FAIL'} (${baseline.counts.passed}/${baseline.counts.checks} checks, ${baseline.baselineDir || 'n/a'})` : 'not run'}`);
    out(`Protected files unchanged: ${integrity.ok ? `yes (${integrity.files} files)` : `NO: ${changes.join('; ')}`}`);
    if (!integrity.ok) annotate('Workspace integrity', `files changed during the run: ${changes.join('; ')}`);
    out(`Overall: ${overall ? 'PASS' : 'FAIL'}${partial ? ' (partial run: not all suites selected)' : ''}  [${((Date.now() - started) / 1000).toFixed(1)} s]`);

    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(rows, overall, totals, integrity, partial));

    if (args.json) {
        const json = {
            schema: 'dtmf-regression-report/1',
            overall: overall ? 'PASS' : 'FAIL',
            partial,
            // Everything under `deterministic` must be identical between runs on the same code.
            deterministic: {
                totals,
                suites: results.map(r => ({
                    id: r.suite.id, ok: r.ok, counts: r.counts,
                    tests: r.results ? r.results.map(t => ({ file: t.file, name: t.name, status: t.status, reason: t.reason })) : undefined,
                    checks: r.checks ? r.checks.map(c => ({ name: c.name, ok: c.ok, detail: c.detail })) : undefined,
                    problems: r.problems, inventoryIssues: r.inventoryIssues
                })),
                protectedFilesUnchanged: integrity.ok,
                protectedFileChanges: changes
            },
            // Wall-clock values vary between runs and machines; never compare them.
            timing: {
                node: process.version, platform: `${os.platform()} ${os.arch()}`, cpu: os.cpus()[0] && os.cpus()[0].model,
                totalSeconds: (Date.now() - started) / 1000,
                suites: results.map(r => ({ id: r.suite.id, wallSeconds: r.wallSeconds, files: r.runs ? r.runs.map(x => ({ file: x.file, wallMs: Math.round(x.wallMs) })) : undefined, ...(r.timing || {}) }))
            }
        };
        fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
        fs.writeFileSync(args.json, JSON.stringify(json, null, 2) + '\n');
        out(`JSON report: ${args.json}`);
    }

    process.exitCode = overall ? 0 : 1;
}

main().catch(error => {
    process.stderr.write(`${error.stack}\n`);
    process.exitCode = 2;
});
