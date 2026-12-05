#!/usr/bin/env node
'use strict';

/*
 * P2 baseline generator.
 *
 *   node tests/integration/generate-baseline.js [--out DIR] [--only id,id] [--verify DIR]
 *
 * Runs every experiment in lib/index.js with its default (recorded) parameters
 * and writes, into DIR (default tests/integration/baselines/<codeHash[0..12]>/):
 *
 *   <experiment-id>.json  one harness result per experiment (CHARACTERISATION):
 *                         manifest {experimentId, seed scheme, params, code
 *                         hashes, environment, createdAt} + metrics {kind,
 *                         scope, deterministic, analytic, measured}
 *   requirements.json     SPECIFICATION view, kept separate: each requirement,
 *                         its threshold and source, the measured evidence, and
 *                         met / not met.
 *   index.json            all application file hashes, Node, CPU, experiment
 *                         list, wall time per experiment.
 *
 * --verify DIR re-reads an earlier baseline and compares every deterministic
 * experiment (metrics + params + code hash; createdAt, environment and wall
 * times ignored). Exit code 1 on any difference. performance.* is never compared.
 */

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const report = require('../harness/report');
const { sha256, DEFAULT_ROOT } = require('../harness/load-app');
const C = require('./lib/common');
const { EXPERIMENTS, runExperiment } = require('./lib/index');

const APP_FILES = ['index.html', 'css/style.css', 'js/analysis.js', 'js/app.js', 'js/decoder.js', 'js/dsp.js', 'js/encoder.js', 'js/noise.js'];

function parseArgs(argv) {
    const args = { out: null, verify: null, only: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--out') args.out = argv[++i];
        else if (a === '--verify') args.verify = argv[++i];
        else if (a === '--only') args.only = argv[++i].split(',');
        else throw new Error(`Unknown argument ${a}`);
    }
    return args;
}

function appFileHashes() {
    return APP_FILES.map(file => {
        const bytes = fs.readFileSync(path.join(DEFAULT_ROOT, file));
        return { path: file, sha256: sha256(bytes), bytes: bytes.length };
    });
}

// ---------------------------------------------------------------------------
// Specification view. Each entry reads measured values from the results;
// statuses are computed, never typed in.
// ---------------------------------------------------------------------------
const R = C.REQUIREMENTS;
const REQUIREMENT_CHECKS = [
    {
        id: 'REQ-RT-clean', requirement: R.cleanRoundTripExact, test: 'IT-RT-01/02/05/06/09',
        statement: 'clean, well-formed sequences (pauses >= 50 ms) decode exactly',
        evidence: ['roundtrip.all-keys', 'roundtrip.pairs', 'roundtrip.triples', 'roundtrip.long-random', 'roundtrip.duration-amplitude'],
        measure: r => ({
            allKeys: `${r['roundtrip.all-keys'].measured.exact}/12`,
            pairsAt50to100: [50, 60, 80, 100].map(p => r['roundtrip.pairs'].measured.byPause[p].exact),
            triples: r['roundtrip.triples'].measured.byConfig.map(c => c.exact),
            longRandomExact: [r['roundtrip.long-random'].measured.harnessGenerator.exactSequenceAccuracy, r['roundtrip.long-random'].measured.appEncoder.exactSequenceAccuracy],
            durationAmplitude: `${r['roundtrip.duration-amplitude'].measured.exact}/${r['roundtrip.duration-amplitude'].measured.total}`
        }),
        met: m => m.allKeys === '12/12' && m.pairsAt50to100.every(v => v === 144) && m.triples.every(v => v === 1728) &&
            m.longRandomExact.every(v => v === 1) && m.durationAmplitude === '420/420'
    },
    {
        id: 'REQ-RT-pause40', requirement: R.minInterDigitPauseMs, test: 'IT-RT-03',
        statement: 'repeated digits separated by a 40 ms pause are both detected',
        evidence: ['roundtrip.pairs', 'roundtrip.repeated-alignment'],
        measure: r => ({ pairsAt40ms: r['roundtrip.pairs'].measured.byPause[40].exact, of: 144, repeatedAllOffsets40ms: r['roundtrip.repeated-alignment'].measured.byPause[40].fraction }),
        met: m => m.pairsAt40ms === 144
    },
    {
        id: 'REQ-TF-accept40ms', requirement: R.minAcceptDurationMs, test: 'IT-TF-01',
        statement: '40 ms tones are accepted (all keys, all onset alignments)',
        evidence: ['timing.min-duration'],
        measure: r => r['timing.min-duration'].measured.fullOffsetCheck[40],
        met: m => m.accepted === m.total
    },
    {
        id: 'REQ-TF-reject20ms', requirement: R.maxRejectDurationMs, test: 'IT-TF-02',
        statement: '20 ms tones are rejected',
        evidence: ['timing.min-duration'],
        measure: r => r['timing.min-duration'].measured.fullOffsetCheck[20],
        met: m => m.accepted === 0
    },
    {
        id: 'REQ-TF-accept1.5', requirement: R.frequencyAccept, test: 'IT-TF-04',
        statement: 'deviations within ±1.5 % are accepted',
        evidence: ['timing.deviation-map', 'timing.dead-spot-robustness'],
        measure: r => ({ deadSpots: r['timing.deviation-map'].measured.deadSpots.map(d => `${d.key}@${d.deviation}`), worstRandomised: r['timing.dead-spot-robustness'].measured.worst }),
        met: m => m.deadSpots.length === 0 && m.worstRandomised === null
    },
    {
        id: 'REQ-TF-reject3.5', requirement: R.frequencyReject, test: 'IT-TF-06, IT-NG-06',
        statement: 'deviations of ±3.5 % or more are rejected',
        evidence: ['timing.deviation-map', 'negative.dual-tone-grid'],
        measure: r => ({
            acceptedBeyondPerKey: Object.fromEntries(C.KEYS.map(k => [k, r['timing.deviation-map'].measured.perKey[k].acceptedBeyondRejectLimit])),
            dualGridBeyondReject: r['negative.dual-tone-grid'].measured.classes.beyondReject
        }),
        met: m => Object.values(m.acceptedBeyondPerKey).every(v => v === 0) && m.dualGridBeyondReject === 0
    },
    {
        id: 'REQ-NG-noise', requirement: R.noiseOnlyDigits, test: 'IT-NG-02',
        statement: 'noise-only input produces no digits (any sigma)',
        evidence: ['negative.noise-only'],
        measure: r => Object.fromEntries(Object.entries(r['negative.noise-only'].measured.bySigma).map(([k, v]) => [k, { sigma: v.sigma, falseDigits: v.falseDigits, falseAlarmsPerMinute: v.falseAlarmsPerMinute }])),
        met: m => Object.values(m).every(v => v.falseDigits === 0)
    },
    {
        id: 'REQ-NG-single', requirement: R.singleToneDigits, test: 'IT-NG-04',
        statement: 'a single tone never decodes as a digit',
        evidence: ['negative.single-frequency'],
        measure: r => ({
            nominalEmitting: Object.fromEntries(Object.entries(r['negative.single-frequency'].measured.nominal).map(([f, v]) => [f, v.phasesEmittingDigits])),
            sweepEmitting: r['negative.single-frequency'].measured.sweepClean.emitting
        }),
        met: m => Object.values(m.nominalEmitting).every(v => v === 0) && m.sweepEmitting === 0
    },
    {
        id: 'REQ-NG-alias', requirement: R.aliasImageDigits, test: 'IT-NG-09',
        statement: 'content above 4 kHz never decodes as a digit',
        evidence: ['negative.aliasing'],
        measure: r => Object.fromEntries(Object.entries(r['negative.aliasing'].measured.byRate).map(([rate, v]) => [rate, `${v.imageOnly.decodedAsKey}/${v.imageOnly.tested}`])),
        met: m => Object.values(m).every(v => v.startsWith('0/'))
    },
    {
        id: 'REQ-WR-passband', requirement: R.resamplerPassbandDb, test: 'IT-WR-04',
        statement: 'resampler gain within ±0.5 dB across the DTMF band',
        evidence: ['wav.passband-alias'],
        measure: r => Object.fromEntries(Object.entries(r['wav.passband-alias'].measured.byRate).map(([rate, v]) => [rate, [v.passbandMinDb, v.passbandMaxDb]])),
        met: m => Object.values(m).every(([lo, hi]) => lo >= -R.resamplerPassbandDb.value && hi <= R.resamplerPassbandDb.value)
    },
    {
        id: 'REQ-WR-alias', requirement: R.resamplerAliasRejectionDb, test: 'IT-WR-06',
        statement: 'images folding into the DTMF band attenuated by >= 40 dB',
        evidence: ['wav.passband-alias'],
        measure: r => Object.fromEntries(Object.entries(r['wav.passband-alias'].measured.byRate).filter(([, v]) => v.imagesTested > 0).map(([rate, v]) => [rate, v.aliasRejectionMinDb])),
        met: m => Object.values(m).every(v => v >= R.resamplerAliasRejectionDb.value)
    },
    {
        id: 'REQ-WR-multirate', requirement: R.cleanRoundTripExact, test: 'IT-WR-01/03',
        statement: 'clean WAV input at 8-48 kHz decodes exactly on every path',
        evidence: ['wav.round-trip-8k', 'wav.multi-rate-pipeline'],
        measure: r => ({ wav8k: r['wav.round-trip-8k'].measured.decoded, multiRateAllExact: r['wav.multi-rate-pipeline'].measured.allExact }),
        met: m => m.wav8k === '0123456789*#' && m.multiRateAllExact === true
    },
    {
        id: 'REQ-NZ-highSnr', requirement: R.highSnrExactAccuracy, test: 'IT-NZ-04',
        statement: 'exact accuracy >= 0.99 at SNR >= 20 dB (protocols A and B)',
        evidence: ['noise.snr-sweep'],
        measure: r => Object.fromEntries(['A', 'B'].flatMap(P => [20, 25, 30].map(s => [`${P}@${s}dB`, r['noise.snr-sweep'].measured[P][s].confidence95.exactSequenceAccuracy]))),
        met: m => Object.values(m).every(v => v.p >= R.highSnrExactAccuracy.value)
    },
    {
        id: 'REQ-SP-realtime', requirement: R.realTimeFactorMax, test: 'IT-SP-03',
        statement: 'decoding faster than real time (machine-dependent; not part of determinism checks)',
        evidence: ['performance.processing-time'],
        measure: r => ({ decode: r['performance.processing-time'].measured.decode.realTimeFactor, decodeAudioFile: r['performance.processing-time'].measured.decodeAudioFile.realTimeFactor }),
        met: m => m.decode < 1 && m.decodeAudioFile < 1,
        deterministic: false
    }
];

function buildRequirements(results) {
    const out = [];
    for (const check of REQUIREMENT_CHECKS) {
        if (!check.evidence.every(id => results[id])) continue;
        const measured = check.measure(results);
        out.push({
            id: check.id,
            statement: check.statement,
            threshold: { value: check.requirement.value, unit: check.requirement.unit, ...(check.requirement.snrDb !== undefined ? { snrDb: check.requirement.snrDb } : {}) },
            source: check.requirement.source,
            sourceNote: check.requirement.note,
            tests: check.test,
            evidence: check.evidence.map(id => `${id}.json`),
            measured,
            status: check.met(measured) ? 'met' : 'not met',
            deterministic: check.deterministic !== false
        });
    }
    return out;
}

// Comparable view of a stored result (what must reproduce exactly).
function comparable(result) {
    return { params: result.manifest.params, seed: result.manifest.seed, codeHash: result.manifest.code && result.manifest.code.codeHash, metrics: result.metrics };
}

function verify(outDir, againstDir, ids) {
    const differences = [];
    let compared = 0;
    for (const id of ids) {
        const entry = EXPERIMENTS.find(e => e.id === id);
        if (entry.deterministic === false) continue;
        const a = report.readResult(path.join(outDir, `${id}.json`));
        const bPath = path.join(againstDir, `${id}.json`);
        if (!fs.existsSync(bPath)) {
            differences.push(`${id}: missing in ${againstDir}`);
            continue;
        }
        compared++;
        if (!isDeepStrictEqual(comparable(a), comparable(report.readResult(bPath)))) differences.push(`${id}: differs`);
    }
    const reqA = JSON.parse(fs.readFileSync(path.join(outDir, 'requirements.json'), 'utf8')).requirements.filter(r => r.deterministic);
    const reqBPath = path.join(againstDir, 'requirements.json');
    if (fs.existsSync(reqBPath)) {
        const idsA = new Set(reqA.map(r => r.id));
        const reqB = JSON.parse(fs.readFileSync(reqBPath, 'utf8')).requirements.filter(r => r.deterministic && idsA.has(r.id));
        compared++;
        if (!isDeepStrictEqual(reqA, reqB)) differences.push('requirements.json (deterministic entries): differs');
    }
    return { compared, differences };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const app = C.getIntegrationApp();
    const outDir = path.resolve(args.out || path.join(__dirname, 'baselines', app.codeHash.slice(0, 12)));
    const selected = args.only ? EXPERIMENTS.filter(e => args.only.includes(e.id)) : EXPERIMENTS;
    if (args.only && selected.length !== args.only.length) throw new Error('Unknown id in --only');

    const results = {};
    const timings = [];
    for (const entry of selected) {
        const start = process.hrtime.bigint();
        const result = await runExperiment(app, entry.id);
        const seconds = Number(process.hrtime.bigint() - start) / 1e9;
        results[entry.id] = result;
        timings.push({ id: entry.id, section: entry.section, deterministic: entry.deterministic !== false, wallSeconds: C.round(seconds, 2) });

        const manifest = report.createManifest({
            experimentId: entry.id,
            seed: { namespace: C.SEED_NAMESPACE, scheme: C.SEED_SCHEME, rootSeed: C.seedFor(entry.id) },
            params: result.params,
            app
        });
        report.writeResult(path.join(outDir, `${entry.id}.json`), {
            manifest,
            metrics: {
                kind: 'characterisation',
                section: entry.section,
                scope: result.scope,
                deterministic: entry.deterministic !== false,
                analytic: result.analytic || null,
                measured: result.measured
            }
        });
        process.stdout.write(`${entry.id.padEnd(36)} ${seconds.toFixed(2)} s\n`);
    }

    const requirements = buildRequirements(results);
    report.writeResult(path.join(outDir, 'requirements.json'), {
        manifest: report.createManifest({ experimentId: 'requirements', params: { note: 'specification view; statuses computed from the characterisation files listed as evidence' }, app }),
        metrics: { kind: 'specification' },
        requirements
    });

    const firstManifest = report.createManifest({ experimentId: 'index', app });
    report.writeResult(path.join(outDir, 'index.json'), {
        manifest: firstManifest,
        metrics: { kind: 'index' },
        applicationFiles: appFileHashes(),
        sandboxScripts: app.files,
        stubs: C.STUBS,
        seedScheme: C.SEED_SCHEME,
        environment: firstManifest.environment,
        experiments: timings,
        requirementSummary: requirements.map(r => ({ id: r.id, status: r.status, source: r.source }))
    });

    process.stdout.write(`\nwrote ${selected.length} experiments + requirements.json + index.json to ${outDir}\n`);
    for (const r of requirements) process.stdout.write(`  ${r.id.padEnd(20)} ${r.status}\n`);

    if (args.verify) {
        const { compared, differences } = verify(outDir, path.resolve(args.verify), selected.map(e => e.id));
        process.stdout.write(`\nverify against ${path.resolve(args.verify)}: ${compared} files compared, ${differences.length} differences\n`);
        for (const d of differences) process.stdout.write(`  ${d}\n`);
        if (differences.length) process.exitCode = 1;
    }
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.stack}\n`);
        process.exitCode = 1;
    });
}

module.exports = { REQUIREMENT_CHECKS, buildRequirements, comparable, verify, APP_FILES };
