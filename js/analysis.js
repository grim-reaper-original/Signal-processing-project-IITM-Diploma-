
let waveformChart = null;
let frequencyChart = null;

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

function updateAnalysis(result) {
    const output =
        document.getElementById("frequencyResult");

    if (!result || !result.frames) {
        output.textContent = "No analysis data available.";
        return;
    }

    const validFrame = result.frames.find(
        frame => frame.result !== null
    );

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
    const start = Math.round(
        validFrame.time * DTMF.sampleRate
    );

    const frameSamples = samples.slice(
        start,
        start + DECODER.frameSize
    );

    // Plot the waveform.
    const waveformLabels = [];
    const waveformValues = [];

    const displayStep = 2;

    for (let i = 0; i < frameSamples.length; i += displayStep) {
        waveformLabels.push(
            (i / DTMF.sampleRate * 1000).toFixed(2)
        );

        waveformValues.push(frameSamples[i]);
    }

    waveformChart.data.labels = waveformLabels;
    waveformChart.data.datasets[0].data = waveformValues;
    waveformChart.update();

    // Plot Goertzel power at all eight DTMF frequencies.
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

    frequencyChart.data.labels = frequencies.map(String);
    frequencyChart.data.datasets[0].data = powers;
    frequencyChart.data.datasets[0].backgroundColor = colors;
    frequencyChart.update();

    // Display the detected frequencies and signal energy.
    output.innerHTML = `
        <strong>Detected key:</strong> ${detected.key}<br>
        <strong>Low frequency:</strong> ${detected.lowFrequency} Hz<br>
        <strong>High frequency:</strong> ${detected.highFrequency} Hz<br>
        <strong>Frame RMS:</strong> ${detected.rms.toFixed(5)}
    `;
}
