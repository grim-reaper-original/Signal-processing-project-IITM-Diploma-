'use strict';

/*
 * Performance metrics, as defined in the verification plan (section 3).
 *
 *   alignment      minimum-edit-distance alignment -> hits H, substitutions S,
 *                  deletions D (misses), insertions I
 *   TPR            sum(H) / sum(n_ref)
 *   miss rate      sum(D) / sum(n_ref)
 *   substitution   sum(S) / sum(n_ref)
 *   insertion rate sum(I) / sum(n_ref)
 *   DER            sum(S + D + I) / sum(n_ref)
 *   ESA            fraction of trials whose output equals the reference
 *   precision      sum(H) / sum(n_hyp)
 *   FPR            negative trials (empty reference) with any output / negative trials
 *   FAR            false digits per minute of negative-trial audio
 *
 * Undefined ratios (zero denominator) are reported as null, never NaN.
 */

const Z95 = 1.959963984540054;

function toSymbols(value) {
    if (typeof value === 'string') return Array.from(value);
    if (Array.isArray(value)) return value;
    throw new TypeError('Expected a string or an array of symbols');
}

// Levenshtein alignment with unit costs. On ties the backtrace prefers
// match/substitution, then deletion, then insertion (deterministic).
function align(reference, hypothesis) {
    const ref = toSymbols(reference);
    const hyp = toSymbols(hypothesis);
    const R = ref.length;
    const H = hyp.length;

    const d = Array.from({ length: R + 1 }, () => new Uint32Array(H + 1));
    for (let i = 0; i <= R; i++) d[i][0] = i;
    for (let j = 0; j <= H; j++) d[0][j] = j;

    for (let i = 1; i <= R; i++) {
        for (let j = 1; j <= H; j++) {
            const diagonal = d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
            d[i][j] = Math.min(diagonal, d[i - 1][j] + 1, d[i][j - 1] + 1);
        }
    }

    const ops = [];
    let i = R;
    let j = H;

    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 &&
            d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
            ops.push({
                op: ref[i - 1] === hyp[j - 1] ? 'match' : 'sub',
                ref: ref[i - 1],
                hyp: hyp[j - 1]
            });
            i--;
            j--;
        } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
            ops.push({ op: 'del', ref: ref[i - 1], hyp: null });
            i--;
        } else {
            ops.push({ op: 'ins', ref: null, hyp: hyp[j - 1] });
            j--;
        }
    }

    ops.reverse();

    const count = name => ops.filter(o => o.op === name).length;

    return {
        hits: count('match'),
        substitutions: count('sub'),
        deletions: count('del'),
        insertions: count('ins'),
        distance: d[R][H],
        ops
    };
}

function ratio(numerator, denominator) {
    return denominator > 0 ? numerator / denominator : null;
}

// Wilson score interval for a binomial proportion. Returns null for n = 0.
function wilson(k, n, z = Z95) {
    if (!Number.isInteger(k) || !Number.isInteger(n) || k < 0 || n < 0 || k > n) {
        throw new RangeError(`invalid proportion ${k}/${n}`);
    }
    if (n === 0) return null;

    const p = k / n;
    const z2 = z * z;
    const denominator = 1 + z2 / n;
    const centre = (p + z2 / (2 * n)) / denominator;
    const half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denominator;

    return {
        k,
        n,
        p,
        lo: Math.max(0, centre - half),
        hi: Math.min(1, centre + half)
    };
}

// erf via Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7).
function erf(x) {
    const sign = x < 0 ? -1 : 1;
    const a = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * a);
    const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 +
        t * (-1.453152027 + t * 1.061405429))));
    return sign * (1 - poly * Math.exp(-a * a));
}

function normalCdf(z) {
    return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Pooled two-proportion z-test (two-sided).
function twoProportionZTest(k1, n1, k2, n2) {
    wilson(k1, n1);
    wilson(k2, n2);
    if (n1 === 0 || n2 === 0) {
        throw new RangeError('both samples must be non-empty');
    }

    const p1 = k1 / n1;
    const p2 = k2 / n2;
    const pooled = (k1 + k2) / (n1 + n2);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));

    if (se === 0) {
        return { p1, p2, z: 0, pValue: p1 === p2 ? 1 : 0 };
    }

    const z = (p1 - p2) / se;
    return { p1, p2, z, pValue: Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))) };
}

// Accumulates per-trial results and produces the plan's metrics.
class DetectionStats {
    constructor() {
        this.trials = 0;
        this.referenceSymbols = 0;
        this.hypothesisSymbols = 0;
        this.hits = 0;
        this.substitutions = 0;
        this.deletions = 0;
        this.insertions = 0;
        this.exactMatches = 0;
        this.negativeTrials = 0;
        this.negativeTrialsWithOutput = 0;
        this.negativeFalseSymbols = 0;
        this.negativeDurationSec = 0;
    }

    // reference: expected sequence ('' for inputs containing no DTMF).
    // durationSec: audio duration; used for the false-alarm rate on negatives.
    add(reference, hypothesis, { durationSec } = {}) {
        const ref = toSymbols(reference);
        const hyp = toSymbols(hypothesis);
        const a = align(ref, hyp);

        this.trials++;
        this.referenceSymbols += ref.length;
        this.hypothesisSymbols += hyp.length;
        this.hits += a.hits;
        this.substitutions += a.substitutions;
        this.deletions += a.deletions;
        this.insertions += a.insertions;

        if (a.distance === 0) this.exactMatches++;

        if (ref.length === 0) {
            this.negativeTrials++;
            this.negativeFalseSymbols += hyp.length;
            if (hyp.length > 0) this.negativeTrialsWithOutput++;
            if (durationSec !== undefined) {
                if (!Number.isFinite(durationSec) || durationSec < 0) {
                    throw new RangeError(`invalid durationSec ${durationSec}`);
                }
                this.negativeDurationSec += durationSec;
            }
        }

        return a;
    }

    summary() {
        const n = this.referenceSymbols;

        return {
            counts: {
                trials: this.trials,
                referenceSymbols: n,
                hypothesisSymbols: this.hypothesisSymbols,
                hits: this.hits,
                substitutions: this.substitutions,
                deletions: this.deletions,
                insertions: this.insertions,
                exactMatches: this.exactMatches,
                negativeTrials: this.negativeTrials,
                negativeTrialsWithOutput: this.negativeTrialsWithOutput,
                negativeFalseSymbols: this.negativeFalseSymbols,
                negativeDurationSec: this.negativeDurationSec
            },
            truePositiveRate: ratio(this.hits, n),
            missRate: ratio(this.deletions, n),
            substitutionRate: ratio(this.substitutions, n),
            insertionRate: ratio(this.insertions, n),
            digitErrorRate: ratio(this.substitutions + this.deletions + this.insertions, n),
            exactSequenceAccuracy: ratio(this.exactMatches, this.trials),
            precision: ratio(this.hits, this.hypothesisSymbols),
            falsePositiveRate: ratio(this.negativeTrialsWithOutput, this.negativeTrials),
            falseAlarmsPerMinute: this.negativeDurationSec > 0
                ? this.negativeFalseSymbols / (this.negativeDurationSec / 60)
                : null,
            confidence95: {
                truePositiveRate: wilson(this.hits, n),
                exactSequenceAccuracy: wilson(this.exactMatches, this.trials),
                falsePositiveRate: wilson(this.negativeTrialsWithOutput, this.negativeTrials)
            }
        };
    }
}

function db10(powerRatio) {
    return 10 * Math.log10(powerRatio);
}

function db20(amplitudeRatio) {
    return 20 * Math.log10(amplitudeRatio);
}

// Goertzel bin placement using the application's rule k = round(N f / fs),
// and the rectangular-window (Dirichlet) gain at the resulting offset.
function binQuantization(frequency, N, fs) {
    const k = Math.round(N * frequency / fs);
    const binHz = k * fs / N;
    const errorHz = frequency - binHz;
    const deltaBins = errorHz * N / fs;
    const gain = deltaBins === 0
        ? 1
        : Math.abs(Math.sin(Math.PI * deltaBins) / (N * Math.sin(Math.PI * deltaBins / N)));

    return { k, binHz, errorHz, deltaBins, gain, scallopingLossDb: db20(gain) };
}

// Linear-interpolated percentile (type 7) of an unsorted list; q in [0, 1].
function percentile(values, q) {
    if (!values.length) throw new RangeError('percentile of empty list');
    if (!(q >= 0 && q <= 1)) throw new RangeError(`q must be in [0,1], got ${q}`);
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * q;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function realTimeFactor(processingMs, audioSec) {
    if (!(audioSec > 0)) throw new RangeError('audioSec must be positive');
    return (processingMs / 1000) / audioSec;
}

// Time a synchronous function. `now` is injectable for deterministic tests.
function timeIt(fn, { warmup = 1, repeats = 5, now = () => performance.now() } = {}) {
    if (!Number.isInteger(repeats) || repeats < 1) {
        throw new RangeError('repeats must be a positive integer');
    }
    for (let i = 0; i < warmup; i++) fn();

    const samplesMs = [];
    for (let i = 0; i < repeats; i++) {
        const start = now();
        fn();
        samplesMs.push(now() - start);
    }

    return {
        repeats,
        warmup,
        samplesMs,
        medianMs: percentile(samplesMs, 0.5),
        p95Ms: percentile(samplesMs, 0.95),
        minMs: Math.min(...samplesMs),
        maxMs: Math.max(...samplesMs)
    };
}

module.exports = {
    Z95,
    align,
    wilson,
    erf,
    normalCdf,
    twoProportionZTest,
    DetectionStats,
    db10,
    db20,
    binQuantization,
    percentile,
    realTimeFactor,
    timeIt
};
