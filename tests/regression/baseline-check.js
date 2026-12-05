'use strict';

/*
 * P2 baseline integrity checks (read-only with respect to the baseline).
 *
 * Static checks read the committed files; the reproduction check runs the
 * existing P2 generator with --out pointing at a fresh temporary directory and
 * --verify pointing at the committed baseline, so the committed files are only
 * ever read. A SHA-256 snapshot of the baseline directory is compared before
 * and after.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GENERATOR = path.join(ROOT, 'tests', 'integration', 'generate-baseline.js');

const { loadApp, sha256 } = require('../harness/load-app');
const report = require('../harness/report');
const { EXPERIMENTS } = require('../integration/lib/index');
const { APP_FILES } = require('../integration/generate-baseline');
const { SEED_SCHEME, SEED_NAMESPACE } = require('../integration/lib/common');

function fileHash(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// { relativePath: sha256 } for every file under dir (recursive, sorted).
function snapshot(dir) {
    const out = {};
    if (!fs.existsSync(dir)) return out;
    const walk = d => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) walk(full);
            else out[path.relative(dir, full)] = fileHash(full);
        }
    };
    walk(dir);
    return out;
}

function diffSnapshots(before, after) {
    const changes = [];
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!(k in after)) changes.push(`deleted ${k}`);
        else if (!(k in before)) changes.push(`created ${k}`);
        else if (before[k] !== after[k]) changes.push(`modified ${k}`);
    }
    return changes.sort();
}

function baselineDirFor(codeHash) {
    return path.join(ROOT, 'tests', 'integration', 'baselines', codeHash.slice(0, 12));
}

function runGeneratorVerify(baselineDir) {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dtmf-p3-verify-'));
    return new Promise(resolve => {
        const child = spawn(process.execPath, [GENERATOR, '--out', outDir, '--verify', baselineDir], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', c => { stdout += c; });
        child.stderr.on('data', c => { stderr += c; });
        child.on('close', code => {
            fs.rmSync(outDir, { recursive: true, force: true });
            resolve({ code, stdout, stderr });
        });
    });
}

// Returns { baselineDir, checks: [{ name, ok, detail }], timing }.
async function checkBaseline({ reproduce = true } = {}) {
    const checks = [];
    const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    const app = loadApp();
    const dir = baselineDirFor(app.codeHash);
    const rel = path.relative(ROOT, dir);
    const before = snapshot(dir);

    // 1. Directory for the current application code hash.
    if (!fs.existsSync(dir)) {
        add('baseline directory exists for current code hash', false,
            `${rel} not found (code hash ${app.codeHash}). The application changed or the baseline is missing; regenerate deliberately (tests/README.md).`);
        return { baselineDir: rel, checks, timing: {} };
    }
    add('baseline directory exists for current code hash', true, `${rel} (code hash ${app.codeHash.slice(0, 12)})`);

    // 2. Exact file set.
    const expectedFiles = [...EXPERIMENTS.map(e => `${e.id}.json`), 'requirements.json', 'index.json'].sort();
    const actualFiles = Object.keys(before).sort();
    const missing = expectedFiles.filter(f => !actualFiles.includes(f));
    const extra = actualFiles.filter(f => !expectedFiles.includes(f));
    add('baseline file set complete', missing.length === 0 && extra.length === 0,
        `${actualFiles.length} files; missing: [${missing.join(', ')}]; unexpected: [${extra.join(', ')}]`);

    // 3. Experiment manifests.
    const manifestErrors = [];
    for (const e of EXPERIMENTS) {
        const file = path.join(dir, `${e.id}.json`);
        if (!fs.existsSync(file)) continue;
        let r;
        try {
            r = report.readResult(file);
        } catch (error) {
            manifestErrors.push(`${e.id}: ${error.message}`);
            continue;
        }
        const m = r.manifest;
        const det = e.deterministic !== false;
        if (m.experimentId !== e.id) manifestErrors.push(`${e.id}: experimentId ${m.experimentId}`);
        if (!m.schemaVersion) manifestErrors.push(`${e.id}: no schemaVersion`);
        if (!m.seed || m.seed.scheme !== SEED_SCHEME || m.seed.namespace !== SEED_NAMESPACE || !Number.isInteger(m.seed.rootSeed)) manifestErrors.push(`${e.id}: seed record invalid`);
        if (!m.params || typeof m.params !== 'object' || Object.keys(m.params).length === 0) manifestErrors.push(`${e.id}: params missing`);
        if (!m.environment || !m.environment.node) manifestErrors.push(`${e.id}: environment missing`);
        if (!m.code || m.code.codeHash !== app.codeHash) manifestErrors.push(`${e.id}: code hash ${m.code && m.code.codeHash} != current ${app.codeHash}`);
        if (!r.metrics || r.metrics.kind !== 'characterisation') manifestErrors.push(`${e.id}: metrics.kind is not characterisation`);
        if (!r.metrics || r.metrics.deterministic !== det) manifestErrors.push(`${e.id}: metrics.deterministic != registry (${det})`);
        if (!r.metrics || !r.metrics.measured || typeof r.metrics.measured !== 'object') manifestErrors.push(`${e.id}: measured missing`);
    }
    add('experiment manifests valid (seed, params, code hash, kind)', manifestErrors.length === 0,
        manifestErrors.length ? manifestErrors.join('; ') : `${EXPERIMENTS.length} experiment files`);

    // 4. index.json: application hashes against the files on disk.
    try {
        const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
        const hashErrors = [];
        const listed = (index.applicationFiles || []).map(f => f.path);
        if (JSON.stringify(listed) !== JSON.stringify(APP_FILES)) hashErrors.push(`listed files [${listed.join(', ')}] != [${APP_FILES.join(', ')}]`);
        for (const f of index.applicationFiles || []) {
            const actual = sha256(fs.readFileSync(path.join(ROOT, f.path)));
            if (actual !== f.sha256) hashErrors.push(`${f.path}: recorded ${f.sha256.slice(0, 12)} != current ${actual.slice(0, 12)}`);
        }
        for (const s of index.sandboxScripts || []) {
            const cur = app.files.find(f => f.path === s.path);
            if (!cur || cur.sha256 !== s.sha256) hashErrors.push(`sandbox script ${s.path} differs`);
        }
        if (!index.manifest || !index.manifest.code || index.manifest.code.codeHash !== app.codeHash) hashErrors.push('index code hash differs');
        const ids = (index.experiments || []).map(x => x.id);
        if (JSON.stringify(ids) !== JSON.stringify(EXPERIMENTS.map(e => e.id))) hashErrors.push('experiment list differs from the registry');
        add('recorded application hashes match current files', hashErrors.length === 0,
            hashErrors.length ? hashErrors.join('; ') : `${listed.length} application files, ${(index.sandboxScripts || []).length} sandbox scripts`);
    } catch (error) {
        add('recorded application hashes match current files', false, `index.json: ${error.message}`);
    }

    // 5. requirements.json: specification view kept separate and well formed.
    try {
        const req = JSON.parse(fs.readFileSync(path.join(dir, 'requirements.json'), 'utf8'));
        const errs = [];
        if (!req.metrics || req.metrics.kind !== 'specification') errs.push('metrics.kind is not specification');
        if (!Array.isArray(req.requirements) || req.requirements.length === 0) errs.push('no requirements');
        for (const r of req.requirements || []) {
            if (!r.id || !['met', 'not met'].includes(r.status)) errs.push(`${r.id}: bad status ${r.status}`);
            for (const ev of r.evidence || []) if (!(ev in before)) errs.push(`${r.id}: evidence ${ev} missing`);
        }
        const notMet = (req.requirements || []).filter(r => r.status === 'not met').length;
        add('requirements.json valid', errs.length === 0,
            errs.length ? errs.join('; ') : `${req.requirements.length} requirements (${req.requirements.length - notMet} met, ${notMet} not met)`);
    } catch (error) {
        add('requirements.json valid', false, error.message);
    }

    // 6. Performance experiments are excluded from deterministic comparison.
    const nonDet = EXPERIMENTS.filter(e => e.deterministic === false).map(e => e.id);
    add('timing experiments marked non-deterministic', nonDet.length > 0 && nonDet.every(id => id.startsWith('performance.')),
        `excluded from equality: ${nonDet.join(', ')}`);

    // 7. Reproduction via the existing P2 verifier.
    const timing = {};
    if (reproduce) {
        const started = Date.now();
        const v = await runGeneratorVerify(dir);
        timing.verifySeconds = (Date.now() - started) / 1000;
        const expectedCompared = EXPERIMENTS.filter(e => e.deterministic !== false).length + 1; // + requirements.json
        const m = /verify against .*: (\d+) files compared, (\d+) differences/.exec(v.stdout);
        const ran = EXPERIMENTS.filter(e => new RegExp(`^${e.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s`, 'm').test(v.stdout)).length;
        const diffs = v.stdout.split('\n').filter(l => /^\s+\S.*: (differs|missing)/.test(l)).map(l => l.trim());
        const ok = v.code === 0 && m && Number(m[1]) === expectedCompared && Number(m[2]) === 0 && ran === EXPERIMENTS.length;
        add('deterministic results reproduce the committed baseline', ok,
            m ? `${ran}/${EXPERIMENTS.length} experiments re-run; ${m[1]} files compared (expected ${expectedCompared}); ${m[2]} differences${diffs.length ? `: ${diffs.join('; ')}` : ''}; generator exit ${v.code}`
                : `verifier output not recognised (exit ${v.code}): ${(v.stderr || v.stdout).trim().split('\n').slice(-3).join(' | ')}`);
    } else {
        add('deterministic results reproduce the committed baseline', false, 'not run (--no-reproduce)');
    }

    // 8. Nothing under the baseline directory changed.
    const changes = diffSnapshots(before, snapshot(dir));
    add('committed baseline unchanged by this run', changes.length === 0, changes.length ? changes.join('; ') : `${actualFiles.length} files byte-identical`);

    return { baselineDir: rel, checks, timing };
}

module.exports = { checkBaseline, snapshot, diffSnapshots, baselineDirFor, ROOT };
