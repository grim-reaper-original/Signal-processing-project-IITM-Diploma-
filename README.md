# DTMF Signal Lab

A browser app that generates, decodes and analyses DTMF (telephone keypad) tones. It is written in plain JavaScript, with no build step.

## What it does

| Tab | Function |
|---|---|
| Encoder | Plays the tones for a typed or clicked sequence (0-9, `*`, `#`) and saves it as a WAV file |
| Decoder | Decodes an audio file, or a microphone recording after you stop it |
| Signal Analysis | Shows the waveform and the power at the 8 DTMF frequencies |
| Noise Testing | Adds white Gaussian noise to random tones and reports accuracy against SNR |

## How to run it

From this folder:

```
python3 -m http.server 8000
```

Then open <http://localhost:8000>. The microphone works only on `localhost` or HTTPS. The charts need internet access, because Chart.js loads from a CDN.

## How detection works

Audio is mixed to mono, resampled to 8 kHz and split into overlapping frames. The Goertzel algorithm measures the power at each DTMF frequency. A frame counts as a digit only if it passes every check below.

| Setting | Value |
|---|---|
| Sampling rate | 8000 Hz |
| Low frequencies | 697, 770, 852, 941 Hz |
| High frequencies | 1209, 1336, 1477, 1633 Hz |
| Frame length | 320 samples (40 ms) |
| Step between frames | 80 samples (10 ms) |
| Minimum frame RMS | 0.015 |
| Dominance: strongest over second strongest power, in each group | 2.0 |
| Tone energy: share of frame energy in the two chosen tones | at least 0.085 |
| Tone presence: Hann-window over rectangular-window power | at least 0.0001 (-40 dB) |
| Frames needed to accept a digit | 2 in a row |
| Rejected frames needed before the same digit can repeat | 2 in a row |

These values are in `js/decoder.js` and `js/dsp.js`.

## Folder structure

```
index.html        page layout
css/style.css     styling
js/dsp.js         DTMF tables, tone generation, Goertzel
js/encoder.js     sequences, playback, WAV export
js/decoder.js     frame checks, digit tracking, resampling, file decoding
js/analysis.js    waveform and frequency charts
js/noise.js       noise generation and accuracy experiment
js/app.js         buttons, tabs and microphone
tests/            automated tests and recorded results
```

To run the tests without a browser: `node tests/run-all.js --exclude P4`. See `tests/README.md` for the browser tests.

## Known limitations

- **Noise:** false digits are rare but not impossible (3 in 30 minutes of simulated noise). Accuracy falls sharply at -10 dB SNR.
- **Frequency errors:** some keys fail or repeat within ±1.5 % of the nominal frequency. For example, `#` is missed when both tones are 1.4-1.5 % low. Some tones more than 3.5 % off are still accepted.
- **Timing:** the same digit pressed twice can merge into one if the pause is shorter than about 45 ms. Very short tones (5-8 ms) can be accepted.
- **Resampling:** there is no anti-aliasing filter, so sounds above 4 kHz can be decoded as digits.
- **Playback:** starting a new sequence does not stop the one already playing.
- **Microphone:** accuracy has not been measured. The noise results come from simulated signals.

The full list is in `tests/defect-inventory.md`.
