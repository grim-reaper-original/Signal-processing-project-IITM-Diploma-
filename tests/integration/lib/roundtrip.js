'use strict';

/*
 * Section A: clean round trips through the complete pipeline
 *   generate (application encoder or harness generator) -> pad with silence
 *   -> decodeAudioSamples (framing, validation, state machine).
 * All signals here are noise-free; passing them says nothing about noise
 * robustness (see noise.js).
 */

const S = require('../../harness/signals');
const M = require('../../harness/metrics');
const { DetectionStats } = M;
const C = require('./common');

function allKeys(app, p = { toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const decoded = {};
    for (const key of C.KEYS) {
        decoded[key] = C.decode(app, C.padMs(C.appTone(app, key, p.toneMs, p.amplitude), p.padMs, p.padMs));
    }
    return {
        id: 'roundtrip.all-keys',
        scope: 'clean',
        params: { ...p, encoder: 'generateDTMFTone (application)' },
        measured: { decoded, exact: C.KEYS.filter(k => decoded[k] === k).length, total: C.KEYS.length }
    };
}

function pairs(app, p = { pausesMs: [0, 10, 20, 30, 40, 45, 50, 60, 80, 100], toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const byPause = {};
    for (const pause of p.pausesMs) {
        const failures = [];
        for (const a of C.KEYS) {
            for (const b of C.KEYS) {
                const got = C.decode(app, C.padMs(C.appSequence(app, a + b, p.toneMs, pause, p.amplitude), p.padMs, p.padMs));
                if (got !== a + b) failures.push({ sequence: a + b, decoded: got });
            }
        }
        byPause[pause] = { exact: 144 - failures.length, total: 144, failures };
    }
    return {
        id: 'roundtrip.pairs',
        scope: 'clean',
        params: { ...p, encoder: 'generateSequence (application)' },
        measured: { byPause }
    };
}

function triples(app, p = { configs: [{ toneMs: 50, pauseMs: 50 }, { toneMs: 100, pauseMs: 60 }], amplitude: 0.5, padMs: 100 }) {
    const byConfig = [];
    for (const cfg of p.configs) {
        const failures = [];
        let total = 0;
        for (const a of C.KEYS) {
            for (const b of C.KEYS) {
                for (const c of C.KEYS) {
                    total++;
                    const seq = a + b + c;
                    const got = C.decode(app, C.padMs(C.appSequence(app, seq, cfg.toneMs, cfg.pauseMs, p.amplitude), p.padMs, p.padMs));
                    if (got !== seq) failures.push({ sequence: seq, decoded: got });
                }
            }
        }
        byConfig.push({ ...cfg, exact: total - failures.length, total, failures });
    }
    return { id: 'roundtrip.triples', scope: 'clean', params: { ...p, encoder: 'generateSequence (application)' }, measured: { byConfig } };
}

// Long random sequences with random timing, amplitude, phase and onset
// offset (harness generator), plus the same digits through the app encoder.
function longRandom(app, p = {
    seeds: 5, digits: 100, toneMs: [40, 200], pauseMs: [60, 200], amplitude: [0.1, 1],
    maxOnsetOffset: 79, padMs: 100, appEncoder: { toneMs: 100, pauseMs: 100, amplitude: 0.5 }
}) {
    const id = 'roundtrip.long-random';
    const stats = new DetectionStats();
    const appStats = new DetectionStats();
    const perSeed = [];

    for (let s = 0; s < p.seeds; s++) {
        const rng = C.rngFor(id, s);
        const keys = [];
        const parts = [S.silence({ ms: p.padMs }), new Float32Array(rng.int(p.maxOnsetOffset + 1))];
        for (let d = 0; d < p.digits; d++) {
            const key = rng.pick(C.KEYS);
            keys.push(key);
            parts.push(S.dtmfTone(key, {
                ms: rng.uniform(...p.toneMs),
                amplitude: rng.uniform(...p.amplitude),
                phaseLow: rng.uniform(0, 2 * Math.PI),
                phaseHigh: rng.uniform(0, 2 * Math.PI)
            }));
            if (d < p.digits - 1) parts.push(S.silence({ ms: rng.uniform(...p.pauseMs) }));
        }
        parts.push(S.silence({ ms: p.padMs }));
        const reference = keys.join('');
        const got = C.decode(app, S.concat(...parts));
        const a = stats.add(reference, got);

        const e = p.appEncoder;
        const gotApp = C.decode(app, C.padMs(C.appSequence(app, reference, e.toneMs, e.pauseMs, e.amplitude), p.padMs, p.padMs));
        const b = appStats.add(reference, gotApp);

        perSeed.push({
            seedIndex: s,
            seed: C.seedFor(id, s),
            reference,
            harness: { exact: got === reference, distance: a.distance },
            appEncoder: { exact: gotApp === reference, distance: b.distance }
        });
    }

    return {
        id,
        scope: 'clean',
        params: p,
        measured: { harnessGenerator: C.statsSummary(stats), appEncoder: C.statsSummary(appStats), perSeed }
    };
}

// Repeated digits "kk" for every pause from 0 to 100 ms (1 ms steps), onset aligned.
function repeatedDigits(app, p = { pausesMs: C.grid(0, 100, 1), toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const perKey = {};
    for (const key of C.KEYS) {
        const outcomes = p.pausesMs.map(pause =>
            C.decode(app, C.padMs(C.appSequence(app, key + key, p.toneMs, pause, p.amplitude), p.padMs, p.padMs)));
        const ok = outcomes.map(o => o === key + key);
        // Smallest pause from which every larger grid pause also succeeds.
        let minReliable = null;
        for (let i = ok.length - 1; i >= 0 && ok[i]; i--) minReliable = p.pausesMs[i];
        const firstSuccess = p.pausesMs[ok.indexOf(true)] ?? null;
        perKey[key] = {
            firstSuccessMs: firstSuccess,
            minReliablePauseMs: minReliable,
            nonMonotonic: firstSuccess !== minReliable,
            failureOutputs: [...new Set(outcomes.filter((o, i) => !ok[i]))]
        };
    }
    const reliable = Object.values(perKey).map(v => v.minReliablePauseMs);
    return {
        id: 'roundtrip.repeated-digits',
        scope: 'clean',
        params: { ...p, pausesMs: `0..100 step 1` },
        analytic: {
            note: 'Re-arming needs 2 consecutive invalid frames. A gap of P samples always contains at least ' +
                'floor((P - 320) / 80) whole frames on the 80-sample hop grid, so P >= 480 samples (60 ms) ' +
                'guarantees two fully silent frames for any alignment (50 ms if the gap starts on the hop grid). ' +
                'Shorter gaps can still work when partial frames fail the dominance test.',
            sufficientPauseMsAnyAlignment: 60,
            sufficientPauseMsAligned: 50
        },
        measured: { perKey, worstMinReliablePauseMs: Math.max(...reliable), bestMinReliablePauseMs: Math.min(...reliable) }
    };
}

// Same repeated-digit test across onset offsets (frame alignment).
function repeatedAlignment(app, p = { pausesMs: [40, 45, 50, 55, 60], offsets: C.grid(0, 79, 1), toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const byPause = {};
    for (const pause of p.pausesMs) {
        let ok = 0;
        let total = 0;
        const failingKeys = new Set();
        for (const key of C.KEYS) {
            const x = C.appSequence(app, key + key, p.toneMs, pause, p.amplitude);
            for (const offset of p.offsets) {
                total++;
                if (C.decode(app, S.pad(x, { before: C.FS * p.padMs / 1000 + offset, after: C.FS * p.padMs / 1000 })) === key + key) ok++;
                else failingKeys.add(key);
            }
        }
        byPause[pause] = { correct: ok, total, fraction: C.round(ok / total), failingKeys: [...failingKeys] };
    }
    return { id: 'roundtrip.repeated-alignment', scope: 'clean', params: { ...p, offsets: '0..79 step 1' }, measured: { byPause } };
}

function durationAmplitude(app, p = { durationsMs: [40, 50, 70, 100, 200, 500, 1000], amplitudes: [0.04, 0.1, 0.25, 0.5, 1], padMs: 100 }) {
    const failures = [];
    let total = 0;
    for (const d of p.durationsMs) {
        for (const a of p.amplitudes) {
            for (const key of C.KEYS) {
                total++;
                const got = C.decode(app, C.padMs(C.appTone(app, key, d, a), p.padMs, p.padMs));
                if (got !== key) failures.push({ key, durationMs: d, amplitude: a, decoded: got });
            }
        }
    }
    return {
        id: 'roundtrip.duration-amplitude',
        scope: 'clean',
        params: p,
        measured: { exact: total - failures.length, total, failures }
    };
}

module.exports = { allKeys, pairs, triples, longRandom, repeatedDigits, repeatedAlignment, durationAmplitude };
