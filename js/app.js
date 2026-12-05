
/* =========================================
   MAIN APPLICATION CONTROLLER

   Named handlers for every control, then one
   wiring section that registers them in the
   original order:
     tabs, keypad keys, playSequence, downloadWav,
     decodeFile, startMic, stopMic
   (runNoiseTest is wired in noise.js.)

   Shared state: generatedSequence (encoder.js),
   micRecorder / micChunks (this file).
   ========================================= */

// -----------------------------------------
// TAB NAVIGATION
// -----------------------------------------

function activateTab(button) {
    document.querySelectorAll(".tab").forEach(tab =>
        tab.classList.remove("active")
    );

    document.querySelectorAll(".panel").forEach(panel =>
        panel.classList.remove("active")
    );

    button.classList.add("active");

    document.getElementById(
        button.dataset.tab
    ).classList.add("active");
}

// -----------------------------------------
// ENCODER
// -----------------------------------------

const sequenceInput = document.getElementById("sequence");

function setEncoderStatus(message) {
    document.getElementById("encoderStatus").textContent =
        message;
}

// Tone duration, pause and amplitude from the encoder form
function readEncoderSettings() {
    const duration = Number(
        document.getElementById("duration").value
    );

    const pause = Number(
        document.getElementById("pause").value
    );

    const amplitude = Number(
        document.getElementById("amplitude").value
    );

    return { duration, pause, amplitude };
}

// Range checks of the Play button (the WAV download does not use them)
function validateEncoderSettings({ duration, pause, amplitude }) {
    if (
        !Number.isFinite(duration) ||
        duration < 50 || duration > 1000 ||
        !Number.isFinite(pause) ||
        pause < 0 || pause > 1000 ||
        !Number.isFinite(amplitude) ||
        amplitude <= 0 || amplitude > 1
    ) {
        throw new Error("Invalid encoder settings.");
    }
}

// Keypad: append the key and play a 200 ms tone
async function handleKeypadClick(button) {
    const key = button.dataset.key;

    sequenceInput.value += key;

    try {
        const duration = 200;
        const amplitude = Number(
            document.getElementById("amplitude").value
        );

        const samples = generateDTMFTone(
            key,
            duration,
            amplitude
        );

        await playSamples(samples);

        setEncoderStatus(`Generated DTMF tone for ${key}`);
    } catch (error) {
        setEncoderStatus(error.message);
    }
}

// Play the complete sequence
async function handlePlaySequence() {
    try {
        const sequence = sequenceInput.value.trim();

        const settings = readEncoderSettings();

        validateEncoderSettings(settings);

        generatedSequence = generateSequence(
            sequence,
            settings.duration,
            settings.pause,
            settings.amplitude
        );

        await playSamples(generatedSequence);

        setEncoderStatus(`Playing sequence: ${sequence}`);
    } catch (error) {
        setEncoderStatus(error.message);
    }
}

// Download the sequence as a WAV file
function handleDownloadWav() {
    try {
        if (!sequenceInput.value.trim()) {
            throw new Error("Enter a sequence first.");
        }

        const settings = readEncoderSettings();

        generatedSequence = generateSequence(
            sequenceInput.value.trim(),
            settings.duration,
            settings.pause,
            settings.amplitude
        );

        downloadWav(
            generatedSequence,
            "dtmf-sequence.wav"
        );

        setEncoderStatus("WAV file downloaded successfully.");
    } catch (error) {
        setEncoderStatus(error.message);
    }
}

// -----------------------------------------
// DECODER: DISPLAY RESULTS
// -----------------------------------------

function displayDecodedResult(result) {
    document.getElementById("decodedOutput").textContent =
        result.sequence || "(No DTMF digits detected)";

    document.getElementById("decoderStatus").textContent =
        `Decoded ${result.digits.length} digit(s) from audio.`;

    if (typeof updateAnalysis === "function") {
        updateAnalysis(result);
    }
}

// -----------------------------------------
// DECODER: WAV / AUDIO FILE UPLOAD
// -----------------------------------------

function setDecoderStatus(message) {
    document.getElementById("decoderStatus").textContent =
        message;
}

async function handleDecodeFile() {
    const file = document.getElementById("audioFile").files[0];

    if (!file) {
        setDecoderStatus("Please select an audio file.");
        return;
    }

    try {
        setDecoderStatus("Decoding audio...");

        const result = await decodeAudioFile(file);

        displayDecodedResult(result);
    } catch (error) {
        setDecoderStatus("Decoding failed: " + error.message);

        console.error(error);
    }
}

// -----------------------------------------
// DECODER: MICROPHONE RECORDING
// -----------------------------------------

let micRecorder = null;
let micChunks = [];

function setMicStatus(message) {
    document.getElementById("micStatus").textContent =
        message;
}

// Ask for the microphone with browser processing disabled
function requestMicrophoneStream() {
    return navigator.mediaDevices.getUserMedia({
        audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
        }
    });
}

// Decode a finished recording, then release the stream's tracks.
// The recording is decoded twice: once here for the diagnostic log,
// once inside decodeAudioFile.
async function processMicRecording(stream) {
    try {
        const blob = new Blob(micChunks, {
            type: micRecorder.mimeType || "audio/webm"
        });

        setMicStatus("Processing microphone recording...");

        const ctx = getAudioContext();

        const buffer = await decodeAudioBuffer(
            ctx,
            await readFileBytes(blob)
        );

        const samples = buffer.getChannelData(0);

        console.log("Recording sample rate:", buffer.sampleRate);
        console.log("Recording duration:", buffer.duration);
        console.log("Recording RMS:", calculateRMS(samples));

        const result = await decodeAudioFile(blob);

        console.log("Decoded frames:", result.frames.length);

        console.log(
            "Detected frames:",
            result.frames.filter(f => f.result !== null).length
        );

        displayDecodedResult(result);

        setMicStatus("Recording processed.");
    } catch (error) {
        setMicStatus("Microphone decoding failed: " + error.message);
    } finally {
        stream.getTracks().forEach(track => track.stop());
    }
}

async function handleStartMic() {
    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
                "Microphone access is unavailable. Use localhost or HTTPS."
            );
        }

        if (micRecorder && micRecorder.state === "recording") {
            return;
        }

        const stream = await requestMicrophoneStream();

        micChunks = [];

        micRecorder = new MediaRecorder(stream);

        micRecorder.ondataavailable = event => {
            if (event.data.size > 0) {
                micChunks.push(event.data);
            }
        };

        micRecorder.onstop = () => processMicRecording(stream);

        micRecorder.start();

        setMicStatus("Recording... Play DTMF tones near your microphone.");
    } catch (error) {
        setMicStatus(error.message);

        console.error(error);
    }
}

function handleStopMic() {
    if (micRecorder && micRecorder.state === "recording") {
        micRecorder.stop();

        setMicStatus("Recording stopped. Processing...");
    }
}

// -----------------------------------------
// WIRING (original registration order)
// -----------------------------------------

document.querySelectorAll(".tab").forEach(button => {
    button.addEventListener("click", () => activateTab(button));
});

document.querySelectorAll(".key").forEach(button => {
    button.addEventListener("click", () => handleKeypadClick(button));
});

document.getElementById("playSequence").addEventListener(
    "click",
    () => handlePlaySequence()
);

document.getElementById("downloadWav").addEventListener(
    "click",
    () => handleDownloadWav()
);

document.getElementById("decodeFile").addEventListener(
    "click",
    () => handleDecodeFile()
);

document.getElementById("startMic").addEventListener(
    "click",
    () => handleStartMic()
);

document.getElementById("stopMic").addEventListener(
    "click",
    () => handleStopMic()
);

console.log("DTMF Signal Lab initialized successfully.");
