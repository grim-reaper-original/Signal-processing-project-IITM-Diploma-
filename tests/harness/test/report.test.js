'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const R = require('../report');

const fixedClock = () => new Date('2026-01-01T00:00:00.000Z');
const fakeApp = { codeHash: 'a'.repeat(64), files: [{ path: 'js/dsp.js', sha256: 'b'.repeat(64), bytes: 1 }] };

function result(metrics, codeHash = fakeApp.codeHash) {
    return {
        manifest: R.createManifest({
            experimentId: 'unit-test',
            seed: 1,
            app: { ...fakeApp, codeHash },
            clock: fixedClock
        }),
        metrics
    };
}

let temporaryDirectory;

test.before(() => {
    temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dtmf-harness-report-'));
});

test.after(() => {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test('createManifest: fields, environment and injected clock', () => {
    const m = R.createManifest({
        experimentId: 'snr-sweep',
        seed: 42,
        params: { snrDb: [0, 5] },
        app: fakeApp,
        clock: fixedClock
    });
    assert.equal(m.schemaVersion, R.SCHEMA_VERSION);
    assert.equal(m.experimentId, 'snr-sweep');
    assert.equal(m.seed, 42);
    assert.deepEqual(m.params, { snrDb: [0, 5] });
    assert.equal(m.code.codeHash, fakeApp.codeHash);
    assert.equal(m.environment.node, process.version);
    assert.equal(m.environment.arch, process.arch);
    assert.equal(m.createdAt, '2026-01-01T00:00:00.000Z');
    assert.equal(R.createManifest({ experimentId: 'x', clock: fixedClock }).code, null);
    assert.throws(() => R.createManifest({ experimentId: '' }), TypeError);
    assert.throws(() => R.createManifest({ experimentId: 'x', params: { bad: NaN } }), TypeError);
});

test('serializeResult: sorted keys, independent of insertion order', () => {
    const a = R.serializeResult(result({ b: 1, a: { d: 2, c: 3 } }));
    const b = R.serializeResult(result({ a: { c: 3, d: 2 }, b: 1 }));
    assert.equal(a, b);
    assert.ok(a.indexOf('"a"') < a.indexOf('"b"'));
    assert.ok(a.endsWith('\n'));
});

test('serializeResult: refuses values JSON would silently corrupt', () => {
    assert.throws(() => R.serializeResult(result({ x: NaN })), /Non-finite/);
    assert.throws(() => R.serializeResult(result({ x: Infinity })), /Non-finite/);
    assert.throws(() => R.serializeResult(result({ x: undefined })), /undefined/);
    assert.throws(() => R.serializeResult(result({ x: () => 1 })), /function/);
    assert.throws(() => R.serializeResult({ metrics: {} }), TypeError);
    // Typed arrays are stored as plain arrays.
    assert.ok(R.serializeResult(result({ x: new Float32Array([0.5]) })).includes('0.5'));
});

test('writeResult / readResult round trip, creating directories, no temp left', () => {
    const file = path.join(temporaryDirectory, 'nested', 'dir', 'result.json');
    const original = result({ exact: { k: 9, n: 10 }, rtf: 0.0017 });
    R.writeResult(file, original);
    const loaded = R.readResult(file);
    assert.deepEqual(loaded, JSON.parse(JSON.stringify(original)));
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['result.json']);

    const notAResult = path.join(temporaryDirectory, 'other.json');
    fs.writeFileSync(notAResult, '{"hello":1}');
    assert.throws(() => R.readResult(notAResult), TypeError);
});

test('compareResults: exact, tolerance, proportion, ignore, missing', () => {
    const baseline = result({
        keys: '123456789*0#',
        rtf: 0.0017,
        snr: { '0dB': { exact: { k: 50, n: 100 } } },
        timing: 101.4
    });
    const current = result({
        keys: '123456789*0#',
        rtf: 0.0018,
        snr: { '0dB': { exact: { k: 52, n: 100 } } },
        timing: 250
    });

    const c = R.compareResults(current, baseline, {
        keys: { type: 'exact' },
        rtf: { type: 'tolerance', rel: 0.1 },
        'snr.0dB.exact': { type: 'proportion' },
        timing: { type: 'ignore' },
        'not.there': { type: 'exact' }
    });

    const status = Object.fromEntries(c.checks.map(x => [x.metric, x.status]));
    assert.deepEqual(status, {
        keys: 'pass',
        rtf: 'pass',
        'snr.0dB.exact': 'pass',
        timing: 'ignored',
        'not.there': 'missing'
    });
    assert.equal(c.ok, false); // because of the missing metric
    assert.equal(c.codeChanged, false);
});

test('compareResults: detects real regressions', () => {
    const baseline = result({ keys: '123', rtf: 1.0, exact: { k: 70, n: 100 } });
    const current = result({ keys: '12', rtf: 1.5, exact: { k: 50, n: 100 } }, 'c'.repeat(64));
    const c = R.compareResults(current, baseline, {
        keys: { type: 'exact' },
        rtf: { type: 'tolerance', abs: 0.1 },
        exact: { type: 'proportion', alpha: 0.01 }
    });
    assert.ok(c.checks.every(x => x.status === 'fail'));
    assert.equal(c.ok, false);
    assert.equal(c.codeChanged, true);
    assert.match(c.checks.find(x => x.metric === 'exact').detail, /lower/);

    const text = R.formatComparison(c);
    assert.match(text, /FAIL\s+exact/);
    assert.match(text, /REGRESSION/);
    assert.match(text, /application code differs/);
});

test('compareResults: malformed values fail rather than pass', () => {
    const c = R.compareResults(
        result({ a: 'x', b: { k: 1 } }),
        result({ a: 1, b: { k: 1, n: 2 } }),
        { a: { type: 'tolerance', abs: 1 }, b: { type: 'proportion' } }
    );
    assert.ok(c.checks.every(x => x.status === 'fail'));
    assert.throws(
        () => R.compareResults(result({ a: 1 }), result({ a: 1 }), { a: { type: 'fuzzy' } }),
        RangeError
    );
});
