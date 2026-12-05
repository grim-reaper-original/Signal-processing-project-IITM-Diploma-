'use strict';

/*
 * Registry of P2 experiments. Each entry runs with its default parameters;
 * the integration tests and generate-baseline.js both use these entries, so
 * the stored baseline is produced by exactly the code the tests exercise.
 */

const roundtrip = require('./roundtrip');
const timing = require('./timing');
const negative = require('./negative');
const wavResampling = require('./wav-resampling');
const noise = require('./noise');
const sensitivity = require('./sensitivity');

const EXPERIMENTS = [
    { id: 'roundtrip.all-keys', section: 'A', run: roundtrip.allKeys },
    { id: 'roundtrip.pairs', section: 'A', run: roundtrip.pairs },
    { id: 'roundtrip.triples', section: 'A', run: roundtrip.triples },
    { id: 'roundtrip.long-random', section: 'A', run: roundtrip.longRandom },
    { id: 'roundtrip.repeated-digits', section: 'A', run: roundtrip.repeatedDigits },
    { id: 'roundtrip.repeated-alignment', section: 'A', run: roundtrip.repeatedAlignment },
    { id: 'roundtrip.duration-amplitude', section: 'A', run: roundtrip.durationAmplitude },
    { id: 'timing.min-duration', section: 'B', run: timing.minDuration },
    { id: 'timing.deviation-map', section: 'B', run: timing.deviationMap },
    { id: 'timing.per-frequency-deviation', section: 'B', run: timing.perFrequencyDeviation },
    { id: 'timing.dead-spot-robustness', section: 'B', run: timing.deadSpotRobustness },
    { id: 'timing.alignment-phase', section: 'B', run: timing.alignmentPhase },
    { id: 'timing.twist', section: 'B', run: timing.twist },
    { id: 'negative.noise-only', section: 'C', run: negative.noiseOnly },
    { id: 'negative.single-frequency', section: 'C', run: negative.singleFrequency },
    { id: 'negative.dual-tone-grid', section: 'C', run: negative.dualGrid },
    { id: 'negative.out-of-band-interference', section: 'C', run: negative.outOfBandInterference },
    { id: 'negative.aliasing', section: 'C', run: negative.aliasing },
    { id: 'wav.round-trip-8k', section: 'D', run: wavResampling.wavRoundTrip },
    { id: 'wav.multi-rate-pipeline', section: 'D', run: wavResampling.multiRate },
    { id: 'wav.passband-alias', section: 'D', run: wavResampling.passbandAlias },
    { id: 'noise.snr-sweep', section: 'E', run: noise.snrSweep },
    { id: 'noise.app-experiment', section: 'E', run: noise.appNoiseExperiment },
    { id: 'sensitivity.min-amplitude-clean', section: 'F', run: sensitivity.minAmplitudeClean },
    { id: 'sensitivity.min-amplitude-noisy', section: 'F', run: sensitivity.minAmplitudeNoisy },
    { id: 'performance.processing-time', section: 'F', run: sensitivity.processingTime, deterministic: false }
];

const cache = new Map();

// Run (once per process) and return an experiment's result.
async function runExperiment(app, id) {
    if (!cache.has(id)) {
        const entry = EXPERIMENTS.find(e => e.id === id);
        if (!entry) throw new Error(`Unknown experiment ${id}`);
        const result = await entry.run(app);
        if (result.id !== id) throw new Error(`Experiment ${id} returned id ${result.id}`);
        cache.set(id, result);
    }
    return cache.get(id);
}

module.exports = { EXPERIMENTS, runExperiment };
