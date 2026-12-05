
/* =========================================
   SIGNAL ANALYSIS VIEW
   Waveform and Goertzel-power charts for the
   first accepted frame of a decoded result

   Layers:
     frame selection   selectAnalysisFrame, extractFrameSamples
     calculations      buildWaveformData, buildFrequencyData
                       (no DOM, no Chart.js)
     chart rendering   initializeAnalysisCharts,
                       renderWaveformChart, renderFrequencyChart
     DOM output        formatAnalysisSummary, updateAnalysis
   ========================================= */

let waveformChart = null;
let frequencyChart = null;

// -----------------------------------------
// CHART RENDERING
// -----------------------------------------

// Create both charts once; false when Chart.js or a canvas is missing.
function initializeAnalysisCharts() {
    if (typeof Chart === "undefined") {
        document.getElementById("frequencyResult").textContent =
            "Chart.js could not be loaded.";
        return false;
    }

    const waveformCanvas =
        document.getElementById("waveformChart");

    const frequencyCanvas =
        document.getElementById("frequencyChart");

    if (!waveformCanvas || !frequencyCanvas) {
        console.error("Analysis canvas elements not found.");
        return false;
    }

    if (!waveformChart) {
        waveformChart = new Chart(waveformCanvas, {
            type: "line",
            data: {
                labels: [],
                datasets: [{
                    label: "Amplitude",
                    data: [],
                    borderColor: "#38bdf8",
                    borderWidth: 1.5,
                    pointRadius: 0
                }]
            },
            options: {
                responsive: true,
                animation: false,
                scales: {
                    x: {
                        title: {
                            display: true,
                            text: "Time (ms)"
                        }
                    },
                    y: {
                        title: {
                            display: true,
                            text: "Amplitude"
                        },
                        min: -1,
                        max: 1
                    }
                }
            }
        });
    }

    if (!frequencyChart) {
        frequencyChart = new Chart(frequencyCanvas, {
            type: "bar",
            data: {
                labels: [],
                datasets: [{
                    label: "Goertzel Power",
                    data: [],
                    backgroundColor: []
                }]
            },
            options: {
                responsive: true,
                animation: false,
                plugins: {
                    legend: {
                        display: false
                    }
                },
                scales: {
                    x: {
                        title: {
                            display: true,
                            text: "DTMF Frequency (Hz)"
                        }
                    },
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: "Goertzel Power"
                        }
                    }
                }
            }
        });
    }

    return true;
}

// Replace the waveform chart's data and redraw.
function renderWaveformChart(waveform) {
    waveformChart.data.labels = waveform.labels;
    waveformChart.data.datasets[0].data = waveform.values;
    waveformChart.update();
}

// Replace the frequency chart's data and redraw.
function renderFrequencyChart(spectrum) {
    frequencyChart.data.labels = spectrum.labels;
    frequencyChart.data.datasets[0].data = spectrum.powers;
    frequencyChart.data.datasets[0].backgroundColor = spectrum.colors;
    frequencyChart.update();
}

// -----------------------------------------
// FRAME SELECTION
// -----------------------------------------

// First frame with an accepted detection, or undefined.
function selectAnalysisFrame(frames) {
    return frames.find(
        frame => frame.result !== null
    );
}

// The samples of the frame that starts at `time` seconds.
function extractFrameSamples(samples, time) {
    const start = Math.round(
        time * DTMF.sampleRate
    );

    return samples.slice(
        start,
        start + DECODER.frameSize
    );
}

// -----------------------------------------
// CALCULATIONS
// -----------------------------------------

// Every second sample of the frame, labelled in milliseconds.
function buildWaveformData(frameSamples) {
    const labels = [];
    const values = [];

    const displayStep = 2;

    for (let i = 0; i < frameSamples.length; i += displayStep) {
        labels.push(
            (i / DTMF.sampleRate * 1000).toFixed(2)
        );

        values.push(frameSamples[i]);
    }

    return { labels, values };
}

// Goertzel power at all eight DTMF frequencies; the detected low and
// high frequencies are highlighted.
function buildFrequencyData(detected) {
    const frequencies = [
        ...DTMF.lowFrequencies,
        ...DTMF.highFrequencies
    ];

    const powers = frequencies.map(
        frequency => detected.powers[frequency]
    );

    const colors = frequencies.map(frequency => {
        if (frequency === detected.lowFrequency) {
            return "#34d399";
        }

        if (frequency === detected.highFrequency) {
            return "#facc15";
        }

        return "#64748b";
    });

    return {
        labels: frequencies.map(String),
        powers,
        colors
    };
}

// -----------------------------------------
// DOM OUTPUT
// -----------------------------------------

// HTML summary of the detected frame.
function formatAnalysisSummary(detected) {
    return `
        <strong>Detected key:</strong> ${detected.key}<br>
        <strong>Low frequency:</strong> ${detected.lowFrequency} Hz<br>
        <strong>High frequency:</strong> ${detected.highFrequency} Hz<br>
        <strong>Frame RMS:</strong> ${detected.rms.toFixed(5)}
    `;
}

// Show the first accepted frame of a decoder result.
function updateAnalysis(result) {
    const output =
        document.getElementById("frequencyResult");

    if (!result || !result.frames) {
        output.textContent = "No analysis data available.";
        return;
    }

    const validFrame = selectAnalysisFrame(result.frames);

    if (!validFrame) {
        output.textContent =
            "No valid DTMF frame found in this audio.";
        return;
    }

    if (!initializeAnalysisCharts()) {
        return;
    }

    const detected = validFrame.result;
    const samples = result.samples;

    if (!samples) {
        output.textContent =
            "Analysis samples are unavailable.";
        return;
    }

    // Extract the actual samples corresponding to the detected frame.
    const frameSamples = extractFrameSamples(
        samples,
        validFrame.time
    );

    // Plot the waveform.
    renderWaveformChart(buildWaveformData(frameSamples));

    // Plot Goertzel power at all eight DTMF frequencies.
    renderFrequencyChart(buildFrequencyData(detected));

    // Display the detected frequencies and signal energy.
    output.innerHTML = formatAnalysisSummary(detected);
}
