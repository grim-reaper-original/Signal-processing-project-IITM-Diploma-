
/* =========================================
   DTMF NOISE TESTING MODULE
   AWGN generation and SNR performance test
   ========================================= */

let noiseChart = null;

// Generate Gaussian random noise using Box-Muller transform.
function generateGaussianNoise() {
    let u1 = Math.random();
    let u2 = Math.random();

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
function addAWGN(signal, snrDB) {
    const signalRMS = calculateSignalRMS(signal);

    const snrLinear = Math.pow(10, snrDB / 10);

    const noiseRMS = signalRMS / Math.sqrt(snrLinear);

    const noisySignal = new Float32Array(signal.length);

    for (let i = 0; i < signal.length; i++) {
        const noise = generateGaussianNoise() * noiseRMS;

        noisySignal[i] = signal[i] + noise;
    }

    return noisySignal;
}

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

// Run the noise experiment.
function runNoiseExperiment() {
    const status = document.getElementById("noiseStatus");

    const maxSNR = Number(
        document.getElementById("snr").value
    );

    const trials = Number(
        document.getElementById("trials").value
    );

    if (
        !Number.isInteger(maxSNR) ||
        maxSNR < 0 ||
        maxSNR > 30 ||
        maxSNR % 5 !== 0
    ) {
        status.textContent =
            "Maximum SNR must be between 0 and 30 dB in steps of 5.";
        return;
    }

    if (
        !Number.isInteger(trials) ||
        trials < 10 ||
        trials > 1000
    ) {
        status.textContent =
            "Trials must be between 10 and 1000.";
        return;
    }

    const keys = [
        "1", "2", "3",
        "4", "5", "6",
        "7", "8", "9",
        "*", "0", "#"
    ];

    const snrValues = [];
    const accuracyValues = [];

    let totalCorrect = 0;
    let totalIncorrect = 0;
    let totalMissed = 0;

    status.textContent = "Running noise experiment...";

    const correctElement = document.getElementById("correct");
    const incorrectElement = document.getElementById("incorrect");
    const accuracyElement = document.getElementById("accuracy");

    correctElement.textContent = "--";
    incorrectElement.textContent = "--";
    accuracyElement.textContent = "--%";

    // Sweep from -5 dB to the selected maximum in 5 dB steps.
    for (let snrDB = -5; snrDB <= maxSNR; snrDB += 5) {
        let correct = 0;
        let incorrect = 0;
        let missed = 0;

        for (let trial = 0; trial < trials; trial++) {
            // Select a random DTMF key.
            const key = keys[
                Math.floor(Math.random() * keys.length)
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
                snrDB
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

        console.log(
            `SNR: ${snrDB} dB | ` +
            `Correct: ${correct} | ` +
            `Incorrect: ${incorrect} | ` +
            `Missed: ${missed} | ` +
            `Accuracy: ${accuracy.toFixed(2)}%`
        );
    }

    const totalTrials = trials * snrValues.length;

    const overallAccuracy =
        (totalCorrect / totalTrials) * 100;

    correctElement.textContent = totalCorrect;

    incorrectElement.textContent =
        totalIncorrect;

    accuracyElement.textContent =
        overallAccuracy.toFixed(2) + "%";

    initializeNoiseChart(
        snrValues,
        accuracyValues
    );

    status.textContent =
        `Experiment completed. ${totalTrials} total trials. ` +
        `Correct: ${totalCorrect}, ` +
        `Incorrect: ${totalIncorrect}, ` +
        `Missed: ${totalMissed}. ` +
        `Overall accuracy: ${overallAccuracy.toFixed(2)}%.`;

    console.table(
        snrValues.map((snr, index) => ({
            SNR_dB: snr,
            Accuracy_percent: accuracyValues[index]
        }))
    );
}

// Connect the button to the experiment.
document.getElementById("runNoiseTest").addEventListener(
    "click",
    runNoiseExperiment
);
