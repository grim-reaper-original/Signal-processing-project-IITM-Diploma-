'use strict';

/*
 * P2 baseline equivalence: current baseline vs the immutable original.
 *
 * The P2 baseline directory is keyed by the application code hash, so any
 * change to js/dsp.js, encoder.js, decoder.js or noise.js needs a new
 * baseline directory (tests/integration/generate-baseline.js). That alone
 * proves only that the new code reproduces itself. This check proves that the
 * new baseline is EQUIVALENT to the original one recorded before the P5
 * refactoring (tests/regression/reference-baseline.json pins its directory and
 * the SHA-256 of all 28 files).
 *
 * Every JSON value of every file is compared exactly (numbers with Object.is:
 * one ulp or -0 vs 0 is a difference). The ONLY values allowed to differ are
 * listed in IGNORED below, each with its reason; the structure (keys and JSON
 * types) must be identical everywhere, ignored fields included.
 *
 * Read-only: neither baseline directory is written.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadApp } = require('../harness/load-app');
const { EXPERIMENTS } = require('../integration/lib/index');
const { snapshot, diffSnapshots, baselineDirFor, ROOT } = require('./baseline-check');

const REFERENCE_FILE = path.join(__dirname, 'reference-baseline.json');

/*
 * The documented exclusions. A path is written with "." between keys; an
 * array element is "[id=X]" when it has a string id, "[path=X]" when it has a
 * string path, otherwise "[N]". "*" matches one whole key or one element label.
 *
 * scope: which files the rule applies to
 *   all            every file (26 experiments, requirements.json, index.json)
 *   timing         experiments the registry marks deterministic: false
 *                  (the rule is also void unless the file itself says so)
 *   requirements   requirements.json
 *   index          index.json
 */
const IGNORED = Object.freeze([
    // 1. Production-code identity: necessarily changes with any code edit.
    { scope: 'all', path: 'manifest.code.codeHash', category: 'code identity', reason: 'SHA-256 over the sandbox scripts; changes with any byte of js/dsp.js, encoder.js, decoder.js or noise.js' },
    { scope: 'all', path: 'manifest.code.files.*.sha256', category: 'code identity', reason: 'SHA-256 of each sandbox script (file paths are still compared)' },
    { scope: 'all', path: 'manifest.code.files.*.bytes', category: 'code identity', reason: 'size of each sandbox script in bytes (file paths are still compared)' },
    { scope: 'index', path: 'applicationFiles.*.sha256', category: 'code identity', reason: 'SHA-256 of each of the 8 application files (paths still compared)' },
    { scope: 'index', path: 'applicationFiles.*.bytes', category: 'code identity', reason: 'size of each application file (paths still compared)' },
    { scope: 'index', path: 'sandboxScripts.*.sha256', category: 'code identity', reason: 'SHA-256 of each sandbox script (paths still compared)' },
    { scope: 'index', path: 'sandboxScripts.*.bytes', category: 'code identity', reason: 'size of each sandbox script (paths still compared)' },
    // 2. Timestamps.
    { scope: 'all', path: 'manifest.createdAt', category: 'timestamp', reason: 'generation time of the file' },
    // 3. Non-deterministic timing (wall clock; machine and load dependent).
    { scope: 'index', path: 'experiments.*.wallSeconds', category: 'timing', reason: 'wall time the generator spent on each experiment' },
    { scope: 'timing', path: 'metrics.measured.decode.medianMs', category: 'timing', reason: 'performance.processing-time: median decode time' },
    { scope: 'timing', path: 'metrics.measured.decode.p95Ms', category: 'timing', reason: 'performance.processing-time: 95th percentile decode time' },
    { scope: 'timing', path: 'metrics.measured.decode.realTimeFactor', category: 'timing', reason: 'performance.processing-time: decode time / audio time' },
    { scope: 'timing', path: 'metrics.measured.decodeAudioFile.medianMs', category: 'timing', reason: 'performance.processing-time: median decodeAudioFile time' },
    { scope: 'timing', path: 'metrics.measured.decodeAudioFile.realTimeFactor', category: 'timing', reason: 'performance.processing-time: decodeAudioFile time / audio time' },
    { scope: 'timing', path: 'metrics.measured.resample48kTo8k.medianMs', category: 'timing', reason: 'performance.processing-time: median resampling time' },
    { scope: 'timing', path: 'metrics.measured.resample48kTo8k.realTimeFactor', category: 'timing', reason: 'performance.processing-time: resampling time / audio time' },
    { scope: 'timing', path: 'metrics.measured.validateFrame.microsecondsPerFrame', category: 'timing', reason: 'performance.processing-time: time per validateDTMFFrame call' },
    { scope: 'requirements', path: 'requirements.[id=REQ-SP-realtime].measured.decode', category: 'timing', reason: 'copy of the decode real-time factor (REQ-SP-realtime is marked deterministic: false)' },
    { scope: 'requirements', path: 'requirements.[id=REQ-SP-realtime].measured.decodeAudioFile', category: 'timing', reason: 'copy of the decodeAudioFile real-time factor' },
    { scope: 'requirements', path: 'requirements.[id=REQ-SP-realtime].status', category: 'timing', reason: 'met / not met computed only from the two real-time factors above' },
    { scope: 'index', path: 'requirementSummary.[id=REQ-SP-realtime].status', category: 'timing', reason: 'copy of the REQ-SP-realtime status' }
]);

// The rule's path as segments; "[id=X]" is written as its own segment.
const ruleSegments = rule => rule.path.split('.');

function elementLabel(value, index) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (typeof value.id === 'string') return `[id=${value.id}]`;
        if (typeof value.path === 'string') return `[path=${value.path}]`;
    }
    return `[${index}]`;
}

function jsonType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
}

function ruleMatches(rule, segments) {
    const pattern = ruleSegments(rule);
    return pattern.length === segments.length && pattern.every((p, i) => p === '*' || p === segments[i]);
}

function fileScopes(fileName, registryEntry, doc) {
    const scopes = ['all'];
    if (fileName === 'requirements.json') scopes.push('requirements');
    else if (fileName === 'index.json') scopes.push('index');
    else if (registryEntry && registryEntry.deterministic === false && doc && doc.metrics && doc.metrics.deterministic === false) scopes.push('timing');
    return scopes;
}

/*
 * Compare two parsed JSON documents. Returns
 *   { differences: [{ path, kind, reference, candidate }], ignored: [{ path, rule, differs }] }
 * kind: 'value' (deterministic value differs), 'structure' (key missing/extra,
 * type or array length differs).
 */
function compareDocuments(reference, candidate, scopes, rules = IGNORED) {
    const active = rules.filter(r => scopes.includes(r.scope));
    const differences = [];
    const ignored = [];
    const walk = (a, b, segments) => {
        const p = segments.join('.');
        const ta = jsonType(a);
        const tb = jsonType(b);
        if (ta !== tb) {
            differences.push({ path: p, kind: 'structure', reference: summarise(a), candidate: summarise(b) });
            return;
        }
        if (ta === 'array') {
            if (a.length !== b.length) differences.push({ path: p, kind: 'structure', reference: `array(${a.length})`, candidate: `array(${b.length})` });
            for (let i = 0; i < Math.min(a.length, b.length); i++) {
                const la = elementLabel(a[i], i);
                const lb = elementLabel(b[i], i);
                if (la !== lb) differences.push({ path: `${p}.${la}`, kind: 'value', reference: la, candidate: lb });
                walk(a[i], b[i], [...segments, la]);
            }
            return;
        }
        if (ta === 'object') {
            const keysA = Object.keys(a).sort();
            const keysB = Object.keys(b).sort();
            for (const k of keysA) if (!(k in b)) differences.push({ path: [...segments, k].join('.'), kind: 'structure', reference: 'present', candidate: 'missing' });
            for (const k of keysB) if (!(k in a)) differences.push({ path: [...segments, k].join('.'), kind: 'structure', reference: 'missing', candidate: 'present' });
            for (const k of keysA) if (k in b) walk(a[k], b[k], [...segments, k]);
            return;
        }
        const rule = active.find(r => ruleMatches(r, segments));
        if (rule) {
            ignored.push({ path: p, rule: rule.path, category: rule.category, differs: !Object.is(a, b) });
            return;
        }
        if (!Object.is(a, b)) differences.push({ path: p, kind: 'value', reference: summarise(a), candidate: summarise(b) });
    };
    walk(reference, candidate, []);
    return { differences, ignored };
}

function summarise(value) {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The comparator must flag the smallest possible change and must not hide
// anything outside the documented rules. Runs on the reference data in memory.
function selfTest(referenceDocs) {
    const failures = [];
    const clone = v => JSON.parse(JSON.stringify(v));
    const nextUp = x => {
        const b = new Float64Array([x]);
        const u = new BigInt64Array(b.buffer);
        u[0] += x >= 0 ? 1n : -1n;
        return b[0];
    };
    const expectDiff = (label, doc, mutate, scopes, wantKind) => {
        const m = clone(doc);
        mutate(m);
        const r = compareDocuments(doc, m, scopes);
        if (!r.differences.some(d => d.kind === wantKind)) failures.push(`${label}: not detected`);
    };
    const expectSame = (label, doc, mutate, scopes) => {
        const m = clone(doc);
        mutate(m);
        const r = compareDocuments(doc, m, scopes);
        if (r.differences.length) failures.push(`${label}: reported ${r.differences[0].path}`);
    };
    const exp = referenceDocs['noise.snr-sweep.json'] || referenceDocs[Object.keys(referenceDocs).find(f => f !== 'index.json' && f !== 'requirements.json')];
    const firstNumber = (obj, prefix = []) => {
        for (const [k, v] of Object.entries(obj)) {
            if (typeof v === 'number' && !Number.isInteger(v)) return [...prefix, k];
            if (v && typeof v === 'object') { const f = firstNumber(v, [...prefix, k]); if (f) return f; }
        }
        return null;
    };
    const numPath = firstNumber(exp.metrics.measured, ['metrics', 'measured']);
    const at = (obj, segs) => segs.slice(0, -1).reduce((o, k) => o[k], obj);
    expectDiff('one-ulp change of a measured value', exp, m => { const o = at(m, numPath); const k = numPath[numPath.length - 1]; o[k] = nextUp(o[k]); }, ['all'], 'value');
    expectDiff('changed parameter', exp, m => {
        const k = Object.keys(m.manifest.params).find(key => ['number', 'string', 'boolean'].includes(typeof m.manifest.params[key]));
        const v = m.manifest.params[k];
        m.manifest.params[k] = typeof v === 'number' ? v + 1 : typeof v === 'string' ? `${v}x` : !v;
    }, ['all'], 'value');
    expectDiff('changed seed', exp, m => { m.manifest.seed.rootSeed += 1; }, ['all'], 'value');
    expectDiff('extra measured field', exp, m => { m.metrics.measured.extra = 1; }, ['all'], 'structure');
    expectDiff('changed environment', exp, m => { m.manifest.environment.node = 'v0.0.0'; }, ['all'], 'value');
    expectDiff('changed code file path', exp, m => { m.manifest.code.files[0].path = 'js/other.js'; }, ['all'], 'value');
    expectSame('changed timestamp and code hashes', exp, m => { m.manifest.createdAt = '2000-01-01T00:00:00.000Z'; m.manifest.code.codeHash = '0'.repeat(64); m.manifest.code.files.forEach(f => { f.sha256 = '0'.repeat(64); f.bytes += 1; }); }, ['all']);
    const perf = referenceDocs['performance.processing-time.json'];
    expectSame('changed timing fields of the timing experiment', perf, m => { m.metrics.measured.decode.medianMs += 1; m.metrics.measured.validateFrame.microsecondsPerFrame *= 2; }, ['all', 'timing']);
    expectDiff('timing rule not applied to a deterministic field of the timing experiment', perf, m => { m.metrics.measured.decode.decodedCorrectly = !m.metrics.measured.decode.decodedCorrectly; }, ['all', 'timing'], 'value');
    expectDiff('timing rule not applied outside its scope', perf, m => { m.metrics.measured.decode.medianMs += 1; }, ['all'], 'value');
    const req = referenceDocs['requirements.json'];
    expectDiff('changed deterministic requirement status', req, m => { const r = m.requirements.find(x => x.deterministic); r.status = r.status === 'met' ? 'not met' : 'met'; }, ['all', 'requirements'], 'value');
    expectSame('changed REQ-SP-realtime timing values', req, m => { const r = m.requirements.find(x => x.id === 'REQ-SP-realtime'); r.measured.decode *= 3; r.status = 'not met'; }, ['all', 'requirements']);
    return failures;
}

// Returns { referenceDir, candidateDir, checks: [{ name, ok, detail }], ignoredSummary }.
function checkEquivalence({ rules = IGNORED } = {}) {
    const checks = [];
    const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    const reference = JSON.parse(fs.readFileSync(REFERENCE_FILE, 'utf8'));
    const refDir = path.join(ROOT, reference.directory);
    const refRel = path.relative(ROOT, refDir);
    const beforeRef = snapshot(refDir);

    // 1. Reference byte integrity against the pinned SHA-256 values.
    const pinned = reference.files;
    const integrity = [];
    for (const [f, h] of Object.entries(pinned)) {
        if (!(f in beforeRef)) integrity.push(`${f} missing`);
        else if (beforeRef[f] !== h) integrity.push(`${f} modified (${beforeRef[f].slice(0, 12)} != pinned ${h.slice(0, 12)})`);
    }
    for (const f of Object.keys(beforeRef)) if (!(f in pinned)) integrity.push(`${f} not in the pinned reference`);
    add('original baseline byte-identical to the pinned reference', integrity.length === 0,
        integrity.length ? integrity.join('; ') : `${refRel}: ${Object.keys(pinned).length} files match tests/regression/reference-baseline.json`);
    if (integrity.length) return { referenceDir: refRel, candidateDir: null, checks };

    // 2. Candidate: the baseline for the current application code.
    const app = loadApp();
    const candDir = baselineDirFor(app.codeHash);
    const candRel = path.relative(ROOT, candDir);
    if (!fs.existsSync(candDir)) {
        add('baseline for the current code hash exists', false, `${candRel} not found (code hash ${app.codeHash.slice(0, 12)})`);
        return { referenceDir: refRel, candidateDir: candRel, checks };
    }
    const sameDir = path.resolve(candDir) === path.resolve(refDir);
    add('baseline for the current code hash exists', true,
        sameDir ? `${candRel} IS the reference (code unchanged since the reference)` : `${candRel} (code hash ${app.codeHash.slice(0, 12)}; reference ${reference.codeHash.slice(0, 12)})`);

    // 3. Identical experiment sets (directory contents and registry).
    const refFiles = Object.keys(beforeRef).sort();
    const candFiles = Object.keys(snapshot(candDir)).sort();
    const registryFiles = [...EXPERIMENTS.map(e => `${e.id}.json`), 'requirements.json', 'index.json'].sort();
    const setProblems = [];
    if (JSON.stringify(refFiles) !== JSON.stringify(candFiles)) setProblems.push(`files differ: only in reference [${refFiles.filter(f => !candFiles.includes(f)).join(', ')}], only in current [${candFiles.filter(f => !refFiles.includes(f)).join(', ')}]`);
    if (JSON.stringify(refFiles) !== JSON.stringify(registryFiles)) setProblems.push('reference files differ from the experiment registry');
    add('identical experiment sets', setProblems.length === 0, setProblems.length ? setProblems.join('; ') : `${EXPERIMENTS.length} experiments + requirements.json + index.json in both`);

    // 4. Per-file comparison.
    const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const shared = refFiles.filter(f => candFiles.includes(f));
    const referenceDocs = {};
    const results = {};
    for (const f of shared) {
        const refDoc = read(refDir, f);
        referenceDocs[f] = refDoc;
        const entry = EXPERIMENTS.find(e => `${e.id}.json` === f);
        results[f] = compareDocuments(refDoc, read(candDir, f), fileScopes(f, entry, refDoc), rules);
    }
    const experimentFiles = shared.filter(f => f !== 'requirements.json' && f !== 'index.json');
    const report = (name, files, select) => {
        const diffs = files.flatMap(f => results[f].differences.filter(d => select(d.path)).map(d => ({ file: f, ...d })));
        add(name, diffs.length === 0, diffs.length
            ? `${diffs.length} difference(s): ${diffs.slice(0, 6).map(d => `${d.file} ${d.path} (${d.kind}) reference ${d.reference} current ${d.candidate}`).join('; ')}${diffs.length > 6 ? '; ...' : ''}`
            : `${files.length} file(s) compared`);
    };
    const isParams = p => p === 'manifest.params' || p.startsWith('manifest.params.');
    const isSeed = p => p === 'manifest.seed' || p.startsWith('manifest.seed.');
    const isMetrics = p => p === 'metrics' || p.startsWith('metrics.');
    const isOtherManifest = p => !isParams(p) && !isSeed(p) && !isMetrics(p);
    report('identical experiment parameters', experimentFiles, isParams);
    report('identical random seeds', experimentFiles, isSeed);
    report('identical deterministic measurements and result structures', experimentFiles, isMetrics);
    report('identical experiment metadata (schema, id, environment, code file list)', experimentFiles, isOtherManifest);
    report('requirements.json equivalent (thresholds, evidence, measured values, statuses)', ['requirements.json'].filter(f => results[f]), () => true);
    report('index.json equivalent (file lists, stubs, seed scheme, environment, experiment list)', ['index.json'].filter(f => results[f]), () => true);

    // 5. Every ignore rule applies somewhere (no stale, undocumented scope).
    const allIgnored = shared.flatMap(f => results[f].ignored.map(i => ({ file: f, ...i })));
    const unused = rules.filter(r => !allIgnored.some(i => i.rule === r.path));
    add('every documented exclusion matches existing fields', unused.length === 0, unused.length ? `unused: ${unused.map(r => r.path).join(', ')}` : `${rules.length} rules`);

    // 6. The comparator itself.
    const selfFailures = selfTest(referenceDocs);
    add('comparator self-test (one-ulp, parameter, seed, structure, environment and scope mutations)', selfFailures.length === 0, selfFailures.length ? selfFailures.join('; ') : '12 mutations classified correctly');

    // 7. Neither baseline changed during the check.
    const refChanges = diffSnapshots(beforeRef, snapshot(refDir));
    add('original baseline unchanged by this run', refChanges.length === 0, refChanges.length ? refChanges.join('; ') : `${refFiles.length} files byte-identical`);

    const byCategory = {};
    for (const i of allIgnored) {
        const c = (byCategory[i.category] ||= { fields: 0, differing: 0 });
        c.fields++;
        if (i.differs) c.differing++;
    }
    return { referenceDir: refRel, candidateDir: candRel, checks, ignoredSummary: byCategory };
}

if (require.main === module) {
    const r = checkEquivalence();
    process.stdout.write(`reference ${r.referenceDir}\ncurrent   ${r.candidateDir}\n`);
    for (const c of r.checks) process.stdout.write(`  ${c.ok ? 'OK  ' : 'FAIL'}  ${c.name}${c.detail ? ` - ${c.detail}` : ''}\n`);
    if (r.ignoredSummary) for (const [k, v] of Object.entries(r.ignoredSummary)) process.stdout.write(`  excluded (${k}): ${v.fields} fields, ${v.differing} differ\n`);
    process.exitCode = r.checks.every(c => c.ok) ? 0 : 1;
}

module.exports = { checkEquivalence, compareDocuments, IGNORED, REFERENCE_FILE };
