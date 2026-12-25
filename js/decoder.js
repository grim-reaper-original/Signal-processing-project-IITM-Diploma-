
/* =========================================
   DTMF DECODER
   Frame processing and audio file decoding

   Data flow (all stages are global functions,
   so each can be called and tested on its own):

   File/Blob
     -> readFileBytes        bytes (ArrayBuffer)
     -> decodeAudioBuffer    AudioBuffer (browser, via AudioContext)
     -> mixToMono            Float32Array at the buffer's rate
     -> resampleAudio        Float32Array at DTMF.sampleRate
     -> decodeAudioSamples   { sequence, digits, frames }
          getFrameStarts     frame positions (frameSize, hopSize)
          extractFrame       one frame of samples
          validateDTMFFrame  RMS gate, Goertzel powers, pair checks
          nextDigitState     digit-state tracker (pure)

   Presentation of the result is in app.js
   (displayDecodedResult) and analysis.js.
   ========================================= */

const DECODER = {
    frameSize: 320,       // 40 ms at 8000 Hz
    hopSize: 80,          // 10 ms between frames
    minRMS: 0.015,
    dominanceRatio: 2.0
};

// -----------------------------------------
// FRAME MEASUREMENTS
// -----------------------------------------

// Calculate RMS signal level
function calculateRMS(samples) {
    let sum = 0;

    for (let i = 0; i < samples.length; i++) {
        sum += samples[i] * samples[i];
    }

    return Math.sqrt(sum / samples.length);
}

// Find the two strongest values in an array
function getTopTwo(values) {
    const sorted = [...values].sort((a, b) => b.power - a.power);

    return {
        first: sorted[0],
        second: sorted[1]
    };
}

// -----------------------------------------
// FRAME VALIDATION
// -----------------------------------------

// Tone-presence check (see validateDTMFFrame), added in P6 for IT-NG-04.
// With the rectangular window a strong tone leaks into every other DTMF
// bin, and the relative dominance test cannot tell that leakage from a
// tone: a single 852, 941 or 1209 Hz tone decoded as a digit. A Hann
// window suppresses far leakage but keeps a real tone near the bin:
// Hann / rectangular power at a bin is >= -8.2 dB for a tone within
// 1.5 bins (covers the DTMF ±3.5 % band), about -21 to -28 dB at 2-3
// bins, and -45 to -52 dB for a tone 4 or more bins away (leakage).
// A bin below 1e-4 (-40 dB) therefore holds no tone near it.
const TONE_PRESENCE = {
    minWindowedPowerRatio: 0.0001
};

// Samples multiplied by a periodic Hann window
function applyHannWindow(samples) {
    const N = samples.length;
    const windowed = new Float64Array(N);

    for (let n = 0; n < N; n++) {
        windowed[n] = samples[n] * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / N));
    }

    return windowed;
}

// True when the rectangular-window power at frequency comes from a tone
// near that bin rather than from leakage
function isToneAtBin(windowedSamples, frequency, rectangularPower) {
    return goertzel(windowedSamples, frequency) >=
        rectangularPower * TONE_PRESENCE.minWindowedPowerRatio;
}

// Tone-energy check (see validateDTMFFrame), for noise accepted as digits
// (defect D2). White noise often passes the relative dominance test, but
// it spreads its energy over the whole band instead of two bins: R (below)
// averages about 0.03 for noise and is 0.55 to 0.98 for clean nominal keys.
// The value was chosen on calibration seeds separate from the test seeds.
const TONE_ENERGY = {
    minFraction: 0.085
};

// Fraction of the frame energy held by the two chosen tones:
//   R = 2 * (P_low + P_high) / (N * sum(x[n]^2))
// using rectangular-window Goertzel powers. A sine of amplitude a on its
// bin has P = (a * N / 2)^2, so a clean on-bin pair gives R = 1.
function tonePairEnergyFraction(samples, lowPower, highPower) {
    let energy = 0;

    for (let i = 0; i < samples.length; i++) {
        energy += samples[i] * samples[i];
    }

    return 2 * (lowPower + highPower) / (samples.length * energy);
}

// Validate one frame before accepting a detected digit.
// Returns null, or { key, powers, lowFrequency, highFrequency, rms }.
// Note: the RMS is computed twice (gate and result); kept as is.
function validateDTMFFrame(samples) {
    if (calculateRMS(samples) < DECODER.minRMS) {
        return null;
    }

    const powers = analyzeDTMF(samples);

    const lowValues = DTMF.lowFrequencies.map(f => ({
        frequency: f,
        power: powers[f]
    }));

    const highValues = DTMF.highFrequencies.map(f => ({
        frequency: f,
        power: powers[f]
    }));

    const low = getTopTwo(lowValues);
    const high = getTopTwo(highValues);

    if (low.first.power <= 0 || high.first.power <= 0) {
        return null;
    }

    // Reject frames without sufficiently dominant frequency pairs
    if (low.first.power / Math.max(low.second.power, 1e-12)
        < DECODER.dominanceRatio) {
        return null;
    }

    if (high.first.power / Math.max(high.second.power, 1e-12)
        < DECODER.dominanceRatio) {
        return null;
    }

    // Reject frames whose energy is not concentrated in the chosen pair
    if (tonePairEnergyFraction(samples, low.first.power, high.first.power)
        < TONE_ENERGY.minFraction) {
        return null;
    }

    // Reject a group whose strongest bin holds only leakage from a tone
    // elsewhere (for example a single tone in the other group)
    const windowed = applyHannWindow(samples);

    if (!isToneAtBin(windowed, low.first.frequency, low.first.power) ||
        !isToneAtBin(windowed, high.first.frequency, high.first.power)) {
        return null;
    }

    const key = getDTMFKey(
        low.first.frequency,
        high.first.frequency
    );

    if (!key) return null;

    return {
        key,
        powers,
        lowFrequency: low.first.frequency,
        highFrequency: high.first.frequency,
        rms: calculateRMS(samples)
    };
}

// -----------------------------------------
// FRAME EXTRACTION
// -----------------------------------------

// Start indices of every complete frame in a signal of sampleCount
// samples: 0, hopSize, 2 * hopSize, ... while start + frameSize fits.
function getFrameStarts(sampleCount, frameSize, hopSize) {
    const starts = [];

    for (
        let start = 0;
        start + frameSize <= sampleCount;
        start += hopSize
    ) {
        starts.push(start);
    }

    return starts;
}

// Copy of the samples of one frame
function extractFrame(samples, start, frameSize) {
    return samples.slice(start, start + frameSize);
}

// -----------------------------------------
// DIGIT-STATE TRACKING
// -----------------------------------------

// Initial state of the digit tracker
function createDigitState() {
    return {
        previousKey: null,
        candidateKey: null,
        candidateCount: 0,
        silenceCount: 0
    };
}

// One step of the digit tracker. Pure: takes the current state and the
// key detected in the next frame (null when the frame was rejected) and
// returns { state, emitted }, where emitted is the newly accepted digit
// or null.
function nextDigitState(state, key) {
    let previousKey = state.previousKey;
    let candidateKey = state.candidateKey;
    let candidateCount = state.candidateCount;
    let silenceCount = state.silenceCount;
    let emitted = null;

    if (key) {
        silenceCount = 0;

        if (key === candidateKey) {
            candidateCount++;
        } else {
            candidateKey = key;
            candidateCount = 1;
        }

        // Require at least two consecutive matching frames
        if (
            candidateCount >= 2 &&
            key !== previousKey
        ) {
            emitted = key;
            previousKey = key;
        }
    } else {
        candidateCount = 0;
        candidateKey = null;
        silenceCount++;

        // Silence re-arms the decoder for the next digit
        if (silenceCount >= 2) {
            previousKey = null;
        }
    }

    return {
        state: { previousKey, candidateKey, candidateCount, silenceCount },
        emitted
    };
}

// Digits accepted from a list of per-frame keys (null = rejected frame)
function trackDigits(frameKeys) {
    const digits = [];
    let state = createDigitState();

    for (const key of frameKeys) {
        const step = nextDigitState(state, key);
        state = step.state;

        if (step.emitted !== null) {
            digits.push(step.emitted);
        }
    }

    return digits;
}

// -----------------------------------------
// SAMPLE DECODING PIPELINE
// -----------------------------------------

// Decode a complete Float32Array sampled at 8000 Hz
function decodeAudioSamples(samples) {
    const frameSize = DECODER.frameSize;
    const hopSize = DECODER.hopSize;

    const decoded = [];
    const analysisFrames = [];

    let state = createDigitState();

    for (const start of getFrameStarts(samples.length, frameSize, hopSize)) {
        const frame = extractFrame(samples, start, frameSize);

        const result = validateDTMFFrame(frame);

        analysisFrames.push({
            time: start / DTMF.sampleRate,
            result
        });

        const step = nextDigitState(state, result ? result.key : null);
        state = step.state;

        if (step.emitted !== null) {
            decoded.push(step.emitted);
        }
    }

    return {
        sequence: decoded.join(""),
        digits: decoded,
        frames: analysisFrames
    };
}

// -----------------------------------------
// RESAMPLING AND CHANNEL MIXING
// -----------------------------------------

// Resample audio to the project's 8000 Hz sampling rate
function resampleAudio(input, originalRate, targetRate = DTMF.sampleRate) {
    if (originalRate === targetRate) {
        return new Float32Array(input);
    }

    const ratio = originalRate / targetRate;
    const outputLength = Math.floor(input.length / ratio);
    const output = new Float32Array(outputLength);

    for (let i = 0; i < outputLength; i++) {
        const position = i * ratio;
        const index = Math.floor(position);
        const fraction = position - index;

        const a = input[index];
        const b = input[Math.min(index + 1, input.length - 1)];

        output[i] = a + fraction * (b - a);
    }

    return output;
}

// Average all channels of an AudioBuffer (or any object with
// numberOfChannels, length and getChannelData) into one Float32Array
function mixToMono(audioBuffer) {
    const channels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;

    const mono = new Float32Array(length);

    for (let ch = 0; ch < channels; ch++) {
        const channel = audioBuffer.getChannelData(ch);

        for (let i = 0; i < length; i++) {
            mono[i] += channel[i] / channels;
        }
    }

    return mono;
}

// -----------------------------------------
// BROWSER AUDIO INPUT
// -----------------------------------------

// Read the bytes of a File or Blob (returns a Promise of an ArrayBuffer)
function readFileBytes(file) {
    return file.arrayBuffer();
}

// Decode compressed or PCM audio bytes with an AudioContext
// (returns a Promise of an AudioBuffer at the context's rate)
function decodeAudioBuffer(ctx, arrayBuffer) {
    return ctx.decodeAudioData(arrayBuffer);
}

// Decode an uploaded audio file
async function decodeAudioFile(file) {
    const ctx = getAudioContext();

    const arrayBuffer = await readFileBytes(file);

    const audioBuffer = await decodeAudioBuffer(ctx, arrayBuffer);

    // Convert to mono
    const mono = mixToMono(audioBuffer);

    const samples = resampleAudio(
        mono,
        audioBuffer.sampleRate,
        DTMF.sampleRate
    );

    const result = decodeAudioSamples(samples);

    // Preserve the actual audio samples for signal visualization.
    result.samples = samples;

    return result;
}
