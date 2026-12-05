# P4 browser tests (Playwright + Chromium)

These tests run the **unmodified** static site (`index.html`, `css/`, `js/`) in real Chromium. They cover what the Node sandbox of P0–P2 cannot reach:

- DOM wiring and tab navigation;
- Web Audio playback;
- WAV downloads;
- real `decodeAudioData`;
- `getUserMedia` with `MediaRecorder`;
- Chart.js rendering.

The site has no build step, and none is added. The only dependencies are test-only and live here, isolated from the project root: `@playwright/test` 1.65.2 and `chart.js` 4.6.2, pinned exactly in `package-lock.json`.

## Install (once)

```
cd tests/browser
npm ci                               # pinned @playwright/test + chart.js into tests/browser/node_modules
npx playwright install chromium      # browser binaries into ~/.cache/ms-playwright
# On CI / fresh Ubuntu also install system libraries:
npx playwright install --with-deps chromium
```

## Run

```
cd tests/browser && npx playwright test                 # P4 only (HTML report in playwright-report/)
cd tests/browser && npx playwright test encoder         # one spec file
cd tests/browser && npx playwright show-report          # open the HTML report
node tests/run-all.js --suite P4                        # P4 with P3 classification and inventory
node tests/run-all.js                                   # every phase (P0-P2, baseline, P4)
```

`P4_PORT` (default 4173) changes the port of the local static server.

## Layout

| Path | Purpose |
|---|---|
| `playwright.config.js` | Two projects. `chromium` runs everything except the microphone spec. `chromium-fake-microphone` runs the microphone spec with Chromium's fake capture device. Both use full Chromium in new headless mode (`channel: 'chromium'`), because the headless shell rejects `getUserMedia` with `NotSupportedError`. There are no retries, and the JSON, HTML and list reporters are all enabled. |
| `server.js` | A static server on 127.0.0.1 (a secure context), Node built-ins only. It serves the repository root as committed and is started by Playwright's `webServer`. |
| `helpers/test.js` | Fixtures (see below), plus `openTab`, `decodeUpload` and `chartState` |
| `helpers/wav-fixtures.js` | Deterministic WAV files from the independent P0 generator and writer (`tests/harness/signals.js`, `wav.js`), plus the fake-microphone file |
| `specs/*.spec.js` | The tests (see below) |
| `.generated/`, `test-results/`, `playwright-report/`, `node_modules/` | Generated and git-ignored |

## Fixtures (`helpers/test.js`)

- **`guard`** (automatic): records console errors, uncaught page exceptions and network requests. A test fails at teardown if anything happened that it did not declare with `guard.expectConsoleError(re)` or `guard.expectPageError(re)`. A declared error that never happens also fails the test.
- **network** (inside `guard`): the page may only reach 127.0.0.1.
  - `index.html` loads `https://cdn.jsdelivr.net/npm/chart.js`, which is unpinned. The tests answer that URL with the pinned local `chart.js@4.6.2/dist/chart.umd.min.js`. When P4 was written, that file was byte-identical to the CDN response (SHA-256 `3f288f4f…`).
  - Every other external request is aborted and fails the test.
  - The production page is unchanged and still loads the CDN in a normal browser.
- **`probe`** (automatic): a test-only init script that observes the following without changing behaviour:
  - `AudioContext` instances;
  - `AudioBufferSourceNode`s (active from `start()` until an immediate `stop()` or the `ended` event);
  - streams returned by `getUserMedia`.
- **`seedRandom`** (option): seeds `Math.random` in the page (mulberry32). It is used by the noise spec so the experiment is reproducible.
- **`contextSampleRate`** (option): an `AudioContext` created without options, as the app creates it, is created at this rate. This emulates audio hardware whose default rate is not 48 kHz.

## Specs

| File | IDs | Covers |
|---|---|---|
| `navigation.spec.js` | NAV-01..04 | Load without errors, four tabs, per-tab panels and controls, 40 repeated switches |
| `encoder.spec.js` | ENC-01..08 | All 12 keys, clearing, playback start and natural end, overlap (CHAR + known-defect SPEC), WAV download parsed independently (header, rate, length, per-tone DFT), invalid input, inconsistent download validation |
| `decoder-file.spec.js` | DEC-01..12 | Single key, all 12 keys, 12-digit sequence, repeats, stereo, six sample rates, silence, no file, empty, truncated, corrupted header, text file |
| `decoder-microphone.spec.js` | MIC-01..05 | Permission granted and denied, Start/Stop state, near-empty recording, three sessions, track release |
| `analysis.spec.js` | ANA-01..07 | Chart creation, Chart.js state and painted pixels, highlight colours, update without duplicates, no-frame input, tab switching and resizing, missing Chart.js |
| `noise.spec.js` | NZ-01..06 | Reduced run, consistency of the displayed numbers and chart, reproducibility with a seed, invalid parameters, repeated runs, missing Chart.js (CHAR + known-defect SPEC) |
| `audio-context.spec.js` | AUD-01..05 | Recorded audio environment, real `decodeAudioData` rates, emulated 44.1, 22.05 and 16 kHz hardware, single-context reuse, no cleanup |

### Expected failures

A SPEC test for a known application defect calls `test.fail(true, 'KNOWN DEFECT: <reason>')`. Playwright then requires the test to fail. The P3 runner classifies it as `EXPECTED_FAILURE`, and only when the annotation starts with `KNOWN DEFECT:`. If the defect is fixed, the test passes, Playwright reports it as unexpected, and the run fails until the marker is removed on purpose. The current known defects are ENC-05 and NZ-06.

Tests marked `[CHAR]` pin current behaviour, including quirks. They must pass.

## Microphone testing: what it does and does not show

- **Covered:** Chromium's fake capture device (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=.generated/fake-microphone.wav`) feeds a looped, deterministic key-"5" signal into a real `getUserMedia` `MediaStream`. The app's real `MediaRecorder` (webm/opus), its double `decodeAudioData`/`decodeAudioFile` path, its decoder and its track clean-up all run unmodified. Permission is granted with `context.grantPermissions(['microphone'])`, or withheld, which produces `NotAllowedError: Permission denied`. No `getUserMedia` mock is used.
- **Not covered:** physical microphones and drivers; OS audio stacks; real echo cancellation, noise suppression and AGC (the fake device reports them enabled although the app requests them off); acoustic coupling from speaker to microphone; other browsers; and the real permission prompt UI.
- **Timing:** each recording lasts a fixed 1.5 s of wall time. That duration is the test's input, not a synchronisation wait. Where the loop is cut is not controlled, so the assertion is "only 5s, at least two".

## Browser audio limitations

- No audio is played to speakers or checked by ear. Playback is verified through the Web Audio graph: source nodes, buffer lengths and `ended` events.
- The default `AudioContext` rate is whatever the host reports (48 kHz here). Other rates are emulated by passing `sampleRate` to the constructor, not by changing the hardware.
- Chromium only. Firefox and WebKit decode, resample and record differently and are not tested.
