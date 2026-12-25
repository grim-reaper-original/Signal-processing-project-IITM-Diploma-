
/* =========================================
   DTMF DIGITAL SIGNAL PROCESSING CORE

   Tables (DTMF), tone synthesis and Goertzel
   power measurement. No DOM or browser API.

   Used by the application:
     getDTMFFrequencies, generateDTMFTone,
     goertzel, analyzeDTMF, getDTMFKey

   Alternative detection path, currently NOT
   used by the application (the decoder uses
   validateDTMFFrame in decoder.js instead):
     detectDTMFFrequencies, decodeDTMFFrame
   ========================================= */

const DTMF = {
    sampleRate: 8000,

    lowFrequencies: [697, 770, 852, 941],
    highFrequencies: [1209, 1336, 1477, 1633],

    keypad: [
        ['1', '2', '3', 'A'],
        ['4', '5', '6', 'B'],
        ['7', '8', '9', 'C'],
        ['*', '0', '#', 'D']
    ]
};

// Return the two frequencies corresponding to a key
function getDTMFFrequencies(key) {
    for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
            if (DTMF.keypad[row][col] === key) {
                return {
                    low: DTMF.lowFrequencies[row],
                    high: DTMF.highFrequencies[col]
                };
            }
        }
    }

    return null;
}

// Generate a dual-frequency DTMF signal
function generateDTMFTone(key, duration = 200, amplitude = 0.5) {
    const frequencies = getDTMFFrequencies(key);

    if (!frequencies) {
        throw new Error("Invalid DTMF key: " + key);
    }

    if (!Number.isFinite(duration) || !Number.isFinite(amplitude)) {
        throw new RangeError("Tone duration and amplitude must be finite numbers.");
    }

    const sampleRate = DTMF.sampleRate;
    const numberOfSamples = Math.floor(sampleRate * duration / 1000);

    const samples = new Float32Array(numberOfSamples);

    for (let n = 0; n < numberOfSamples; n++) {
        const t = n / sampleRate;

        const low =
            Math.sin(2 * Math.PI * frequencies.low * t);

        const high =
            Math.sin(2 * Math.PI * frequencies.high * t);

        samples[n] = amplitude * (low + high) / 2;
    }

    return samples;
}

// Calculate the power at one target frequency using Goertzel
function goertzel(samples, frequency, sampleRate = DTMF.sampleRate) {
    const N = samples.length;

    if (N === 0) return 0;

    const k = Math.round((N * frequency) / sampleRate);
    const omega = (2 * Math.PI * k) / N;

    const coeff = 2 * Math.cos(omega);

    let s0 = 0;
    let s1 = 0;
    let s2 = 0;

    for (let n = 0; n < N; n++) {
        s0 = samples[n] + coeff * s1 - s2;

        s2 = s1;
        s1 = s0;
    }

    const power =
        s1 * s1 +
        s2 * s2 -
        coeff * s1 * s2;

    return Math.max(0, power);
}

// Calculate power at all eight DTMF frequencies
function analyzeDTMF(samples, sampleRate = DTMF.sampleRate) {
    const frequencies = [
        ...DTMF.lowFrequencies,
        ...DTMF.highFrequencies
    ];

    const powers = {};

    frequencies.forEach(frequency => {
        powers[frequency] = goertzel(
            samples,
            frequency,
            sampleRate
        );
    });

    return powers;
}

// Find the strongest low and high frequency components.
// Alternative detection path: not called by the application, which
// uses validateDTMFFrame (decoder.js) with its RMS gate and dominance
// checks. Kept unchanged for reference and for direct testing.
function detectDTMFFrequencies(powers) {
    let lowFrequency = null;
    let highFrequency = null;

    let maxLowPower = 0;
    let maxHighPower = 0;

    DTMF.lowFrequencies.forEach(frequency => {
        if (powers[frequency] > maxLowPower) {
            maxLowPower = powers[frequency];
            lowFrequency = frequency;
        }
    });

    DTMF.highFrequencies.forEach(frequency => {
        if (powers[frequency] > maxHighPower) {
            maxHighPower = powers[frequency];
            highFrequency = frequency;
        }
    });

    if (!lowFrequency || !highFrequency) {
        return null;
    }

    return {
        lowFrequency,
        highFrequency,
        lowPower: maxLowPower,
        highPower: maxHighPower
    };
}

// Map detected frequencies back to a keypad character
function getDTMFKey(lowFrequency, highFrequency) {
    const row = DTMF.lowFrequencies.indexOf(lowFrequency);
    const col = DTMF.highFrequencies.indexOf(highFrequency);

    if (row === -1 || col === -1) {
        return null;
    }

    const key = DTMF.keypad[row][col];

    // Only the standard 12-key telephone keypad
    if (['A', 'B', 'C', 'D'].includes(key)) {
        return null;
    }

    return key;
}

// Complete single-frame DTMF detection (no RMS gate, no dominance check).
// Alternative detection path: not called by the application; see
// validateDTMFFrame and decodeAudioSamples in decoder.js.
function decodeDTMFFrame(samples, sampleRate = DTMF.sampleRate) {
    const powers = analyzeDTMF(samples, sampleRate);

    const detected = detectDTMFFrequencies(powers);

    if (!detected) {
        return {
            key: null,
            powers,
            detected: null
        };
    }

    const key = getDTMFKey(
        detected.lowFrequency,
        detected.highFrequency
    );

    return {
        key,
        powers,
        detected
    };
}
