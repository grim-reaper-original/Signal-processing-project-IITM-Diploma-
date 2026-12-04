
/* =========================================
   DTMF DECODER
   Frame processing and audio file decoding
   ========================================= */

const DECODER = {
    frameSize: 320,       // 40 ms at 8000 Hz
    hopSize: 80,          // 10 ms between frames
    minRMS: 0.015,
    dominanceRatio: 2.0
};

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

// Validate one frame before accepting a detected digit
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

// Decode a complete Float32Array sampled at 8000 Hz
function decodeAudioSamples(samples) {
    const frameSize = DECODER.frameSize;
    const hopSize = DECODER.hopSize;

    const decoded = [];

    let previousKey = null;
    let candidateKey = null;
    let candidateCount = 0;
    let silenceCount = 0;

    const analysisFrames = [];

    for (
        let start = 0;
        start + frameSize <= samples.length;
        start += hopSize
    ) {
        const frame = samples.slice(start, start + frameSize);

        const result = validateDTMFFrame(frame);

        analysisFrames.push({
            time: start / DTMF.sampleRate,
            result
        });

        if (result) {
            silenceCount = 0;

            if (result.key === candidateKey) {
                candidateCount++;
            } else {
                candidateKey = result.key;
                candidateCount = 1;
            }

            // Require at least two consecutive matching frames
            if (
                candidateCount >= 2 &&
                result.key !== previousKey
            ) {
                decoded.push(result.key);
                previousKey = result.key;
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
    }

    return {
        sequence: decoded.join(""),
        digits: decoded,
        frames: analysisFrames
    };
}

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

// Decode an uploaded audio file
async function decodeAudioFile(file) {
    const ctx = getAudioContext();

    const arrayBuffer = await file.arrayBuffer();

    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

    // Convert to mono
    const channels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;

    const mono = new Float32Array(length);

    for (let ch = 0; ch < channels; ch++) {
        const channel = audioBuffer.getChannelData(ch);

        for (let i = 0; i < length; i++) {
            mono[i] += channel[i] / channels;
        }
    }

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
