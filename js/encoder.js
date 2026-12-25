
/* =========================================
   DTMF ENCODER
   Audio playback and WAV generation

   Sections:
     shared audio state   audioContext, generatedSequence
     Web Audio playback   getAudioContext, playSamples
     sequence generation  generateSequence (no browser API)
     WAV encoding         encodeWavBuffer (no browser API),
                          createWavBlob
     WAV download         triggerDownload, downloadWav

   getAudioContext and audioContext are also used by
   decoder.js and app.js; generatedSequence is written
   by app.js.
   ========================================= */

// -----------------------------------------
// SHARED AUDIO STATE
// -----------------------------------------

let audioContext = null;
let generatedSequence = null;

// -----------------------------------------
// WEB AUDIO PLAYBACK
// -----------------------------------------

// The single AudioContext of the page, created on first use
function getAudioContext() {
    if (!audioContext) {
        audioContext = new AudioContext();
    }

    return audioContext;
}

// Play a Float32Array signal
async function playSamples(samples, sampleRate = DTMF.sampleRate) {
    const ctx = getAudioContext();

    if (ctx.state === "suspended") {
        await ctx.resume();
    }

    const buffer = ctx.createBuffer(
        1,
        samples.length,
        sampleRate
    );

    buffer.copyToChannel(samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();

    return source;
}

// -----------------------------------------
// SEQUENCE GENERATION
// -----------------------------------------

// Generate a complete sequence of DTMF tones
function generateSequence(sequence, duration, pause, amplitude) {
    const validKeys = "123456789*0#";

    const keys = sequence.split("");

    if (!keys.length || keys.some(key => !validKeys.includes(key))) {
        throw new Error("Enter a valid DTMF sequence.");
    }

    if (
        !Number.isFinite(duration) ||
        !Number.isFinite(pause) ||
        !Number.isFinite(amplitude) ||
        pause < 0
    ) {
        throw new RangeError(
            "Duration, pause and amplitude must be finite numbers, and the pause must not be negative."
        );
    }

    const toneSamples = Math.floor(
        DTMF.sampleRate * duration / 1000
    );

    const pauseSamples = Math.floor(
        DTMF.sampleRate * pause / 1000
    );

    const totalLength =
        keys.length * toneSamples +
        (keys.length - 1) * pauseSamples;

    const output = new Float32Array(totalLength);

    let offset = 0;

    keys.forEach((key, index) => {
        const tone = generateDTMFTone(
            key,
            duration,
            amplitude
        );

        output.set(tone, offset);

        offset += tone.length;

        if (index < keys.length - 1) {
            offset += pauseSamples;
        }
    });

    return output;
}

// -----------------------------------------
// WAV ENCODING
// -----------------------------------------

// Encode Float32 samples as a mono 16-bit PCM WAV file (ArrayBuffer)
function encodeWavBuffer(samples, sampleRate = DTMF.sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    function writeString(offset, string) {
        for (let i = 0; i < string.length; i++) {
            view.setUint8(offset + i, string.charCodeAt(i));
        }
    }

    writeString(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, "WAVE");

    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);

    writeString(36, "data");
    view.setUint32(40, samples.length * 2, true);

    for (let i = 0; i < samples.length; i++) {
        const sample = Math.max(-1, Math.min(1, samples[i]));

        view.setInt16(
            44 + i * 2,
            sample < 0 ? sample * 32768 : sample * 32767,
            true
        );
    }

    return buffer;
}

// Convert Float32 samples to a WAV file
function createWavBlob(samples, sampleRate = DTMF.sampleRate) {
    const buffer = encodeWavBuffer(samples, sampleRate);

    return new Blob([buffer], { type: "audio/wav" });
}

// -----------------------------------------
// WAV DOWNLOAD
// -----------------------------------------

// Save a Blob through a temporary object URL and <a download> link
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Download WAV file
function downloadWav(samples, filename = "dtmf-output.wav") {
    const blob = createWavBlob(samples);

    triggerDownload(blob, filename);
}
