# DTMF Signal Lab: tests

The application in `index.html`, `css/` and `js/` is a static site with no build step. P0–P2 run the **unmodified** application scripts inside a Node.js `vm` sandbox and need Node.js only. P4 runs the unmodified site in real Chromium through Playwright. Its test-only dependencies are isolated in `tests/browser/` (see [browser/README.md](browser/README.md)). CI uses Node 26.

```
node tests/run-all.js                 # everything: P0 + P1 + P2 + baseline verification + P4 browser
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
| P4 | `tests/browser/` | Playwright + Chromium tests of the real page: navigation, encoder and WAV download, file and (fake-device) microphone decoding, charts, noise UI and Web Audio behaviour. See [browser/README.md](browser/README.md). |

P3 files:

| File | Purpose |
|---|---|
| `run-all.js` | The unified command, which also writes the summary and the optional JSON report |
| `regression/reporter.mjs` | `node:test` reporter that emits one JSON line per test result |
| `regression/runner.js` | Runs each test file in its own `node --test` process, classifies results, and compares them with the inventory |
| `regression/inventory.json` | Every registered test file and test name, with its expected class: `PASS` or `EXPECTED_FAILURE` |
| `regression/baseline-check.js` | Read-only checks of the committed P2 baseline, plus a reproduction run |
| `regression/browser-suite.js` | Runs Playwright for P4, classifies its JSON report, and checks that no process from the run outlives it |
| `regression/fixtures/*.fixture.js` | Files with known outcomes, used by the runner's self-check (they are not `*.test.js`, so no suite picks them up) |

## Running suites individually

From the project root:

```
node --test "tests/harness/test/*.test.js"     # P0 (or: cd tests/harness && npm test)
node --test tests/unit/                        # P1
node --test tests/integration/                 # P2
node tests/integration/generate-baseline.js --out "$(mktemp -d)" \
     --verify tests/integration/baselines/3d7b6dddf1ae   # P2 baseline reproduction only
cd tests/browser && npx playwright test                 # P4 (after npm ci + playwright install chromium)
```

Plain `node --test` prints `todo` for an expected failure, and it does **not** fail on a failing `todo` test. Use the unified runner for a correct pass/fail decision. It can also run a subset:

```
node tests/run-all.js --suite P1
node tests/run-all.js --suite P2 --suite P2-baseline
node tests/run-all.js --json report.json      # also write a machine-readable report
node tests/run-all.js --concurrency 1         # files one at a time (default min(4, CPUs))
```

Suite IDs: `P3-selfcheck`, `P0`, `P1`, `P2`, `P2-baseline`, `P4`. `--suite ID` selects suites and `--exclude ID` removes one. Suites that do not run are listed as `NOT RUN` in the summary, and the run is labelled `partial run`.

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

The committed baseline is `tests/integration/baselines/<first 12 hex digits of the app code hash>/`. Today that is `3d7b6dddf1ae/`: 26 experiment files, `requirements.json` and `index.json`.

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

## Regenerating a baseline (deliberate only)

Regenerate only when the application has changed on purpose, or when the P2 experiments themselves change. Do it locally and never in CI:

```
node tests/integration/generate-baseline.js                 # writes baselines/<new codeHash12>/
node tests/integration/generate-baseline.js --out /tmp/check \
     --verify tests/integration/baselines/<new codeHash12>    # second run must give 0 differences
node tests/run-all.js
```

Review the new JSON (`git diff --no-index` against the old directory) and explain every changed value in the commit. Commit the new directory as its own change. Remove the old directory only if it no longer corresponds to any supported code version. P2 CHAR tests that pin measured values must then be reviewed as well. A changed behaviour is a finding, not something to update silently.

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
Suite                  Files     Tests  Pass  Expected fail  Unexpected  Inventory/problems  Result
P3 runner self-check       -  6 checks     6              -           0                   -    PASS
P0 harness                 6        71    71              0           0                   0    PASS
P1 unit                    9        86    77              9           0                   0    PASS
P2 integration             7        50    39             11           0                   0    PASS
P2 baseline integrity      -  8 checks     8              -           0                   -    PASS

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
  - then runs the **complete** pipeline, `node tests/run-all.js` (P0–P2, baseline and P4);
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

There is no `npm install` and no build step. The job fails on any unexpected failure, inventory issue, failed baseline check or modified file.

## Known limitations

- **No missing-file check in P2 `--verify`:** it compares `requirements.json` only when that file exists in the baseline being verified. P3 compensates with the exact file-set check (check 2); the P2 verifier is unchanged.
- **Exact float equality across Node versions:** baseline equality is exact on floating-point results computed by V8. The baseline was produced with Node v26.13.1. A different V8 build could in principle change the last bits of `Math.*` results and make verification fail. CI pins the Node major version for this reason. If this happens, investigate before regenerating anything.
- **One timing-based SPEC test:** `IT-SP-03` asserts a real-time factor below 1. Measured values are about 0.0015–0.005, so the margin is more than 200×.
- **P4 runs Chromium only, on Linux, through a fake capture device.** See the limitations in [browser/README.md](browser/README.md).
- **P4's offline test strategy:** the page loads Chart.js from an unpinned CDN URL. P4 replaces that response with the pinned npm copy, so a future CDN version is not what the tests exercise.
