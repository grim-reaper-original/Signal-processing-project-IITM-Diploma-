
/* =========================================
   MAIN APPLICATION CONTROLLER
   ========================================= */

// -----------------------------------------
// TAB NAVIGATION
// -----------------------------------------

document.querySelectorAll(".tab").forEach(button => {
    button.addEventListener("click", () => {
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
    });
});

// -----------------------------------------
// ENCODER: KEYPAD
// -----------------------------------------

const sequenceInput = document.getElementById("sequence");

document.querySelectorAll(".key").forEach(button => {
    button.addEventListener("click", async () => {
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

            document.getElementById("encoderStatus").textContent =
                `Generated DTMF tone for ${key}`;
        } catch (error) {
            document.getElementById("encoderStatus").textContent =
                error.message;
        }
    });
});

// -----------------------------------------
// ENCODER: PLAY COMPLETE SEQUENCE
// -----------------------------------------

document.getElementById("playSequence").addEventListener(
    "click",
    async () => {
        try {
            const sequence = sequenceInput.value.trim();

            const duration = Number(
                document.getElementById("duration").value
            );

            const pause = Number(
                document.getElementById("pause").value
            );

            const amplitude = Number(
                document.getElementById("amplitude").value
            );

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

            generatedSequence = generateSequence(
                sequence,
                duration,
                pause,
                amplitude
            );

            await playSamples(generatedSequence);

            document.getElementById("encoderStatus").textContent =
                `Playing sequence: ${sequence}`;
        } catch (error) {
            document.getElementById("encoderStatus").textContent =
                error.message;
        }
    }
);

// -----------------------------------------
// ENCODER: WAV DOWNLOAD
// -----------------------------------------

document.getElementById("downloadWav").addEventListener(
    "click",
    () => {
        try {
            if (!sequenceInput.value.trim()) {
                throw new Error("Enter a sequence first.");
            }

            const duration = Number(
                document.getElementById("duration").value
            );

            const pause = Number(
                document.getElementById("pause").value
            );

            const amplitude = Number(
                document.getElementById("amplitude").value
            );

            generatedSequence = generateSequence(
                sequenceInput.value.trim(),
                duration,
                pause,
                amplitude
            );

            downloadWav(
                generatedSequence,
                "dtmf-sequence.wav"
            );

            document.getElementById("encoderStatus").textContent =
                "WAV file downloaded successfully.";
        } catch (error) {
            document.getElementById("encoderStatus").textContent =
                error.message;
        }
    }
);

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

document.getElementById("decodeFile").addEventListener(
    "click",
    async () => {
        const file = document.getElementById("audioFile").files[0];

        if (!file) {
            document.getElementById("decoderStatus").textContent =
                "Please select an audio file.";
            return;
        }

        try {
            document.getElementById("decoderStatus").textContent =
                "Decoding audio...";

            const result = await decodeAudioFile(file);

            displayDecodedResult(result);
        } catch (error) {
            document.getElementById("decoderStatus").textContent =
                "Decoding failed: " + error.message;

            console.error(error);
        }
    }
);

// -----------------------------------------
// DECODER: MICROPHONE RECORDING
// -----------------------------------------

let micRecorder = null;
let micChunks = [];

document.getElementById("startMic").addEventListener(
    "click",
    async () => {
        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error(
                    "Microphone access is unavailable. Use localhost or HTTPS."
                );
            }

            if (micRecorder && micRecorder.state === "recording") {
                return;
            }

            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });

            micChunks = [];

            micRecorder = new MediaRecorder(stream);

            micRecorder.ondataavailable = event => {
                if (event.data.size > 0) {
                    micChunks.push(event.data);
                }
            };

            micRecorder.onstop = async () => {
                try {
                    const blob = new Blob(micChunks, {
                        type: micRecorder.mimeType || "audio/webm"
                    });

                    document.getElementById("micStatus").textContent =
                        "Processing microphone recording...";

                    const ctx = getAudioContext();

                    const buffer = await ctx.decodeAudioData(
    await blob.arrayBuffer()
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

                    document.getElementById("micStatus").textContent =
                        "Recording processed.";
                } catch (error) {
                    document.getElementById("micStatus").textContent =
                        "Microphone decoding failed: " + error.message;
                } finally {
                    stream.getTracks().forEach(track => track.stop());
                }
            };

            micRecorder.start();

            document.getElementById("micStatus").textContent =
                "Recording... Play DTMF tones near your microphone.";
        } catch (error) {
            document.getElementById("micStatus").textContent =
                error.message;

            console.error(error);
        }
    }
);

// -----------------------------------------
// DECODER: STOP MICROPHONE
// -----------------------------------------

document.getElementById("stopMic").addEventListener(
    "click",
    () => {
        if (micRecorder && micRecorder.state === "recording") {
            micRecorder.stop();

            document.getElementById("micStatus").textContent =
                "Recording stopped. Processing...";
        }
    }
);

console.log("DTMF Signal Lab initialized successfully.");
