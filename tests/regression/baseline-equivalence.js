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

// ---------------------------------------------------------------------------
// Baseline migrations: recorded, reviewed behaviour changes (P6 onwards).
//
// tests/regression/baseline-migrations.json lists every intentional
// difference from the immutable reference, as exact replacements:
//   { file, path: [segment, ...], reference: <old value>, candidate: <new value> }
// The expected state is the reference with the APPROVED migrations applied in
// order; each replacement must find exactly its recorded old value. The current
// baseline must then equal the expected state under the same rules as above
// (no tolerance, no extra exclusion). A migration with status "proposed" is
// never applied, so a baseline that needs it fails until it is approved.
// ---------------------------------------------------------------------------

const MIGRATIONS_FILE = path.join(__dirname, 'baseline-migrations.json');
const MIGRATION_STATUSES = ['proposed', 'approved'];

function loadMigrations(file = MIGRATIONS_FILE) {
    if (!fs.existsSync(file)) return { migrations: [] };
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Exact replacements turning `reference` into `candidate`: leaves that differ,
// or a whole node when keys, types, array lengths or element labels differ.
// Fields matched by an IGNORED rule in scope are never recorded.
function migrationChanges(reference, candidate, scopes, rules = IGNORED) {
    const active = rules.filter(r => scopes.includes(r.scope));
    const changes = [];
    const walk = (a, b, segments) => {
        const ta = jsonType(a);
        const tb = jsonType(b);
        if (ta !== tb) { changes.push({ path: segments, reference: a, candidate: b }); return; }
        if (ta === 'array') {
            const labelsA = a.map(elementLabel);
            const labelsB = b.map(elementLabel);
            if (a.length !== b.length || labelsA.some((l, i) => l !== labelsB[i])) { changes.push({ path: segments, reference: a, candidate: b }); return; }
            a.forEach((x, i) => walk(x, b[i], [...segments, labelsA[i]]));
            return;
        }
        if (ta === 'object') {
            const keysA = Object.keys(a).sort();
            const keysB = Object.keys(b).sort();
            if (JSON.stringify(keysA) !== JSON.stringify(keysB)) { changes.push({ path: segments, reference: a, candidate: b }); return; }
            keysA.forEach(k => walk(a[k], b[k], [...segments, k]));
            return;
        }
        if (active.some(r => ruleMatches(r, segments))) return;
        if (!Object.is(a, b)) changes.push({ path: segments, reference: a, candidate: b });
    };
    walk(reference, candidate, []);
    return changes;
}

// Parent container and key/index for a path, resolving element labels.
function locate(doc, segments) {
    let parent = null;
    let key = null;
    let node = doc;
    for (const seg of segments) {
        parent = node;
        if (Array.isArray(node)) {
            key = node.findIndex((x, i) => elementLabel(x, i) === seg);
            if (key === -1) return null;
        } else if (node && typeof node === 'object' && Object.prototype.hasOwnProperty.call(node, seg)) {
            key = seg;
        } else return null;
        node = parent[key];
    }
    return { parent, key, node };
}

const sameJson = (a, b) => {
    const da = compareDocuments(a, b, [], []);
    return da.differences.length === 0;
};

// Apply migrations (in file order) to a map { file: doc }. Returns the
// problems found; docs are modified in place.
function applyMigrations(docs, migrations) {
    const problems = [];
    for (const m of migrations) {
        for (const c of m.changes || []) {
            const where = `${m.id}: ${c.file} ${(c.path || []).join('.')}`;
            if (!docs[c.file]) { problems.push(`${where}: file not in the baseline`); continue; }
            if (!Array.isArray(c.path)) { problems.push(`${where}: path must be an array of segments`); continue; }
            if (c.path.length === 0) { problems.push(`${where}: a migration may not replace a whole file`); continue; }
            const at = locate(docs[c.file], c.path);
            if (!at) { problems.push(`${where}: path not found`); continue; }
            if (!sameJson(at.node, c.reference)) { problems.push(`${where}: recorded old value ${summarise(c.reference)} does not match ${summarise(at.node)}`); continue; }
            at.parent[at.key] = JSON.parse(JSON.stringify(c.candidate));
        }
    }
    return problems;
}

// Well-formedness of the migration file. Approved migrations need an
// approver, a date, and a cause for every changed file.
function validateMigrations(doc, rules = IGNORED) {
    const problems = [];
    const ids = new Set();
    for (const m of doc.migrations || []) {
        const label = m.id || '(no id)';
        if (!m.id || ids.has(m.id)) problems.push(`${label}: missing or duplicate id`);
        ids.add(m.id);
        if (!MIGRATION_STATUSES.includes(m.status)) problems.push(`${label}: status must be one of ${MIGRATION_STATUSES.join(', ')}`);
        if (!m.defect || !m.summary) problems.push(`${label}: defect and summary are required`);
        if (!Array.isArray(m.changes) || m.changes.length === 0) problems.push(`${label}: no changes recorded`);
        for (const c of m.changes || []) {
            if (!c.file || !Array.isArray(c.path) || !('reference' in c) || !('candidate' in c)) problems.push(`${label}: malformed change ${JSON.stringify(c).slice(0, 80)}`);
            else if (rules.some(r => ruleMatches(r, c.path))) problems.push(`${label}: ${c.file} ${c.path.join('.')} is an excluded field and may not be migrated`);
            if (typeof c.expected !== 'boolean') problems.push(`${label}: ${c.file} ${(c.path || []).join('.')}: "expected" must be true or false`);
        }
        const files = new Set((m.changes || []).map(c => c.file));
        for (const f of files) if (!m.causes || !m.causes[f]) problems.push(`${label}: no cause recorded for ${f}`);
        if (m.status === 'approved') {
            if (!m.approvedBy || !m.approvedOn) problems.push(`${label}: approved without approvedBy and approvedOn`);
            const unexpected = (m.changes || []).filter(c => c.expected !== true);
            if (unexpected.length) problems.push(`${label}: approved with ${unexpected.length} change(s) not marked expected`);
        }
    }
    return problems;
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

    // Migration mechanics: a recorded change reproduces the mutation exactly,
    // a wrong old value is refused, and an unrecorded change is still reported.
    const mutated = clone(exp);
    const o = at(mutated, numPath);
    const k = numPath[numPath.length - 1];
    o[k] = nextUp(o[k]);
    const recorded = migrationChanges(exp, mutated, ['all']);
    if (recorded.length !== 1) failures.push(`migration diff: expected 1 change, got ${recorded.length}`);
    const docs = { 'x.json': clone(exp) };
    const ok = applyMigrations(docs, [{ id: 'T', changes: recorded.map(c => ({ file: 'x.json', ...c })) }]);
    if (ok.length || compareDocuments(docs['x.json'], mutated, ['all']).differences.length) failures.push('migration apply: recorded change does not reproduce the mutation');
    const stale = applyMigrations({ 'x.json': clone(exp) }, [{ id: 'T', changes: recorded.map(c => ({ file: 'x.json', ...c, reference: c.candidate })) }]);
    if (!stale.length) failures.push('migration apply: wrong recorded old value not refused');
    const docs2 = { 'x.json': clone(exp) };
    applyMigrations(docs2, [{ id: 'T', changes: recorded.map(c => ({ file: 'x.json', ...c })) }]);
    const extra = clone(mutated);
    extra.manifest.seed.rootSeed += 1;
    if (!compareDocuments(docs2['x.json'], extra, ['all']).differences.length) failures.push('migration apply: unrecorded change not reported');
    return failures;
}

// Returns { referenceDir, candidateDir, checks: [{ name, ok, detail }], ignoredSummary, migrations }.
// candidateDir: compare this directory instead of the active baseline of the
//   current code (used to review a candidate before activation).
// includeProposed: also apply migrations with status "proposed" (review
//   preview only; tests/run-all.js never sets it).
function checkEquivalence({ rules = IGNORED, candidateDir = null, includeProposed = false, migrationsFile = MIGRATIONS_FILE } = {}) {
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

    // 2. Migrations: well formed; which ones apply.
    const migrationDoc = loadMigrations(migrationsFile);
    const migrationProblems = validateMigrations(migrationDoc, rules);
    const all = migrationDoc.migrations || [];
    const applied = all.filter(m => m.status === 'approved' || (includeProposed && m.status === 'proposed'));
    const pending = all.filter(m => m.status === 'proposed');
    const migrationSummary = all.map(m => `${m.id} (${m.defect}, ${m.status}, ${m.changes.length} changes)`).join('; ') || 'none';

    // 3. Candidate: the active baseline for the current application code, or an explicit directory.
    const app = loadApp();
    const candDir = candidateDir ? path.resolve(ROOT, candidateDir) : baselineDirFor(app.codeHash);
    const candRel = path.relative(ROOT, candDir);
    if (!fs.existsSync(candDir)) {
        const waiting = path.join(ROOT, 'tests', 'integration', 'baseline-candidates', app.codeHash.slice(0, 12));
        const hint = fs.existsSync(waiting)
            ? `; an UNACTIVATED candidate exists at ${path.relative(ROOT, waiting)}${pending.length ? ` with pending migration(s) ${pending.map(m => m.id).join(', ')} awaiting approval` : ''}`
            : '';
        add('baseline for the current code hash exists', false, `${candRel} not found (code hash ${app.codeHash.slice(0, 12)})${hint}`);
        add('baseline migrations valid', migrationProblems.length === 0, migrationProblems.length ? migrationProblems.join('; ') : migrationSummary);
        return { referenceDir: refRel, candidateDir: candRel, checks, migrations: all };
    }
    const sameDir = path.resolve(candDir) === path.resolve(refDir);
    add('baseline for the current code hash exists', true,
        `${sameDir ? `${candRel} IS the reference (code unchanged since the reference)` : `${candRel} (code hash ${app.codeHash.slice(0, 12)}; reference ${reference.codeHash.slice(0, 12)})`}` +
        `${candidateDir ? ' [explicit candidate, not the active baseline]' : ''}`);

    // 3. Identical experiment sets (directory contents and registry).
    const refFiles = Object.keys(beforeRef).sort();
    const candFiles = Object.keys(snapshot(candDir)).sort();
    const registryFiles = [...EXPERIMENTS.map(e => `${e.id}.json`), 'requirements.json', 'index.json'].sort();
    const setProblems = [];
    if (JSON.stringify(refFiles) !== JSON.stringify(candFiles)) setProblems.push(`files differ: only in reference [${refFiles.filter(f => !candFiles.includes(f)).join(', ')}], only in current [${candFiles.filter(f => !refFiles.includes(f)).join(', ')}]`);
    if (JSON.stringify(refFiles) !== JSON.stringify(registryFiles)) setProblems.push('reference files differ from the experiment registry');
    add('identical experiment sets', setProblems.length === 0, setProblems.length ? setProblems.join('; ') : `${EXPERIMENTS.length} experiments + requirements.json + index.json in both`);

    // 4. Expected state = reference + applied migrations; then per-file comparison.
    const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const shared = refFiles.filter(f => candFiles.includes(f));
    const referenceDocs = {};
    const expectedDocs = {};
    for (const f of shared) {
        referenceDocs[f] = read(refDir, f);
        expectedDocs[f] = read(refDir, f);
    }
    const applyProblems = applyMigrations(expectedDocs, applied);
    add('baseline migrations valid', migrationProblems.length === 0 && applyProblems.length === 0,
        [...migrationProblems, ...applyProblems].join('; ') ||
        `${migrationSummary}; applied: ${applied.map(m => m.id).join(', ') || 'none'}${includeProposed ? ' (PREVIEW: proposed migrations applied)' : ''}`);
    const results = {};
    for (const f of shared) {
        const entry = EXPERIMENTS.find(e => `${e.id}.json` === f);
        results[f] = compareDocuments(expectedDocs[f], read(candDir, f), fileScopes(f, entry, referenceDocs[f]), rules);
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
    add('comparator self-test (one-ulp, parameter, seed, structure, environment, scope and migration mutations)', selfFailures.length === 0, selfFailures.length ? selfFailures.join('; ') : '12 mutations classified correctly; migration record, apply, stale-value and unrecorded-change checks correct');

    // 7. Neither baseline changed during the check.
    const refChanges = diffSnapshots(beforeRef, snapshot(refDir));
    add('original baseline unchanged by this run', refChanges.length === 0, refChanges.length ? refChanges.join('; ') : `${refFiles.length} files byte-identical`);

    const byCategory = {};
    for (const i of allIgnored) {
        const c = (byCategory[i.category] ||= { fields: 0, differing: 0 });
        c.fields++;
        if (i.differs) c.differing++;
    }
    return { referenceDir: refRel, candidateDir: candRel, checks, ignoredSummary: byCategory, migrations: all, results, expectedDocs, referenceDocs, candidateDocs: Object.fromEntries(shared.map(f => [f, read(candDir, f)])) };
}

// Record the differences between (reference + approved migrations) and a
// candidate directory as a NEW migration with status "proposed". Every change
// starts as expected: false with no cause; a reviewer must explain each file
// and mark the changes before the migration can be approved.
function proposeMigration({ id, defect, summary, candidateDir, migrationsFile = MIGRATIONS_FILE }) {
    if (!id || !defect || !summary || !candidateDir) throw new Error('--propose needs --id, --defect, --summary and --candidate');
    const doc = loadMigrations(migrationsFile);
    if ((doc.migrations || []).some(m => m.id === id)) throw new Error(`migration ${id} already exists`);
    const reference = JSON.parse(fs.readFileSync(REFERENCE_FILE, 'utf8'));
    const refDir = path.join(ROOT, reference.directory);
    const candDir = path.resolve(ROOT, candidateDir);
    const files = fs.readdirSync(refDir).sort();
    const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const expected = Object.fromEntries(files.map(f => [f, read(refDir, f)]));
    const problems = applyMigrations(expected, (doc.migrations || []).filter(m => m.status === 'approved'));
    if (problems.length) throw new Error(`approved migrations do not apply: ${problems.join('; ')}`);
    const changes = [];
    for (const f of files) {
        const entry = EXPERIMENTS.find(e => `${e.id}.json` === f);
        for (const c of migrationChanges(expected[f], read(candDir, f), fileScopes(f, entry, expected[f]))) changes.push({ file: f, path: c.path, reference: c.reference, candidate: c.candidate, expected: false });
    }
    const candIndex = read(candDir, 'index.json');
    const migration = {
        id, defect, summary, status: 'proposed', approvedBy: null, approvedOn: null,
        candidateDirectory: path.relative(ROOT, candDir), toCodeHash: candIndex.manifest.code.codeHash,
        causes: {}, changes
    };
    const out = { description: doc.description || 'Reviewed, intentional differences from the immutable reference baseline (tests/regression/reference-baseline.json). See tests/README.md, "Baseline migrations".', migrations: [...(doc.migrations || []), migration] };
    fs.writeFileSync(migrationsFile, JSON.stringify(out, null, 2) + '\n');
    return migration;
}

if (require.main === module && process.argv.includes('--propose')) {
    const argv = process.argv.slice(2);
    const opt = name => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
    const m = proposeMigration({ id: opt('--id'), defect: opt('--defect'), summary: opt('--summary'), candidateDir: opt('--candidate') });
    process.stdout.write(`proposed migration ${m.id}: ${m.changes.length} changes in ${new Set(m.changes.map(c => c.file)).size} files written to ${path.relative(ROOT, MIGRATIONS_FILE)} (status proposed; review causes and "expected" before approval)\n`);
} else if (require.main === module) {
    const argv = process.argv.slice(2);
    const opt = name => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
    const r = checkEquivalence({ candidateDir: opt('--candidate'), includeProposed: argv.includes('--include-proposed') });
    process.stdout.write(`reference ${r.referenceDir}\ncurrent   ${r.candidateDir}\n`);
    for (const c of r.checks) process.stdout.write(`  ${c.ok ? 'OK  ' : 'FAIL'}  ${c.name}${c.detail ? ` - ${c.detail}` : ''}\n`);
    if (r.ignoredSummary) for (const [k, v] of Object.entries(r.ignoredSummary)) process.stdout.write(`  excluded (${k}): ${v.fields} fields, ${v.differing} differ\n`);
    process.exitCode = r.checks.every(c => c.ok) ? 0 : 1;
}

module.exports = { checkEquivalence, proposeMigration, compareDocuments, migrationChanges, applyMigrations, validateMigrations, loadMigrations, fileScopes, IGNORED, REFERENCE_FILE, MIGRATIONS_FILE };
