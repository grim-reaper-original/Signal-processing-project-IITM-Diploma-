'use strict';

/*
 * Section E: noise robustness.
 *
 * Protocol A ("original"): exactly what noise.js does per trial:
 *   tone = generateDTMFTone(key, 100, 0.35); noisy = addAWGN(tone, snr);
 *   decodeAudioSamples(noisy). No silence around the tone. The app's own
 *   Box-Muller generator is driven by a seeded Math.random.
 * Protocol B ("padded"): the same tone with 100 ms of silence before and
 *   after; white noise over the WHOLE buffer with
 *   sigma = RMS(tone) / 10^(snr/20), i.e. SNR measured against the tone, not
 *   against the padded buffer. Noise from the harness Rng.
 *
 * Keys are balanced (every key equally often) and every trial has its own
 * derived seed, so conditions are independent and reproducible.
 */

const S = require('../../harness/signals');
const M = require('../../harness/metrics');
const { Rng } = require('../../harness/rng');
const C = require('./common');

function runTrial(app, protocol, key, snr, seed, p) {
    const tone = C.appTone(app, key, p.toneMs, p.amplitude);
    if (protocol === 'A') {
        const noisy = app.withRandom(new Rng(seed), () => app.api.addAWGN(tone, snr));
        return C.decode(app, noisy);
    }
    const sigma = S.rms(tone) / Math.pow(10, snr / 20);
    const padded = C.padMs(tone, p.padMs, p.padMs);
    return C.decode(app, S.addWhiteNoise(padded, sigma, new Rng(seed)));
}

function snrSweep(app, p = {
    snrsDb: C.grid(-10, 30, 5), protocols: ['A', 'B'], seeds: 3, trialsPerKeyPerSeed: 10,
    toneMs: 100, amplitude: 0.35, padMs: 100
}) {
    const id = 'noise.snr-sweep';
    const results = {};
    for (const protocol of p.protocols) {
        results[protocol] = {};
        for (const snr of p.snrsDb) {
            const pooled = new M.DetectionStats();
            const perSeed = [];
            for (let s = 0; s < p.seeds; s++) {
                const seedStats = new M.DetectionStats();
                for (const key of C.KEYS) {
                    for (let t = 0; t < p.trialsPerKeyPerSeed; t++) {
                        const hyp = runTrial(app, protocol, key, snr, C.seedFor(id, protocol, snr, s, key, t), p);
                        pooled.add(key, hyp);
                        seedStats.add(key, hyp);
                    }
                }
                const c = seedStats.summary().counts;
                perSeed.push({ seedIndex: s, trials: c.trials, exact: c.exactMatches, misses: c.deletions, substitutions: c.substitutions, insertions: c.insertions });
            }
            results[protocol][snr] = { ...C.statsSummary(pooled), perSeed };
        }
    }
    return {
        id,
        scope: 'noisy',
        params: {
            ...p,
            protocolA: 'generateDTMFTone(key, 100, 0.35) -> addAWGN(snr) [app noise, seeded Math.random] -> decodeAudioSamples; no padding',
            protocolB: '100 ms silence + tone + 100 ms silence; harness white noise over whole buffer, sigma = RMS(tone)/10^(snr/20)',
            trialSeed: 'deriveSeed("P2", "noise.snr-sweep", protocol, snr, seedIndex, key, trial)',
            sigmaAtSnr: Object.fromEntries(p.snrsDb.map(snr => [snr, C.round(0.35 / 2 / Math.pow(10, snr / 20), 6)]))
        },
        analytic: {
            note: 'In protocol B the silent padding contains noise of the same sigma. When sigma >= 0.015 (SNR <= ~21 dB here) ' +
                'noise-only frames pass the RMS gate and can produce false insertions; for sigma well below 0.015 they cannot.',
            gateCrossingSnrDb: C.round(20 * Math.log10(0.175 / 0.015), 3)
        },
        measured: results
    };
}

// Exact replica of noise.js runNoiseExperiment's inner loop (same random draw order).
function replicateAppExperiment(app, maxSnr, trials) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
    const sandboxMath = app.get('Math'); // Math.random routed to the installed seeded Rng
    const out = [];
    for (let snr = -5; snr <= maxSnr; snr += 5) {
        let correct = 0;
        let incorrect = 0;
        let missed = 0;
        for (let t = 0; t < trials; t++) {
            const key = keys[Math.floor(sandboxMath.random() * keys.length)];
            const noisy = app.api.addAWGN(app.api.generateDTMFTone(key, 100, 0.35), snr);
            const got = app.api.decodeAudioSamples(noisy).sequence;
            if (got === key) correct++;
            else if (!got) missed++;
            else incorrect++;
        }
        out.push({ snr, correct, incorrect, missed });
    }
    return out;
}

// Runs the application's own runNoiseExperiment() (noise.js) with a seeded
// Math.random and reads its console output and DOM stubs.
function appNoiseExperiment(app, p = { maxSnrDb: 30, trials: 50, seedLabel: 0 }) {
    const id = 'noise.app-experiment';
    const seed = C.seedFor(id, p.seedLabel);

    app.document.getElementById('snr').value = String(p.maxSnrDb);
    app.document.getElementById('trials').value = String(p.trials);
    const logStart = app.logs.length;
    app.withRandom(new Rng(seed), () => app.api.runNoiseExperiment());
    const lines = app.logs.slice(logStart)
        .map(l => String(l.args[0]))
        .filter(l => l.startsWith('SNR: '));
    const parsed = lines.map(line => {
        const m = /SNR: (-?\d+) dB \| Correct: (\d+) \| Incorrect: (\d+) \| Missed: (\d+)/.exec(line);
        return { snr: Number(m[1]), correct: Number(m[2]), incorrect: Number(m[3]), missed: Number(m[4]) };
    });
    const replica = app.withRandom(new Rng(seed), () => replicateAppExperiment(app, p.maxSnrDb, p.trials));

    return {
        id,
        scope: 'noisy',
        params: { ...p, seed, chart: C.STUBS.Chart, note: 'key chosen by Math.random as in noise.js, so keys are not balanced' },
        measured: {
            appOutput: parsed,
            appStatus: app.document.getElementById('noiseStatus').textContent,
            appAccuracyElement: app.document.getElementById('accuracy').textContent,
            replicaOutput: replica,
            replicaMatchesApp: JSON.stringify(replica) === JSON.stringify(parsed)
        }
    };
}

module.exports = { snrSweep, appNoiseExperiment, runTrial };
