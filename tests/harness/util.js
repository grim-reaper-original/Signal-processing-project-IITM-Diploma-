'use strict';

/*
 * Small shared helpers used by several harness modules.
 * Kept separate so rng.js and report.js do not depend on each other.
 */

// Recursively copy a value with object keys sorted, so that JSON output
// (and anything hashed from it) does not depend on property insertion order.
function sortKeys(value) {
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        return Array.from(value);
    }

    if (Array.isArray(value)) {
        return value.map(sortKeys);
    }

    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value).sort()) {
            out[key] = sortKeys(value[key]);
        }
        return out;
    }

    return value;
}

function stableStringify(value, indent) {
    return JSON.stringify(sortKeys(value), null, indent);
}

// Throw if a value cannot be represented faithfully in JSON. JSON.stringify
// would otherwise silently turn NaN/Infinity into null and drop undefined,
// which would make a broken measurement look like a recorded one.
function assertJsonSafe(value, where = '$') {
    if (value === null) return;

    switch (typeof value) {
        case 'string':
        case 'boolean':
            return;
        case 'number':
            if (!Number.isFinite(value)) {
                throw new TypeError(`Non-finite number at ${where}: ${value}`);
            }
            return;
        case 'object':
            if (ArrayBuffer.isView(value)) {
                Array.from(value).forEach((v, i) => assertJsonSafe(v, `${where}[${i}]`));
                return;
            }
            if (Array.isArray(value)) {
                value.forEach((v, i) => assertJsonSafe(v, `${where}[${i}]`));
                return;
            }
            for (const key of Object.keys(value)) {
                assertJsonSafe(value[key], `${where}.${key}`);
            }
            return;
        default:
            throw new TypeError(`Value of type ${typeof value} at ${where} is not JSON-safe`);
    }
}

function assertFiniteNumber(value, name) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${name} must be a finite number, got ${value}`);
    }
}

function assertNonNegativeInteger(value, name) {
    if (!Number.isInteger(value) || value < 0) {
        throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
    }
}

module.exports = {
    sortKeys,
    stableStringify,
    assertJsonSafe,
    assertFiniteNumber,
    assertNonNegativeInteger
};
