'use strict';

/*
 * Deterministic random number generation for experiments.
 *
 * - mulberry32: small, fast 32-bit PRNG. Statistically adequate for Monte-Carlo
 *   test signals; NOT cryptographic.
 * - fnv1a32 / hash32: string hashing used to derive independent seeds.
 * - deriveSeed: seed = hash(experimentId, params, trialIndex, ...). Because each
 *   trial's seed is derived from its identity rather than from a shared stream,
 *   adding, removing or reordering experiments never changes another
 *   experiment's random numbers.
 * - Rng: convenience wrapper (uniform, int, pick, gaussian, fork).
 */

const { stableStringify } = require('./util');

const UINT32 = 4294967296;

function mulberry32(seed) {
    if (!Number.isInteger(seed)) {
        throw new TypeError(`seed must be an integer, got ${seed}`);
    }

    let a = seed >>> 0;

    return function next() {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / UINT32;
    };
}

// FNV-1a, 32-bit, over the UTF-8 bytes of the string.
function fnv1a32(text) {
    let h = 0x811c9dc5;
    const bytes = Buffer.from(String(text), 'utf8');

    for (const byte of bytes) {
        h ^= byte;
        h = Math.imul(h, 0x01000193);
    }

    return h >>> 0;
}

// FNV-1a followed by the MurmurHash3 32-bit finaliser, which spreads
// small input differences (e.g. trialIndex 1 vs 2) across all output bits.
function hash32(text) {
    let h = fnv1a32(text);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
}

// Derive a uint32 seed from any JSON-representable identity. Object key
// order does not matter: {a:1,b:2} and {b:2,a:1} give the same seed.
function deriveSeed(...parts) {
    return hash32(stableStringify(parts));
}

class Rng {
    constructor(seed) {
        if (!Number.isInteger(seed)) {
            throw new TypeError(`seed must be an integer, got ${seed}`);
        }
        this.seed = seed >>> 0;
        this._next = mulberry32(this.seed);
        this._spareGaussian = null;
        this.draws = 0;
    }

    // Uniform in [0, 1).
    next() {
        this.draws++;
        return this._next();
    }

    uniform(low = 0, high = 1) {
        return low + (high - low) * this.next();
    }

    // Uniform integer in [0, n).
    int(n) {
        if (!Number.isInteger(n) || n <= 0) {
            throw new RangeError(`n must be a positive integer, got ${n}`);
        }
        return Math.floor(this.next() * n);
    }

    pick(items) {
        if (!items || items.length === 0) {
            throw new RangeError('cannot pick from an empty collection');
        }
        return items[this.int(items.length)];
    }

    // Standard normal via Box-Muller. Both outputs of each transform are
    // used (the second is cached), unlike the application's generator.
    gaussian() {
        if (this._spareGaussian !== null) {
            const spare = this._spareGaussian;
            this._spareGaussian = null;
            return spare;
        }

        const u1 = 1 - this.next(); // (0, 1], so log(u1) is finite
        const u2 = this.next();
        const radius = Math.sqrt(-2 * Math.log(u1));
        const angle = 2 * Math.PI * u2;

        this._spareGaussian = radius * Math.sin(angle);
        return radius * Math.cos(angle);
    }

    // Independent child generator. Does not consume draws from this one.
    fork(...labels) {
        return new Rng(deriveSeed(this.seed, ...labels));
    }

    // A zero-argument function suitable for replacing Math.random.
    asMathRandom() {
        return () => this.next();
    }
}

module.exports = {
    mulberry32,
    fnv1a32,
    hash32,
    deriveSeed,
    Rng
};
