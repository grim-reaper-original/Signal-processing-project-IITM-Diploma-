
/* =========================================
   DTMF NOISE TESTING MODULE
   AWGN generation and SNR performance test

   Layers:
     noise generation   generateGaussianNoise, calculateSignalRMS,
                        addAWGN (random source injectable,
                        default Math.random)
     parameters         readNoiseExperimentParameters (DOM),
                        validateNoiseExperimentParameters
     trial runner       runNoiseTrials (no DOM, no chart)
     rendering          initializeNoiseChart, formatNoiseRow,
                        formatNoiseSummary, resetNoiseResults,
                        renderNoiseResults
     controller         runNoiseExperiment (button handler)
   ========================================= */

let noiseChart = null;

// Keys drawn by the noise experiment (one uniform draw per trial).
const NOISE_TEST_KEYS = [
    "1", "2", "3",
    "4", "5", "6",
    "7", "8", "9",
    "*", "0", "#"
];

// -----------------------------------------
// NOISE GENERATION
// -----------------------------------------

// Generate Gaussian random noise using Box-Muller transform.
// random: source of uniform [0, 1) values; two draws per call.
function generateGaussianNoise(random = Math.random) {
    let u1 = random();
    let u2 = random();

    // Avoid logarithm of zero.
    u1 = Math.max(u1, 1e-12);

    return Math.sqrt(-2 * Math.log(u1)) *
        Math.cos(2 * Math.PI * u2);
}

// Calculate RMS of a signal.
function calculateSignalRMS(samples) {
    let sum = 0;

    for (let i = 0; i < samples.length; i++) {
        sum += samples[i] * samples[i];
    }

    return Math.sqrt(sum / samples.length);
}

// Add AWGN to a signal at a specified SNR.
// random: as for generateGaussianNoise; 2 draws per sample.
function addAWGN(signal, snrDB, random = Math.random) {
    const signalRMS = calculateSignalRMS(signal);

    const snrLinear = Math.pow(10, snrDB / 10);

    const noiseRMS = signalRMS / Math.sqrt(snrLinear);

    const noisySignal = new Float32Array(signal.length);

    for (let i = 0; i < signal.length; i++) {
        const noise = generateGaussianNoise(random) * noiseRMS;

        noisySignal[i] = signal[i] + noise;
    }

    return noisySignal;
}

// -----------------------------------------
// RENDERING
// -----------------------------------------

// Create or update the accuracy-vs-SNR chart.
function initializeNoiseChart(snrValues, accuracyValues) {
    const canvas = document.getElementById("noiseChart");

    if (!canvas) {
        console.error("Noise chart canvas not found.");
        return;
    }

    if (noiseChart) {
        noiseChart.destroy();
    }

    noiseChart = new Chart(canvas, {
        type: "line",

        data: {
            labels: snrValues,
            datasets: [{
                label: "Detection Accuracy",
                data: accuracyValues,
                borderColor: "#38bdf8",
                backgroundColor: "rgba(56, 189, 248, 0.15)",
                borderWidth: 2,
                pointRadius: 5,
                pointBackgroundColor: "#38bdf8",
                tension: 0.2,
                fill: true
            }]
        },

        options: {
            responsive: true,
            animation: false,

            scales: {
                x: {
                    title: {
                        display: true,
                        text: "Signal-to-Noise Ratio (dB)"
                    }
                },

                y: {
                    min: 0,
                    max: 100,

                    title: {
                        display: true,
                        text: "Accuracy (%)"
                    }
                }
            },

            plugins: {
                legend: {
                    display: true
                }
            }
        }
    });
}

// -----------------------------------------
// PARAMETERS
// -----------------------------------------

// Read the experiment settings from the form.
function readNoiseExperimentParameters() {
    const maxSNR = Number(
        document.getElementById("snr").value
    );

    const trials = Number(
        document.getElementById("trials").value
    );

    return { maxSNR, trials };
}

// Return the validation message for invalid settings, or null.
function validateNoiseExperimentParameters(maxSNR, trials) {
    if (
        !Number.isInteger(maxSNR) ||
        maxSNR < 0 ||
        maxSNR > 30 ||
        maxSNR % 5 !== 0
    ) {
        return "Maximum SNR must be between 0 and 30 dB in steps of 5.";
    }

    if (
        !Number.isInteger(trials) ||
        trials < 10 ||
        trials > 1000
    ) {
        return "Trials must be between 10 and 1000.";
    }

    return null;
}

// -----------------------------------------
// TRIAL RUNNER
// -----------------------------------------

// Sweep from -5 dB to maxSNR in 5 dB steps with `trials` trials per
// step. Per trial: one draw selects the key, then addAWGN draws two
// values per sample, all from `random`. onRow(row) is called after each
// SNR step. No DOM or chart access.
function runNoiseTrials({ maxSNR, trials, random = Math.random, onRow = null }) {
    const snrValues = [];
    const accuracyValues = [];
    const rows = [];

    let totalCorrect = 0;
    let totalIncorrect = 0;
    let totalMissed = 0;

    // Sweep from -5 dB to the selected maximum in 5 dB steps.
    for (let snrDB = -5; snrDB <= maxSNR; snrDB += 5) {
        let correct = 0;
        let incorrect = 0;
        let missed = 0;

        for (let trial = 0; trial < trials; trial++) {
            // Select a random DTMF key.
            const key = NOISE_TEST_KEYS[
                Math.floor(random() * NOISE_TEST_KEYS.length)
            ];

            // Generate a 100 ms clean DTMF tone.
            const cleanSignal = generateDTMFTone(
                key,
                100,
                0.35
            );

            // Add Gaussian noise at the selected SNR.
            const noisySignal = addAWGN(
                cleanSignal,
                snrDB,
                random
            );

            // Decode using the existing Goertzel decoder.
            const decoded = decodeAudioSamples(noisySignal);

            const detectedKey = decoded.sequence;

            if (detectedKey === key) {
                correct++;
            } else if (!detectedKey) {
                missed++;
            } else {
                incorrect++;
            }
        }

        const accuracy = (correct / trials) * 100;

        snrValues.push(snrDB);
        accuracyValues.push(Number(accuracy.toFixed(2)));

        totalCorrect += correct;
        totalIncorrect += incorrect;
        totalMissed += missed;

        const row = { snrDB, correct, incorrect, missed, accuracy };
        rows.push(row);

        if (onRow) {
            onRow(row);
        }
    }

    const totalTrials = trials * snrValues.length;

    const overallAccuracy =
        (totalCorrect / totalTrials) * 100;

    return {
        snrValues,
        accuracyValues,
        rows,
        totalCorrect,
        totalIncorrect,
        totalMissed,
        totalTrials,
        overallAccuracy
    };
}

// -----------------------------------------
// RENDERING (continued)
// -----------------------------------------

// Console line for one SNR step.
function formatNoiseRow(row) {
    return (
        `SNR: ${row.snrDB} dB | ` +
        `Correct: ${row.correct} | ` +
        `Incorrect: ${row.incorrect} | ` +
        `Missed: ${row.missed} | ` +
        `Accuracy: ${row.accuracy.toFixed(2)}%`
    );
}

// Status line after a completed experiment.
function formatNoiseSummary(summary) {
    return (
        `Experiment completed. ${summary.totalTrials} total trials. ` +
        `Correct: ${summary.totalCorrect}, ` +
        `Incorrect: ${summary.totalIncorrect}, ` +
        `Missed: ${summary.totalMissed}. ` +
        `Overall accuracy: ${summary.overallAccuracy.toFixed(2)}%.`
    );
}

// Clear the result fields before a run.
function resetNoiseResults() {
    document.getElementById("correct").textContent = "--";
    document.getElementById("incorrect").textContent = "--";
    document.getElementById("accuracy").textContent = "--%";
}

// Show totals, chart, status line and the console table.
function renderNoiseResults(summary, status) {
    document.getElementById("correct").textContent =
        summary.totalCorrect;

    document.getElementById("incorrect").textContent =
        summary.totalIncorrect;

    document.getElementById("accuracy").textContent =
        summary.overallAccuracy.toFixed(2) + "%";

    initializeNoiseChart(
        summary.snrValues,
        summary.accuracyValues
    );

    status.textContent = formatNoiseSummary(summary);

    console.table(
        summary.snrValues.map((snr, index) => ({
            SNR_dB: snr,
            Accuracy_percent: summary.accuracyValues[index]
        }))
    );
}

// -----------------------------------------
// CONTROLLER
// -----------------------------------------

// Run the noise experiment.
function runNoiseExperiment() {
    const status = document.getElementById("noiseStatus");

    const { maxSNR, trials } = readNoiseExperimentParameters();

    const error = validateNoiseExperimentParameters(maxSNR, trials);

    if (error) {
        status.textContent = error;
        return;
    }

    status.textContent = "Running noise experiment...";

    resetNoiseResults();

    const summary = runNoiseTrials({
        maxSNR,
        trials,
        onRow: row => console.log(formatNoiseRow(row))
    });

    renderNoiseResults(summary, status);
}

// Connect the button to the experiment.
document.getElementById("runNoiseTest").addEventListener(
    "click",
    runNoiseExperiment
);
