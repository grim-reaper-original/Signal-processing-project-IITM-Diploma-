# DTMF Signal Lab: tests

The application in `index.html`, `css/` and `js/` is a static site with no build step. P0–P2 run the **unmodified** application scripts inside a Node.js `vm` sandbox and need Node.js only. P4 runs the unmodified site in real Chromium through Playwright. Its test-only dependencies are isolated in `tests/browser/` (see [browser/README.md](browser/README.md)). CI uses Node 26.

```
node tests/run-all.js                 # everything: P0 + P1 + P2 + baseline verification + baseline equivalence + P4 browser
node tests/run-all.js --exclude P4    # without the browser suite (no npm install needed)
```

P4 needs a one-time `cd tests/browser && npm ci && npx playwright install chromium`. Without it, the P4 suite **fails** with that instruction; it is never skipped silently.

## Architecture

| Phase | Directory | What it is |
|---|---|---|
| P0 | `tests/harness/` | Deterministic harness: app loader (`load-app.js`, seeded `Math.random`, file SHA-256s), seeded RNG, independent signal generators, metrics, WAV parser, JSON result manifests. Its own tests are in `tests/harness/test/`. See [harness/README.md](harness/README.md). |
| P1 | `tests/unit/` | Unit tests for individual DSP functions (Goertzel, tables, generators, frame validator, RMS, WAV, resampler, noise). See [unit/README.md](unit/README.md). |
| P2 | `tests/integration/` | Full-pipeline tests (generate → WAV → resample → decode), the experiment registry (`lib/`), the baseline generator and the committed baseline in `baselines/<codeHash12>/`. See [integration/README.md](integration/README.md). |
| P3 | `tests/run-all.js`, `tests/regression/`, `.github/workflows/regression.yml` | Unified runner, result classification, test inventory, baseline integrity checks and CI. |
| P5 | `js/*.js`, `tests/regression/baseline-equivalence.js` | Behaviour-preserving refactoring of the application (see [Application structure](#application-structure-after-p5)) and the permanent equivalence check of every new baseline against the original one. |
| P4 | `tests/browser/` | Playwright + Chromium tests of the real page: navigation, encoder and WAV download, file and (fake-device) microphone decoding, charts, noise UI and Web Audio behaviour. See [browser/README.md](browser/README.md). |

P3 files:

| File | Purpose |
|---|---|
| `run-all.js` | The unified command, which also writes the summary and the optional JSON report |
| `regression/reporter.mjs` | `node:test` reporter that emits one JSON line per test result |
| `regression/runner.js` | Runs each test file in its own `node --test` process, classifies results, and compares them with the inventory |
| `regression/inventory.json` | Every registered test file and test name, with its expected class: `PASS` or `EXPECTED_FAILURE` |
| `regression/baseline-check.js` | Read-only checks of the committed P2 baseline, plus a reproduction run |
| `regression/baseline-equivalence.js` | Read-only comparison of the current code's baseline with the immutable original baseline; the list of excluded fields is defined here (`IGNORED`) |
| `regression/reference-baseline.json` | Pins the original baseline: its directory, code hash, source commit and the SHA-256 of all 28 files |
| `regression/baseline-migrations.json` | P6: recorded, reviewed behaviour changes relative to the reference; only `approved` entries are applied (see [Baseline migrations](#baseline-migrations-p6)) |
| `regression/migration-reports/*.md` | Human-readable comparison report for each migration, generated from the JSON record |
| `regression/browser-suite.js` | Runs Playwright for P4, classifies its JSON report, and checks that no process from the run outlives it |
| `regression/fixtures/*.fixture.js` | Files with known outcomes, used by the runner's self-check (they are not `*.test.js`, so no suite picks them up) |

## Application structure (after P5)

P5 refactored the application for testability without changing its behaviour. It is still six classic scripts that share globals, loaded by `index.html` in this order: `dsp.js`, `encoder.js`, `decoder.js`, `analysis.js`, `noise.js`, `app.js`. No file, build step or dependency was added. Every earlier global name, signature and return shape is unchanged. The new functions are additional globals, reachable in the sandbox with `app.get(name)`; the harness's fixed `app.api` list is unchanged.

| File | Responsibility | Browser APIs used |
|---|---|---|
| `dsp.js` | DTMF tables, tone synthesis, Goertzel. `detectDTMFFrequencies` and `decodeDTMFFrame` are an alternative detection path that the app does not use (documented, kept). | none |
| `encoder.js` | Sections: shared audio state (`audioContext`, `generatedSequence`), Web Audio playback, sequence generation, WAV encoding, WAV download | `AudioContext`, `Blob`, `URL`, `document` (download link only) |
| `decoder.js` | Frame measurements, frame validation, frame extraction, the digit-state tracker, the decoding pipeline, resampling, mono mixing, browser audio input | `AudioContext` and `File`/`Blob` (only in `readFileBytes`, `decodeAudioBuffer` and `decodeAudioFile` through `getAudioContext`) |
| `analysis.js` | Frame selection, chart-data calculations, chart rendering, DOM output | `document`, `Chart` |
| `noise.js` | Noise generation, parameter reading and validation, the trial runner, rendering, the controller; the button listener is registered here | `document`, `Chart`, `console` |
| `app.js` | Named handlers for every control (`activateTab`, `handleKeypadClick`, `handlePlaySequence`, `handleDownloadWav`, `handleDecodeFile`, `handleStartMic`, `processMicRecording`, `handleStopMic`), `displayDecodedResult`, and one wiring section in the original registration order | `document`, `navigator.mediaDevices`, `MediaRecorder`, `Blob` |

Decoder data flow:

```
File/Blob --readFileBytes--> ArrayBuffer --decodeAudioBuffer(ctx)--> AudioBuffer
  --mixToMono--> Float32Array @ buffer rate --resampleAudio--> Float32Array @ 8 kHz
  --decodeAudioSamples--> { sequence, digits, frames }      (+ samples, added by decodeAudioFile)
       for each start in getFrameStarts(n, frameSize, hopSize):
           frame  = extractFrame(samples, start, frameSize)
           result = validateDTMFFrame(frame)                 RMS gate, Goertzel, dominance, tone presence (P6), key
           frames.push({ time: start / 8000, result })
           nextDigitState(state, result ? result.key : null) two-frame confirmation, silence re-arm
  --> displayDecodedResult (app.js) --> updateAnalysis (analysis.js)
```

New helper interfaces (all pure unless noted):

| Function | Interface |
|---|---|
| `getFrameStarts(sampleCount, frameSize, hopSize)` | `[0, hop, 2·hop, …]` while `start + frameSize <= sampleCount` |
| `extractFrame(samples, start, frameSize)` | `samples.slice(start, start + frameSize)` |
| `createDigitState()` | `{ previousKey: null, candidateKey: null, candidateCount: 0, silenceCount: 0 }` |
| `nextDigitState(state, key)` | `{ state, emitted }`. `key` is `null` for a rejected frame; `emitted` is the accepted digit or `null`. The input state is not modified. |
| `trackDigits(frameKeys)` | the digits that `decodeAudioSamples` would emit for those per-frame keys |
| `mixToMono(audioBuffer)` | channel average as a `Float32Array` (any object with `numberOfChannels`, `length`, `getChannelData`) |
| `readFileBytes(file)`, `decodeAudioBuffer(ctx, bytes)` | browser: `file.arrayBuffer()`, `ctx.decodeAudioData(bytes)` |
| `encodeWavBuffer(samples, sampleRate = 8000)` | the WAV bytes as an `ArrayBuffer`; `createWavBlob` wraps them in a `Blob` |
| `triggerDownload(blob, filename)` | browser: object URL and `<a download>` click; the URL is revoked after 1 s |
| `generateGaussianNoise(random = Math.random)`, `addAWGN(signal, snrDB, random = Math.random)` | new **optional** trailing random source; 2 draws per value, as before |
| `readNoiseExperimentParameters()` | DOM: `{ maxSNR, trials }` as numbers |
| `validateNoiseExperimentParameters(maxSNR, trials)` | the original message, or `null` |
| `runNoiseTrials({ maxSNR, trials, random = Math.random, onRow })` | no DOM: `{ snrValues, accuracyValues, rows, totalCorrect, totalIncorrect, totalMissed, totalTrials, overallAccuracy }`. Per trial: 1 draw for the key, then 2 per sample; `onRow` is called after each SNR step. |
| `formatNoiseRow(row)`, `formatNoiseSummary(summary)` | the console line and the status text |
| `selectAnalysisFrame(frames)`, `extractFrameSamples(samples, time)` | the first accepted frame and its samples |
| `buildWaveformData(frameSamples)`, `buildFrequencyData(detected)` | chart data: `{ labels, values }` and `{ labels, powers, colors }` |
| `formatAnalysisSummary(detected)` | the analysis HTML, character for character as before |
| `applyHannWindow(samples)`, `isToneAtBin(windowed, frequency, rectangularPower)` | P6 (IT-NG-04): `validateDTMFFrame` rejects a frame when the Hann-windowed Goertzel power of its selected low or high bin is below `TONE_PRESENCE.minWindowedPowerRatio` (1e-4, -40 dB) of the rectangular-window power, i.e. the bin holds no tone near it. This does not reject all leakage: for a lone tone the ratio is about −28 to −31 dB at 4 bins and stays above −40 dB out to about 7.5 bins; it falls below −40 dB for the IT-NG-04 cases (10.4–14.4 bins). See D1 in [defect-inventory.md](defect-inventory.md). `DECODER` and every other threshold are unchanged. |
| `readEncoderSettings()`, `validateEncoderSettings(settings)` | `app.js`; the Play range check. The WAV download still skips it (known inconsistency, ENC-08). |

Deliberately preserved for later phases: the double RMS computation in `validateDTMFFrame`, the double decode of microphone recordings, the download path that skips validation, the missing Chart.js guard in `noise.js` (NZ-06), overlapping playback (ENC-05), and the separate `calculateRMS` and `calculateSignalRMS`.

## Running suites individually

From the project root:

```
node --test "tests/harness/test/*.test.js"     # P0 (or: cd tests/harness && npm test)
node --test tests/unit/                        # P1
node --test tests/integration/                 # P2
node tests/integration/generate-baseline.js --out "$(mktemp -d)" \
     --verify tests/integration/baselines/5caf30fe67dc   # P2 baseline reproduction only
node tests/regression/baseline-equivalence.js            # equivalence with the original baseline only
cd tests/browser && npx playwright test                 # P4 (after npm ci + playwright install chromium)
```

Plain `node --test` prints `todo` for an expected failure, and it does **not** fail on a failing `todo` test. Use the unified runner for a correct pass/fail decision. It can also run a subset:

```
node tests/run-all.js --suite P1
node tests/run-all.js --suite P2 --suite P2-baseline --suite P2-equivalence
node tests/run-all.js --json report.json      # also write a machine-readable report
node tests/run-all.js --concurrency 1         # files one at a time (default min(4, CPUs))
```

Suite IDs: `P3-selfcheck`, `P0`, `P1`, `P2`, `P2-baseline`, `P2-equivalence`, `P4`. `--suite ID` selects suites and `--exclude ID` removes one. Suites that do not run are listed as `NOT RUN` in the summary, and the run is labelled `partial run`.

## How results are classified

P1 and P2 tests are written with `unitCase` (`tests/unit/_helpers.js`) and labelled `[CHAR]` or `[SPEC]`:

- **CHAR (characterisation):** pins what the application does today, defects included. It must pass.
- **SPEC (specification):** states a requirement. If the application does not meet it today, the test is marked `knownFailure`. The wrapper runs the body and requires it to fail; it then reports the test to `node:test` as passed with `todo: "KNOWN FAILURE: <reason>"`. If the body unexpectedly passes, the wrapper fails the test.

`run-all.js` classifies every test result as one of:

| Class | Rule |
|---|---|
| `PASS` | The test passed with no `todo`/`skip` marker |
| `EXPECTED_FAILURE` | The test passed with a `todo` starting with `KNOWN FAILURE:`, meaning a registered known defect still fails as documented. **It is never counted as a pass.** |
| `UNEXPECTED` | Anything else: a failing test (including a failing `todo` test, which `node:test` itself would ignore), a known failure that now passes, a skipped test, a `todo` without the marker, a file that fails to load, or a file that defines no tests |

Each run is also compared with `regression/inventory.json`. These are **inventory issues** and make the run fail:

- a test file that exists but is not registered, or is registered but missing;
- a registered test that did not run, or a test that runs but is not registered;
- a test whose class differs from the inventory (for example, a test newly marked `knownFailure`).

The runner also fails a file when `node:test`'s own count disagrees with the classified count, when tests are cancelled, or when the test process exits nonzero without a failing test.

**P4 (Playwright).** The runner reads Playwright's JSON report:

| Class | Rule |
|---|---|
| `PASS` | Status `expected` with expected status `passed` |
| `EXPECTED_FAILURE` | A `test.fail()` test that failed as required **and** carries a `fail` annotation starting with `KNOWN DEFECT:` |
| `UNEXPECTED` | A failure, a timeout, a skip, a flaky test (retries are 0), a `test.fail()` without the marker, or a known defect that now passes |

P4 tests also fail on any undeclared console error, uncaught page exception or external network request (the `guard` fixture). The P4 suite also fails if any process started by the run (server, Chromium, helpers) is still alive afterwards. The check finds such processes through an environment marker in `/proc`, so it is Linux only.

The `P3-selfcheck` suite runs first. It checks that the classifier labels the fixture files correctly (pass, expected failure, plain failure, known failure that passes, skip, failing todo, unmarked todo, crash, empty file) and that inventory drift is detected. If the classifier is broken, the run fails.

## Baseline verification

Each baseline is `tests/integration/baselines/<first 12 hex digits of the app code hash>/`: 26 experiment files, `requirements.json` and `index.json`. Two are committed:

| Directory | Code | Role |
|---|---|---|
| `3d7b6dddf1ae/` | the application before P5 (commit `e431f50`) | **Original reference. Immutable.** Pinned by SHA-256 in `regression/reference-baseline.json`. |
| `5caf30fe67dc/` | the application after the P5 refactoring | Baseline of the current code, checked by `P2-baseline` and the IT-BL tests. Equivalent to the reference (see below). |

The `P2-baseline` suite (`regression/baseline-check.js`) checks:

1. A baseline directory exists for the **current** code hash, computed from `js/dsp.js`, `encoder.js`, `decoder.js` and `noise.js` as loaded by the harness. If the application changes, this fails until a baseline is regenerated on purpose.
2. The file set is exactly the registry's experiments plus `requirements.json` and `index.json`. Nothing may be missing or extra.
3. Every experiment manifest is valid:
   - `experimentId` matches the file;
   - the seed record is present and correct (namespace `P2`, scheme, integer root seed);
   - params, environment and code hash are recorded and match the current app;
   - `metrics.kind` is `characterisation`;
   - the `deterministic` flag matches the registry.
4. `index.json` records the SHA-256 of all 8 application files (`index.html`, `css/style.css`, `js/*.js`) and the sandbox scripts, and each matches the file on disk.
5. `requirements.json` is the separate specification view: every status is `met` or `not met`, and every evidence file exists.
6. Timing experiments (`performance.*`) are marked non-deterministic and are excluded from equality checks.
7. Reproduction: the existing P2 generator runs with `--out <new temp dir> --verify <committed dir>`. It re-runs all 26 experiments and compares params, seed, code hash and metrics of the 25 deterministic results plus the deterministic part of `requirements.json`, which must be exactly equal. The temp dir is deleted afterwards.
8. A SHA-256 snapshot shows the baseline directory is byte-identical after the run.

In addition, `run-all.js` snapshots `index.html`, `css/`, `js/`, `tests/harness/`, `tests/unit/`, `tests/integration/` and `tests/browser/` before and after the run (without the git-ignored `node_modules/`, `test-results/`, `playwright-report/` and `.generated/`), and fails if anything changed. CI also checks that `git status` is clean after the run.

**Nothing in the runner or CI writes to the baseline.** Calling `generate-baseline.js` without `--out` writes into `baselines/<codeHash12>/`, which is why the runner always passes a temporary `--out`.

## Baseline versioning and equivalence

> **P6 (defect corrections) extends this with recorded migrations; see [Baseline migrations](#baseline-migrations-p6).** The reference stays the original `3d7b6dddf1ae/`.

The code hash covers `js/dsp.js`, `encoder.js`, `decoder.js` and `noise.js` byte for byte, so even a comment change needs a new baseline directory. A new directory on its own proves only that the new code reproduces **itself**. The `P2-equivalence` suite (`regression/baseline-equivalence.js`) therefore compares the baseline of the current code with the original reference, `3d7b6dddf1ae/`, and fails the run unless they are equivalent. It checks:

1. **Reference integrity:** all 28 reference files match the SHA-256 values pinned in `regression/reference-baseline.json`, and no file was added or removed.
2. A baseline exists for the current code hash. If the code hash equals the reference hash, the reference is compared with itself.
3. **Identical experiment sets:** the same 28 file names in both directories, equal to the experiment registry.
4. **Identical parameters** (`manifest.params`), **seeds** (`manifest.seed`), **measurements and result structures** (`metrics`), and **metadata** (schema version, experiment id, environment, the list of code file paths) of all 26 experiments.
5. `requirements.json` and `index.json` are equivalent: thresholds, sources, evidence, measured values, statuses, file lists, stubs, seed scheme, environment and the experiment list.
6. Every exclusion rule matches fields that exist, so a rule cannot hide a stale or misspelt path.
7. A comparator self-test: in-memory mutations of the reference data must be classified correctly. These are a one-ulp change of a measured value, a changed parameter, a changed seed, an extra field, a changed environment, a changed code file path, a timing rule used outside its scope, and a changed deterministic requirement status, which must all be reported; changed timestamps and code hashes, timing fields of the timing experiment and REQ-SP-realtime timing values, which must not.
8. Neither baseline changed during the check.

Comparison is exact. Numbers are compared with `Object.is`, so one ulp, or `-0` against `0`, is a difference. Keys and JSON types must match everywhere, including in excluded fields. A failure lists the file, the JSON path and both values.

### Fields excluded from equivalence

Only these values may differ. Each is listed in `IGNORED` in `regression/baseline-equivalence.js`, with its scope and reason. In the paths, `*` is one key or array element.

| Category | Field | Files |
|---|---|---|
| Code identity | `manifest.code.codeHash` | all 28 |
| Code identity | `manifest.code.files.*.sha256`, `manifest.code.files.*.bytes` (paths are compared) | all 28 |
| Code identity | `applicationFiles.*.sha256`, `applicationFiles.*.bytes`, `sandboxScripts.*.sha256`, `sandboxScripts.*.bytes` (paths are compared) | `index.json` |
| Timestamp | `manifest.createdAt` | all 28 |
| Timing | `experiments.*.wallSeconds` | `index.json` |
| Timing | `metrics.measured.decode.{medianMs, p95Ms, realTimeFactor}`, `metrics.measured.decodeAudioFile.{medianMs, realTimeFactor}`, `metrics.measured.resample48kTo8k.{medianMs, realTimeFactor}`, `metrics.measured.validateFrame.microsecondsPerFrame` | only experiments marked `deterministic: false` in both the registry and the file (today `performance.processing-time.json`) |
| Timing | `requirements.[id=REQ-SP-realtime].measured.{decode, decodeAudioFile}` and `.status` (the status is computed only from those two real-time factors) | `requirements.json` |
| Timing | `requirementSummary.[id=REQ-SP-realtime].status` | `index.json` |

Not excluded: `manifest.environment` (Node version, platform, architecture, CPU model and count), the deterministic parts of `performance.processing-time` (`audioSec`, `decodedCorrectly`, params and seed), and every other requirement status.

The summary prints how many excluded fields exist and how many actually differ, per category. For `5caf30fe67dc/` against the reference: code identity 276 fields (272 differ; the 4 that do not are `index.html` and `css/style.css`, which P5 did not change), timing 38 fields (29 differ), timestamps 28 fields (28 differ). No other value differs.

## Regenerating a baseline (deliberate only)

Regenerate only when the application has changed on purpose, or when the P2 experiments themselves change. Do it locally and never in CI:

```
node tests/integration/generate-baseline.js                 # writes baselines/<new codeHash12>/
node tests/integration/generate-baseline.js --out /tmp/check \
     --verify tests/integration/baselines/<new codeHash12>    # second run must give 0 differences
node tests/run-all.js
```

Review the new JSON (`git diff --no-index` against the old directory) and explain every changed value in the commit. Commit the new directory as its own change. Remove the old directory only if it no longer corresponds to any supported code version. P2 CHAR tests that pin measured values must then be reviewed as well. A changed behaviour is a finding, not something to update silently.

`P2-equivalence` must still pass against the original reference. A refactoring that keeps behaviour passes it. A deliberate behaviour change, such as a later defect fix, makes it fail by design and names every changed value. Accepting such a change means choosing a new reference on purpose: pin the reviewed directory in `regression/reference-baseline.json` and explain why in the commit. Never edit or delete files in a pinned reference directory, and never add a field to `IGNORED` to make a run pass.

## Baseline migrations (P6)

A defect correction changes behaviour on purpose, so its baseline cannot be equivalent to the reference. Such a change is accepted only through a recorded, reviewed **migration** in `regression/baseline-migrations.json`. The reference (`reference-baseline.json`, `3d7b6dddf1ae/`) and every earlier baseline directory stay immutable.

- A migration lists every changed value as an exact replacement: `file`, `path` (array of segments, array elements labelled `[id=…]`, `[path=…]` or `[N]`), `reference` (old value), `candidate` (new value), `expected` and `effect` (`improvement`, `neutral` or `adverse-interaction`), plus a `cause` per file.
- `P2-equivalence` builds the expected state as *reference + approved migrations, in file order*. Each replacement must find exactly its recorded old value. The current baseline must then equal the expected state with the same exact comparison and the same `IGNORED` list. There are no tolerances, and a migration may not touch an excluded field.
- A migration with `"status": "proposed"` is never applied. Approval means setting `"status": "approved"` with `approvedBy` and `approvedOn`; the check refuses an approved migration with a change not marked `expected: true` or a file without a cause.
- Equivalence of the P5 baseline is unaffected: with no approved migration the expected state is the reference itself.

Workflow for one correction (one defect, one migration):

```
node tests/integration/generate-baseline.js --out tests/integration/baseline-candidates/<codeHash12>   # candidate, NOT active
node tests/regression/baseline-equivalence.js --propose --id P6-NN --defect <test id> \
     --summary "<what changed>" --candidate tests/integration/baseline-candidates/<codeHash12>
#   review: fill "causes", set "expected"/"effect" per change (the file is invalid until then)
node tests/regression/baseline-equivalence.js --candidate tests/integration/baseline-candidates/<codeHash12>                     # must FAIL (not approved)
node tests/regression/baseline-equivalence.js --candidate tests/integration/baseline-candidates/<codeHash12> --include-proposed  # preview: must pass
```

Activation, only after explicit approval of the differences:

1. set the migration to `"approved"`, with `approvedBy` and `approvedOn`;
2. `mv tests/integration/baseline-candidates/<codeHash12> tests/integration/baselines/<codeHash12>`. Use ordinary `mv`: a candidate is normally untracked, and `git mv` refuses untracked paths. Use `git mv` only if the candidate was already committed. The moved files must keep their SHA-256 values; the activated directory is untracked until it is committed;
3. `node tests/run-all.js`.

Until then `P2-baseline` check 1, `P2-equivalence` and IT-BL-01..03 fail, naming the unactivated candidate. These failures are the expected state of an unapproved correction, not test results to work around.

A correction that changes no baseline value (only code identity, timings and timestamps, which are excluded fields) has no migration: the validator rejects a migration with no changes. Its candidate must pass `node tests/regression/baseline-equivalence.js --candidate tests/integration/baseline-candidates/<codeHash12>` as it stands, and it is activated with steps 2 and 3 only, after explicit approval. Record it in the table below with "none" in the Migration column.

| Migration | Defect | Status | Candidate | Report |
|---|---|---|---|---|
| P6-01 | IT-NG-04 (and its frame-level twin FV-09) | approved 2026-12-05, active | `baselines/dadc23b3e45a/` | [migration-reports/P6-01-IT-NG-04.md](regression/migration-reports/P6-01-IT-NG-04.md) |
| P6-03 | IT-NZ-04, FV-10 (D2; new known failure FV-11) | approved 2026-12-25, active | `baselines/27dd5abae8d4/` | [migration-reports/P6-03-D2.md](regression/migration-reports/P6-03-D2.md) |
| none (P6-02) | TG-11, SQ-09 (D9; no baseline value changes) | approved 2026-12-25, active | `baselines/d5eb1bce8982/` | [migration-reports/P6-02-D9.md](regression/migration-reports/P6-02-D9.md) |

## Adding a test without breaking determinism

1. Put it in the right phase:
   - `tests/harness/test/` for the harness itself;
   - `tests/unit/` for one DSP function;
   - `tests/integration/` for the pipeline.

   Name the file `*.test.js`.
2. Use `unitCase` with a unique ID and `kind`. Mark a SPEC test the app does not meet with `knownFailure: '<why>'`. Never mark a CHAR test that way.
3. Take every random value from the harness RNG:
   - `new Rng(deriveSeed(...))` in P0/P1, or `C.rngFor(experimentId, ...labels)` in P2;
   - when calling the app's own random code, run it under `app.withRandom(rng, fn)`. The sandbox `Math.random` throws otherwise.
   
   Give each trial its own derived seed. Do not depend on wall-clock time, the file system or test order, and do not assert on timings, except a coarse bound like the existing real-time-factor check.
4. For a new P2 measurement, add it to `tests/integration/lib/index.js` (with `deterministic: false` if it involves timing), then regenerate the baseline deliberately as described above.
5. Register the test: run `node tests/run-all.js --write-inventory`. It refuses to write while any result is unexpected. Review `git diff tests/regression/inventory.json`; it must show only the tests you added.
6. Run `node tests/run-all.js` twice. The two `--json` reports must have identical `deterministic` sections.

## Reading the report

```
Suite                               Files      Tests  Pass  Expected fail  Unexpected  Inventory/problems  Result
P3 runner self-check                    -   7 checks     7              -           0                   -    PASS
P0 harness                              6         71    71              0           0                   0    PASS
P1 unit                                 9         86    77              9           0                   0    PASS
P2 integration                          7         50    39             11           0                   0    PASS
P2 baseline integrity                   -   8 checks     8              -           0                   -    PASS
P2 baseline equivalence (original)      -  12 checks    12              -           0                   -    PASS
P4 browser (Chromium)                   7         49    47              2           0                   0    PASS

Tests (P0-P2): 207 total | 187 passed | 20 expected failures (known defects, not passes) | 0 unexpected failures
```

- **Expected fail:** known application defects, listed by name as `XFAIL` under each suite. They are documented requirement violations, not successes. Overall `PASS` means that nothing changed relative to the recorded state, defects included. It does not mean the application meets its specification; see `requirements.json` for that.
- **Unexpected:** each one is listed as `FAIL <test> [file] <reason>`, with the assertion message and the test process's stderr. On GitHub each also becomes an `::error` annotation.
- **Inventory/problems:** registration drift or runner-level problems, listed as `INVENTORY …` and `PROBLEM …`.
- The exit code is `0` only when every selected suite passes and no protected file changed. It is `1` otherwise, and `2` if the runner itself crashes.
- `--json FILE` writes a `deterministic` section (classes, counts and checks, which must match between runs) and a separate `timing` section (wall times, which vary and must never be compared).

## Continuous integration

`.github/workflows/regression.yml` runs on every push to `main` and every pull request targeting `main`, on `ubuntu-24.04` with Node.js 26. All actions are pinned to commit SHAs. It has two jobs:

- **`browser` (P4):**
  - runs `npm ci` in `tests/browser` and `npx playwright install --with-deps chromium`;
  - then runs the **complete** pipeline, `node tests/run-all.js` (P0–P2, baseline, baseline equivalence and P4);
  - always uploads the Playwright HTML report (`playwright-report`), the screenshots, traces and JSON (`playwright-test-results`), and the regression JSON (`regression-report-full`);
  - verifies that the run modified no file that is not git-ignored.

  This is a separate job so the P0–P3 job stays dependency-free and fast.
- **`regression` (P3):** described below. It runs `node tests/run-all.js --exclude P4`, so P4 shows as `NOT RUN` there.

Steps of the `regression` job:

1. Check out the repository.
2. Set up Node 26 and print the version and commit.
3. Run `node tests/run-all.js --exclude P4 --json "$RUNNER_TEMP/regression-report.json"`. Each suite's output is in its own collapsible log group, unexpected failures appear as annotations, and the summary table is written to the job summary page.
4. Always run `git diff --exit-code` and require a clean `git status`, proving that the run modified, created and regenerated nothing.
5. Always upload the JSON report as the `regression-report` artifact.

There is no `npm install` and no build step. The job fails on any unexpected failure, inventory issue, failed baseline or equivalence check, or modified file.

## Known limitations

- **No missing-file check in P2 `--verify`:** it compares `requirements.json` only when that file exists in the baseline being verified. P3 compensates with the exact file-set check (check 2); the P2 verifier is unchanged.
- **Exact float equality across Node versions:** baseline equality is exact on floating-point results computed by V8. The baseline was produced with Node v26.13.1. A different V8 build could in principle change the last bits of `Math.*` results and make verification fail. CI pins the Node major version for this reason. If this happens, investigate before regenerating anything.
- **Equivalence compares the environment exactly:** both baselines were generated with Node v26.13.1 on the same machine. A baseline regenerated with another Node version or CPU fails `P2-equivalence` on `manifest.environment`, even if every measurement is equal. Environment is deliberately not excluded. Regenerate on the reference environment, or review the change and accept it as a new reference.
- **One timing-based SPEC test:** `IT-SP-03` asserts a real-time factor below 1. Measured values are about 0.0015–0.005, so the margin is more than 200×.
- **P4 runs Chromium only, on Linux, through a fake capture device.** See the limitations in [browser/README.md](browser/README.md).
- **P4's offline test strategy:** the page loads Chart.js from an unpinned CDN URL. P4 replaces that response with the pinned npm copy, so a future CDN version is not what the tests exercise.
