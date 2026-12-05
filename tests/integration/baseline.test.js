'use strict';

// Section G: the stored baseline belongs to the code under test and reproduces.

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { assert, unitCase, experiment, app } = require('./_it');
const report = require('../harness/report');
const { APP_FILES } = require('./generate-baseline');
const { sha256, DEFAULT_ROOT } = require('../harness/load-app');
const { EXPERIMENTS } = require('./lib/index');

const DIR = path.join(__dirname, 'baselines', app.codeHash.slice(0, 12));
const has = fs.existsSync(path.join(DIR, 'index.json'));
const read = name => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));

unitCase({
    id: 'IT-BL-01', kind: 'CHAR', title: 'a baseline exists for the current application code hash and records all 8 app files',
    fn: 'generate-baseline.js', expect: `baselines/${app.codeHash.slice(0, 12)}/index.json; stored SHA-256 of every app file equals the file on disk`
}, async () => {
    assert.ok(has, `no baseline at ${DIR}: run node tests/integration/generate-baseline.js`);
    const index = read('index.json');
    assert.deepEqual(index.applicationFiles.map(f => f.path), APP_FILES);
    for (const f of index.applicationFiles) {
        assert.equal(f.sha256, sha256(fs.readFileSync(path.join(DEFAULT_ROOT, f.path))), f.path);
    }
    assert.equal(index.manifest.code.codeHash, app.codeHash);
});

unitCase({
    id: 'IT-BL-02', kind: 'CHAR', title: 'every experiment file is stored with seed scheme, parameters and kind = characterisation',
    fn: 'generate-baseline.js', expect: `${EXPERIMENTS.length} files; performance.* marked deterministic: false; requirements.json kind = specification`
}, async () => {
    for (const e of EXPERIMENTS) {
        const r = report.readResult(path.join(DIR, `${e.id}.json`));
        assert.equal(r.manifest.experimentId, e.id);
        assert.ok(r.manifest.seed && r.manifest.seed.scheme, e.id);
        assert.ok(r.manifest.params && Object.keys(r.manifest.params).length > 0, e.id);
        assert.equal(r.metrics.kind, 'characterisation', e.id);
        assert.equal(r.metrics.deterministic, e.deterministic !== false, e.id);
    }
    assert.equal(read('requirements.json').metrics.kind, 'specification');
});

unitCase({
    id: 'IT-BL-03', kind: 'CHAR', title: 'fresh runs reproduce the stored baseline exactly (deterministic experiments used by this file)',
    fn: 'runExperiment', expect: 'measured and params identical for all-keys, twist, alignment-phase, wav round trip, app noise experiment'
}, async () => {
    for (const id of ['roundtrip.all-keys', 'timing.twist', 'timing.alignment-phase', 'wav.round-trip-8k', 'noise.app-experiment']) {
        const stored = report.readResult(path.join(DIR, `${id}.json`));
        const fresh = JSON.parse(JSON.stringify(await experiment(id)));
        assert.ok(isDeepStrictEqual(fresh.measured, stored.metrics.measured), `${id} measured differs`);
        assert.ok(isDeepStrictEqual(fresh.params, stored.manifest.params), `${id} params differ`);
    }
});
