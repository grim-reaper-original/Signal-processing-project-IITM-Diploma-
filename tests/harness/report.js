'use strict';

/*
 * Result manifests, JSON result files, and comparison against a baseline.
 *
 * A result file is:
 *   { manifest: { schemaVersion, experimentId, seed, params, code, environment,
 *                 createdAt },
 *     metrics:  { ...anything JSON-safe... } }
 *
 * Files are written with sorted keys (byte-stable for identical content) and
 * rejected if they contain NaN, Infinity, undefined or functions, so a failed
 * measurement can never be stored as if it were a value.
 *
 * Comparison rules, keyed by dotted metric path (e.g. "snr.0dB.exact"):
 *   { type: 'exact' }                       deep equality
 *   { type: 'tolerance', abs?, rel? }       |cur - base| <= max(abs, rel*|base|)
 *   { type: 'proportion', alpha? = 0.01 }   values are {k, n}; fails if a
 *                                           two-proportion z-test gives p < alpha
 *   { type: 'ignore' }                      recorded, not compared
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { stableStringify, assertJsonSafe } = require('./util');
const { twoProportionZTest } = require('./metrics');

const SCHEMA_VERSION = 1;

function createManifest({
    experimentId,
    seed = null,
    params = {},
    app = null,
    clock = () => new Date()
}) {
    if (typeof experimentId !== 'string' || !experimentId) {
        throw new TypeError('experimentId must be a non-empty string');
    }

    const cpus = os.cpus();

    const manifest = {
        schemaVersion: SCHEMA_VERSION,
        experimentId,
        seed,
        params,
        code: app ? { codeHash: app.codeHash, files: app.files } : null,
        environment: {
            node: process.version,
            platform: process.platform,
            arch: process.arch,
            cpuModel: cpus.length ? cpus[0].model : null,
            cpuCount: cpus.length
        },
        createdAt: clock().toISOString()
    };

    assertJsonSafe(manifest, 'manifest');
    return manifest;
}

function serializeResult(result) {
    if (!result || typeof result !== 'object' || !result.manifest || !('metrics' in result)) {
        throw new TypeError('A result needs { manifest, metrics }');
    }
    assertJsonSafe(result, 'result');
    return stableStringify(result, 2) + '\n';
}

// Atomic write: temporary file in the same directory, then rename.
function writeResult(filePath, result) {
    const text = serializeResult(result);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, filePath);
    return filePath;
}

function readResult(filePath) {
    const result = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!result.manifest || !('metrics' in result)) {
        throw new TypeError(`${filePath} is not a harness result file`);
    }
    return result;
}

function getPath(object, dottedPath) {
    let value = object;
    for (const key of dottedPath.split('.')) {
        if (value === null || typeof value !== 'object' || !(key in value)) {
            return { found: false, value: undefined };
        }
        value = value[key];
    }
    return { found: true, value };
}

function checkRule(rule, current, baseline) {
    switch (rule.type) {
        case 'exact': {
            const pass = stableStringify(current) === stableStringify(baseline);
            return { pass, detail: pass ? 'equal' : 'values differ' };
        }

        case 'tolerance': {
            if (!Number.isFinite(current) || !Number.isFinite(baseline)) {
                return { pass: false, detail: 'tolerance rule needs finite numbers' };
            }
            const allowed = Math.max(rule.abs ?? 0, (rule.rel ?? 0) * Math.abs(baseline));
            const difference = Math.abs(current - baseline);
            return {
                pass: difference <= allowed,
                detail: `|diff| ${difference} vs allowed ${allowed}`
            };
        }

        case 'proportion': {
            const ok = v => v && Number.isInteger(v.k) && Number.isInteger(v.n) && v.n > 0;
            if (!ok(current) || !ok(baseline)) {
                return { pass: false, detail: 'proportion rule needs {k, n} with n > 0' };
            }
            const alpha = rule.alpha ?? 0.01;
            const test = twoProportionZTest(current.k, current.n, baseline.k, baseline.n);
            const direction = test.p1 > test.p2 ? 'higher' : test.p1 < test.p2 ? 'lower' : 'equal';
            return {
                pass: test.pValue >= alpha,
                detail: `current ${test.p1.toFixed(4)} vs baseline ${test.p2.toFixed(4)} ` +
                    `(${direction}), z=${test.z.toFixed(3)}, p=${test.pValue.toPrecision(3)}`
            };
        }

        default:
            throw new RangeError(`Unknown rule type: ${rule.type}`);
    }
}

function compareResults(current, baseline, rules) {
    const checks = [];

    for (const metric of Object.keys(rules).sort()) {
        const rule = rules[metric];
        const cur = getPath(current.metrics, metric);
        const base = getPath(baseline.metrics, metric);

        if (rule.type === 'ignore') {
            checks.push({ metric, type: 'ignore', status: 'ignored' });
            continue;
        }

        if (!cur.found || !base.found) {
            checks.push({
                metric,
                type: rule.type,
                status: 'missing',
                detail: !cur.found ? 'missing in current result' : 'missing in baseline'
            });
            continue;
        }

        const { pass, detail } = checkRule(rule, cur.value, base.value);
        checks.push({
            metric,
            type: rule.type,
            status: pass ? 'pass' : 'fail',
            current: cur.value,
            baseline: base.value,
            detail
        });
    }

    const currentHash = current.manifest?.code?.codeHash ?? null;
    const baselineHash = baseline.manifest?.code?.codeHash ?? null;

    return {
        ok: checks.every(c => c.status === 'pass' || c.status === 'ignored'),
        codeChanged: currentHash !== baselineHash,
        checks
    };
}

function formatComparison(comparison) {
    const lines = comparison.checks.map(c =>
        `${c.status.toUpperCase().padEnd(7)} ${c.metric}` + (c.detail ? `  (${c.detail})` : '')
    );
    lines.push(`overall: ${comparison.ok ? 'OK' : 'REGRESSION'}` +
        (comparison.codeChanged ? ' [application code differs from baseline]' : ''));
    return lines.join('\n');
}

module.exports = {
    SCHEMA_VERSION,
    createManifest,
    serializeResult,
    writeResult,
    readResult,
    compareResults,
    formatComparison
};
