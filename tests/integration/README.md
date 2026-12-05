# P2 integration tests and baselines

These tests exercise the complete pipeline, using the unmodified application scripts in the P0 sandbox:

```
generateDTMFTone / generateSequence / harness generator
  -> (optional) createWavBlob -> harness parseWav -> resampleAudio
  -> decodeAudioSamples / decodeAudioFile
```

## Running

```
node --test tests/integration/                      # 50 tests, about 1 min
node tests/integration/generate-baseline.js         # write baselines/<codeHash12>/
node tests/integration/generate-baseline.js --out /tmp/x --verify tests/integration/baselines/<codeHash12>
node tests/integration/generate-baseline.js --only timing.twist,roundtrip.all-keys
```

`--verify` re-runs the experiments and compares them with a stored baseline. It compares only the deterministic content: params, seed, code hash and metrics. It ignores `createdAt`, the environment, wall times and `performance.*`. It exits with status 1 if anything differs.

## Layout

| Path | Contents |
|---|---|
| `lib/common.js` | Constants, requirement thresholds (each with a source tag), the Chart and AudioContext stand-ins, seeding, and helpers |
| `lib/roundtrip.js` | **A.** Keys, 144 pairs, 1728 triples, long seeded sequences, repeated digits with pauses 0–100 ms, and durations × amplitudes |
| `lib/timing.js` | **B.** Minimum duration, deviation maps, dead spots, alignment and phase, and twist |
| `lib/negative.js` | **C.** Noise only, single frequencies, the dual-tone grid, interferers, and aliasing |
| `lib/wav-resampling.js` | **D.** WAV round trip, the 7-rate pipeline, pass-band and alias rejection |
| `lib/noise.js` | **E.** SNR sweep for protocols A and B, and the app's own runNoiseExperiment with a replica |
| `lib/sensitivity.js` | **F.** Minimum amplitude (clean and noisy) and processing time |
| `lib/index.js` | Experiment registry. The tests and the generator run the same entries. |
| `*.test.js` | Assertions. They use the P1 `unitCase` wrapper, with CHAR/SPEC labels and known failures. |
| `generate-baseline.js` | **G.** Writes the baseline JSON files |
| `baselines/<codeHash12>/` | One file per experiment, plus `requirements.json` and `index.json` |

## Conventions

- **Seeds:** every random draw uses `Rng(deriveSeed("P2", experimentId, ...labels))`. Each trial gets its own seed, so changing one condition does not shift the others. Protocol A drives the app's own `Math.random` (Box–Muller in `noise.js`) through `app.withRandom`.
- **Characterisation versus specification:** the per-experiment JSON files are characterisation; they record what the app does. `requirements.json` is the specification view: thresholds, sources, measured evidence and a computed status. The CHAR tests pin measured behaviour. The SPEC tests check requirements, and those the app currently misses are marked `knownFailure`: they report as `todo` while failing and turn into a failure if they unexpectedly pass.
- **Requirement sources:**
  - `cited`: an external figure, such as ITU-T Q.24 as cited in the verification plan. Confirm it against the course specification.
  - `proposed`: a target chosen for this project.
  - `analytic`: follows from the design.
- **Analytic versus measured:** analytic predictions are stored under `analytic` in each result and never under `measured`.
- **Noise protocols:**
  - **A:** the app's experiment: a 100 ms tone at amplitude 0.35 and `addAWGN`, with no padding.
  - **B:** the same tone with 100 ms of silence on each side. Noise covers the whole buffer, and sigma = RMS(tone)/10^(SNR/20).

  Clean round-trip results are kept separate from noisy ones. A clean pass says nothing about robustness to noise (IT-NZ-06).

## Not covered (needs a browser)

- Real `AudioContext.decodeAudioData` resampling. The stub returns the file at its own sample rate.
- Microphone input and `MediaRecorder`.
- Web Audio playback.
- Chart.js rendering.
- DOM and UI wiring in `app.js`, and `analysis.js`. Neither is loaded in the sandbox; their hashes are recorded only.
- Processing time is machine-dependent. It is recorded but never compared.
