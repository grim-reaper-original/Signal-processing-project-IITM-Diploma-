# P1 unit tests

Unit tests for the DSP functions of the unmodified application, loaded through
the P0 harness (`tests/harness/load-app.js`). They need no dependencies and
run on Node.js 20 or later.

```
node --test tests/unit/          # from the project root
```

## Test kinds

Every test name has the form `<ID> [CHAR|SPEC] <title>`, and prints its
`function`, `expected` and (where known) `actual` behaviour as diagnostics.

- **CHAR (characterisation)** records what the application does today,
  including quirks and defects. It must pass. If it fails, the behaviour has
  changed, and the test should be reviewed together with the change.
- **SPEC (specification)** states what the application should do. A SPEC test
  that fails today is marked `knownFailure`. It runs, must fail, and is
  reported as TODO with the real failure message. If a known failure starts
  passing, the test **fails** until its status is updated on purpose.

Requirement thresholds used by SPEC tests are defined, with their sources,
in `REQUIREMENTS` in `_helpers.js`.

## Files

| File | Application functions |
|---|---|
| `_helpers.js` | `unitCase` (CHAR/SPEC wrapper), shared app instance, independent DFT, tolerance helpers, cross-realm error check, interpolation gain bound |
| `goertzel.test.js` | `goertzel`, `analyzeDTMF` |
| `dtmf-tables.test.js` | `DTMF`, `getDTMFFrequencies`, `getDTMFKey`, `detectDTMFFrequencies`, `decodeDTMFFrame` |
| `tone-generator.test.js` | `generateDTMFTone` |
| `sequence-generator.test.js` | `generateSequence` |
| `frame-validator.test.js` | `validateDTMFFrame`, `getTopTwo`, `DECODER` |
| `rms.test.js` | `calculateRMS`, `calculateSignalRMS` |
| `wav-encoder.test.js` | `createWavBlob` |
| `resampler.test.js` | `resampleAudio` |
| `noise.test.js` | `generateGaussianNoise`, `addAWGN` |

## Known-failing specification tests

| ID | Requirement | Observed |
|---|---|---|
| G-06 | DTMF tones measured within 0.5 dB of ideal power | 770/941/1209/1336/1633 Hz lose 0.59-2.96 dB |
| FV-09 | Single tones never accepted | 852 Hz 4/16, 941 Hz 14/16, 1209 Hz 6/16 phases accepted |
| FV-10 | White-noise frames never accepted | **corrected, P6-03**; before: 113/1000 accepted (sigma 0.05) |
| FV-11 | Deviation within ±1.5 % accepted | key # at -1.5 % rejected (D4 with the P6-03 tone-energy check) |
| FV-12 | Deviation >= 3.5 % rejected | 38/72 cases accepted |
| TG-11 | Non-finite duration/amplitude rejected | **corrected, P6-02**; before: returned empty or NaN buffers |
| SQ-09 | Negative pause / non-finite arguments rejected | **corrected, P6-02**; before: overlapping tones, NaN buffers |
| W-07 | Quantisation error <= 0.5 LSB | up to 0.9997 LSB (truncation) |
| RS-07 | Pass-band within ±0.5 dB | -0.52 / -0.63 dB at 1477 / 1633 Hz from 11025 Hz |
| RS-10 | Alias rejection >= 40 dB | 0.00-1.30 dB |
