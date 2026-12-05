'use strict';

/*
 * Section B: timing and frequency behaviour of the complete decoder.
 * Signals come from the harness generator (independent of the app encoder)
 * so that deviation, twist, phase and onset can be controlled.
 */

const S = require('../../harness/signals');
const C = require('./common');

const padSamples = ms => Math.floor(C.FS * ms / 1000);

// Decode one tone with options, preceded by padMs of silence plus `offset` samples.
function decodeTone(app, key, toneOptions, { padMs = 100, offset = 0 } = {}) {
    const tone = S.dtmfTone(key, toneOptions);
    return C.decode(app, S.pad(tone, { before: padSamples(padMs) + offset, after: padSamples(padMs) }));
}

function minDuration(app, p = { durationsMs: C.grid(1, 60, 1), offsets: C.grid(0, 70, 10), amplitude: 0.5, padMs: 100, fullOffsetCheckMs: [20, 40] }) {
    const perKey = {};
    for (const key of C.KEYS) {
        const acceptedAt = p.durationsMs.map(ms => p.offsets.map(offset =>
            decodeTone(app, key, { ms, amplitude: p.amplitude }, { padMs: p.padMs, offset }) === key));
        const atZero = p.durationsMs.find((ms, i) => acceptedAt[i][0]) ?? null;
        let alwaysFrom = null;
        for (let i = p.durationsMs.length - 1; i >= 0 && acceptedAt[i].every(Boolean); i--) alwaysFrom = p.durationsMs[i];
        let neverUpTo = null;
        for (let i = 0; i < p.durationsMs.length && acceptedAt[i].every(v => !v); i++) neverUpTo = p.durationsMs[i];
        perKey[key] = { minAcceptedMsAtOffset0: atZero, acceptedAtAllOffsetsFromMs: alwaysFrom, rejectedAtAllOffsetsUpToMs: neverUpTo };
    }

    // Exhaustive alignment check at specific durations (all 80 hop phases).
    const fullCheck = {};
    for (const ms of p.fullOffsetCheckMs) {
        let accepted = 0;
        let total = 0;
        for (const key of C.KEYS) {
            for (let offset = 0; offset < C.HOP; offset++) {
                total++;
                if (decodeTone(app, key, { ms, amplitude: p.amplitude }, { padMs: p.padMs, offset }) === key) accepted++;
            }
        }
        fullCheck[ms] = { accepted, total, fraction: C.round(accepted / total) };
    }

    return {
        id: 'timing.min-duration',
        scope: 'clean',
        params: { ...p, durationsMs: '1..60 step 1', offsets: '0..70 step 10' },
        analytic: {
            note: 'Two consecutive valid 320-sample frames are needed. A frame is valid if RMS >= 0.015 and each group is dominant, ' +
                'which can hold for a frame only partly filled with tone (RMS of m tone samples ~ (A/2) sqrt(m/320)), ' +
                'so tones much shorter than one frame (40 ms) can be accepted.'
        },
        measured: { perKey, fullOffsetCheck: fullCheck }
    };
}

// Deviation map: both tones scaled by (1 + d), d = i / 1000 for i in [from, to].
function deviationMap(app, p = { fromPermille: -100, toPermille: 100, toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const deviations = C.grid(p.fromPermille, p.toPermille, 1, 0.001);
    const perKey = {};
    const acceptPct = C.REQUIREMENTS.frequencyAccept.value;
    const rejectPct = C.REQUIREMENTS.frequencyReject.value;

    for (const key of C.KEYS) {
        const accepted = deviations.map(d => decodeTone(app, key, { ms: p.toneMs, amplitude: p.amplitude, deviation: d }, { padMs: p.padMs }) === key);
        const zero = deviations.indexOf(0);
        let lo = zero;
        while (lo - 1 >= 0 && accepted[lo - 1]) lo--;
        let hi = zero;
        while (hi + 1 < deviations.length && accepted[hi + 1]) hi++;
        perKey[key] = {
            map: accepted.map(v => (v ? '1' : '0')).join(''),
            contiguousAcceptFrom: accepted[zero] ? deviations[lo] : null,
            contiguousAcceptTo: accepted[zero] ? deviations[hi] : null,
            rejectedWithinAcceptBand: deviations.filter((d, i) => Math.abs(d) <= acceptPct + 1e-12 && !accepted[i]),
            acceptedBeyondRejectLimit: deviations.filter((d, i) => Math.abs(d) >= rejectPct - 1e-12 && accepted[i]).length
        };
    }

    // Analytic context for dead spots: offset (in bins) of each shifted tone
    // from the centre of the bin the decoder measures for it.
    const deadSpots = [];
    for (const key of C.KEYS) {
        const { low, high } = S.keyFrequencies(key);
        for (const d of perKey[key].rejectedWithinAcceptBand) {
            deadSpots.push({
                key,
                deviation: d,
                lowBinOffset: C.round(C.binOffset(low * (1 + d), low), 4),
                highBinOffset: C.round(C.binOffset(high * (1 + d), high), 4)
            });
        }
    }

    return {
        id: 'timing.deviation-map',
        scope: 'clean',
        params: { ...p, deviations: `${p.fromPermille / 10}% .. ${p.toPermille / 10}% step 0.1%`, onsetOffset: 0, phase: 0 },
        analytic: {
            note: 'Rectangular-window Goertzel bins have nulls 1 bin (25 Hz) from their centre. A shifted tone near such a null ' +
                'loses most of its measured power, so the dominance test can fail inside the accept band.'
        },
        measured: { deviations: { from: deviations[0], to: deviations[deviations.length - 1], step: 0.001 }, perKey, deadSpots }
    };
}

// One group shifted, the other nominal. 1633 Hz cannot be tested: every key
// in that column (A-D) is rejected by design.
function perFrequencyDeviation(app, p = { fromPermille: -400, toPermille: 400, stepPermille: 5, toneMs: 200, padMs: 100 }) {
    const deviations = C.grid(p.fromPermille, p.toPermille, p.stepPermille, 0.001);
    const cases = [
        { frequency: 697, key: '2', group: 'low' }, { frequency: 770, key: '5', group: 'low' },
        { frequency: 852, key: '8', group: 'low' }, { frequency: 941, key: '0', group: 'low' },
        { frequency: 1209, key: '4', group: 'high' }, { frequency: 1336, key: '5', group: 'high' },
        { frequency: 1477, key: '6', group: 'high' }
    ];
    const perFrequency = {};
    for (const c of cases) {
        const accepted = deviations.map(d => decodeTone(app, c.key, {
            ms: p.toneMs,
            deviationLow: c.group === 'low' ? d : 0,
            deviationHigh: c.group === 'high' ? d : 0
        }, { padMs: p.padMs }) === c.key);
        const zero = deviations.indexOf(0);
        let lo = zero;
        while (lo - 1 >= 0 && accepted[lo - 1]) lo--;
        let hi = zero;
        while (hi + 1 < deviations.length && accepted[hi + 1]) hi++;
        const acceptedDeviations = deviations.filter((d, i) => accepted[i]);
        perFrequency[c.frequency] = {
            key: c.key,
            map: accepted.map(v => (v ? '1' : '0')).join(''),
            contiguousAcceptFrom: deviations[lo],
            contiguousAcceptTo: deviations[hi],
            contiguousAcceptFromHz: C.round(c.frequency * (1 + deviations[lo]), 2),
            contiguousAcceptToHz: C.round(c.frequency * (1 + deviations[hi]), 2),
            // Farthest accepted point on each side, gaps allowed (the metric used in the P0 exploration).
            farthestAccepted: Math.min(...acceptedDeviations),
            farthestAcceptedAbove: Math.max(...acceptedDeviations)
        };
    }
    return {
        id: 'timing.per-frequency-deviation',
        scope: 'clean',
        params: { ...p, deviations: `${p.fromPermille / 10}% .. ${p.toPermille / 10}% step ${p.stepPermille / 10}%` },
        measured: { perFrequency, notTestable: { 1633: 'no supported key uses 1633 Hz (A-D are rejected)' } }
    };
}

// Acceptance inside the ±1.5 % band with random phases and onset offsets.
function deadSpotRobustness(app, p = { fromPermille: -15, toPermille: 15, trials: 16, toneMs: 100, padMs: 50 }) {
    const id = 'timing.dead-spot-robustness';
    const deviations = C.grid(p.fromPermille, p.toPermille, 1, 0.001);
    const perKey = {};
    let worst = null;
    for (const key of C.KEYS) {
        const fractions = deviations.map(d => {
            const rng = C.rngFor(id, key, d);
            let ok = 0;
            for (let t = 0; t < p.trials; t++) {
                const got = decodeTone(app, key, {
                    ms: p.toneMs, deviation: d,
                    phaseLow: rng.uniform(0, 2 * Math.PI), phaseHigh: rng.uniform(0, 2 * Math.PI)
                }, { padMs: p.padMs, offset: rng.int(C.HOP) });
                if (got === key) ok++;
            }
            return ok / p.trials;
        });
        const weak = deviations.map((d, i) => ({ deviation: d, acceptedFraction: C.round(fractions[i], 4) }))
            .filter(x => x.acceptedFraction < 1);
        perKey[key] = { pointsBelowFullAcceptance: weak };
        for (const w of weak) {
            if (!worst || w.acceptedFraction < worst.acceptedFraction) worst = { key, ...w };
        }
    }
    return {
        id,
        scope: 'clean',
        params: { ...p, deviations: '-1.5% .. +1.5% step 0.1%', randomised: 'phaseLow, phaseHigh ~ U(0, 2pi); onset offset ~ U{0..79}' },
        measured: { perKey, worst }
    };
}

function alignmentPhase(app, p = { offsets: C.grid(0, 79, 1), toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const id = 'timing.alignment-phase';
    const failures = [];
    let total = 0;
    for (const key of C.KEYS) {
        const rng = C.rngFor(id, key);
        for (const offset of p.offsets) {
            total++;
            const phaseLow = rng.uniform(0, 2 * Math.PI);
            const phaseHigh = rng.uniform(0, 2 * Math.PI);
            const got = decodeTone(app, key, { ms: p.toneMs, amplitude: p.amplitude, phaseLow, phaseHigh }, { padMs: p.padMs, offset });
            if (got !== key) failures.push({ key, offset, phaseLow: C.round(phaseLow), phaseHigh: C.round(phaseHigh), decoded: got });
        }
    }
    return { id, scope: 'clean', params: { ...p, offsets: '0..79 step 1' }, measured: { exact: total - failures.length, total, failures } };
}

function twist(app, p = { fromDb: -40, toDb: 40, stepDb: 2, toneMs: 200, amplitude: 0.5, padMs: 100 }) {
    const twists = C.grid(p.fromDb, p.toDb, p.stepDb);
    const acceptedKeys = {};
    for (const t of twists) {
        acceptedKeys[t] = C.KEYS.filter(key =>
            decodeTone(app, key, { ms: p.toneMs, amplitude: p.amplitude, twistDb: t }, { padMs: p.padMs }) === key).join('');
    }
    let lo = twists.indexOf(0);
    while (lo - 1 >= 0 && acceptedKeys[twists[lo - 1]].length === 12) lo--;
    let hi = twists.indexOf(0);
    while (hi + 1 < twists.length && acceptedKeys[twists[hi + 1]].length === 12) hi++;
    return {
        id: 'timing.twist',
        scope: 'clean',
        params: { ...p, definition: 'twist = 20 log10(ampLow / ampHigh), geometric mean amplitude A/2' },
        measured: { acceptedKeys, allKeysAcceptedFromDb: twists[lo], allKeysAcceptedToDb: twists[hi] }
    };
}

module.exports = { minDuration, deviationMap, perFrequencyDeviation, deadSpotRobustness, alignmentPhase, twist, decodeTone };
