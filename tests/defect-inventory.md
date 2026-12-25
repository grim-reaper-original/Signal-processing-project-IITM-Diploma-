# Defect inventory (P6)

Built from the 22 expected failures registered at P5 (`tests/regression/inventory.json`, commit `d5fce4b`): 9 in P1, 11 in P2 and 2 in P4. Each P1 test is mapped by its test body, its `knownFailure` text and the function it exercises, not by its title. Several tests share one root cause, so the 22 tests reduce to 11 defects (D1–D11).

D12 was added after the P6-01 adverse review ([migration-reports/P6-01-ADVERSE-REVIEW.md](regression/migration-reports/P6-01-ADVERSE-REVIEW.md)). It comes from measurements, not from a registered expected failure, so it has no test in the Tests column.

Status column: **open** means still an expected failure. **open (no registered test)** means a measured defect with no SPEC test yet. **corrected (proposed)** means fixed in the working tree, with its baseline migration (or, for a correction that changes no baseline value, its candidate baseline) awaiting approval. **corrected** means fixed, with its baseline migration approved and its baseline active.

| # | Defect (root cause) | Tests | Status |
|---|---|---|---|
| D1 | Window leakage from a tone in one group passes as a tone in the other group | FV-09 (P1), IT-NG-04 (P2) | **corrected**, P6-01 (approved and active 2026-12-05) |
| D2 | No tone-to-total-energy check: noise above the RMS gate passes the relative dominance test | FV-10, IT-NG-02, IT-NZ-04 | **mostly corrected**, P6-03 (approved and active 2026-12-25): FV-10 and IT-NZ-04 pass; IT-NG-02 is still open (3 false digits in 30 minutes) |
| D3 | No frequency-tolerance check: the nearest bin wins whatever the deviation | FV-12, IT-TF-06, IT-NG-06 | open (partly reduced by P6-01) |
| D4 | Integer-bin rectangular Goertzel: up to 2.96 dB loss and nulls one bin from centre (dead spots) | G-06, IT-TF-04, FV-11 | open (FV-11 added by P6-03: key # at −1.5 %) |
| D5 | Resampler: linear interpolation droops in the pass band | RS-07, IT-WR-04 | open |
| D6 | Resampler: no anti-alias low-pass filter | RS-10, IT-WR-06, IT-NG-09 | open |
| D7 | Re-arm needs two consecutive invalid 40 ms frames, so a 40 ms gap between repeated digits collapses them | IT-RT-03 | open |
| D8 | No minimum-duration check: two overlapping valid frames accept a 5–8 ms tone | IT-TF-02 | open |
| D9 | No numeric parameter validation in the generators | TG-11 (`generateDTMFTone`), SQ-09 (`generateSequence`, also the unvalidated Download WAV path) | **corrected**, P6-02 (baseline `d5eb1bce8982`) |
| D10 | WAV encoder truncates instead of rounding | W-07 | open |
| D11 | Browser: playback overlaps; `noise.js` has no Chart.js guard | ENC-05, NZ-06 | open (two independent defects, one per test) |
| D12 | Re-arm on invalid frames inside one continuous tone emits the digit again (duplicate digits) | none registered | open (no registered test) |

## Details

### D1: leakage accepted as a tone (FV-09, IT-NG-04)
- **Expected:** a frame with a tone in only one group is never a digit, since DTMF needs one tone from each group.
- **Actual (P5):**
  - 852, 941 and 1209 Hz single tones decode as "7", "\*" and "\*\*\*" at 16 of 16 phases.
  - At frame level, 941 Hz is accepted at 14/16 phases.
- **Functions:** `validateDTMFFrame` (decoder.js), `goertzel`, `analyzeDTMF` (dsp.js).
- **Root cause:**
  - With a rectangular window, a tone leaks into every bin of the other group, 28–46 dB below the tone in full frames.
  - That leakage falls off by more than 2× from one bin to the next, so it passes the purely relative top/second dominance test (2.0).
  - Nothing checks that the winning bin holds a tone.
- **Why not a twist limit:** CHAR IT-TF-11 pins acceptance up to ±30 dB twist, where the weak tone is weaker than single-tone leakage. A level criterion cannot separate the two cases.
- **Correction P6-01:**
  - Reject the frame if the Hann-windowed power of the selected low or high bin is below −40 dB of its rectangular power.
  - A real tone within 1.5 bins keeps ≥ −8.2 dB; one 2–3 bins away keeps −21 to −28 dB.
  - For leakage from a tone further away, the Hann/rect ratio is not a fixed figure. It depends on the tone's distance from the bin centre and on where that distance falls relative to the rectangular window's nulls (whole-bin distances). Lone-tone measurements, 320-sample frames, over phase:
    - Between nulls the ratio falls about 12 dB per doubling of distance: about −27 dB at 3.5 bins, −28.7 to −30.0 dB at 3.9–4.0 bins, and −40.6 to −42.2 dB at 7.75 bins. Leakage from tones within about 7.5 bins therefore stays above −40 dB.
    - At an exact whole-bin distance both windows' leakage falls to rounding level and the ratio is erratic (up to about +9 dB); close to it, both powers fall together and the ratio stays on its trend.
    - In the IT-NG-04 single-tone cases the nearest bins of the other group are 10.4–14.4 bins away. There the ratio is −45.3 to −53.8 dB, below the threshold.
    - In two-tone frames both tones leak into the bin. The P6-01 dead-spot frames measured −37.7 to −47.7 dB, on both sides of the threshold ([P6-01-ADVERSE-REVIEW.md](regression/migration-reports/P6-01-ADVERSE-REVIEW.md) §3.3).
  - Known documentation issue (deferred): the `TONE_PRESENCE` comment in `js/decoder.js` still says "-45 to -52 dB for a tone 4 or more bins away".
    - Any byte change to `decoder.js` changes the code hash that binds the working tree to the P6-01 baseline (`dadc23b3e45a`, active since 2026-12-05) and to the migration's `toCodeHash`.
    - The comment will therefore be corrected with the next `decoder.js` change, which needs a new baseline anyway.
- **Side effects:** see [migration-reports/P6-01-IT-NG-04.md](regression/migration-reports/P6-01-IT-NG-04.md).
  - Improvements: the twist window widens to +28 dB, and far-detuned pairs are rejected.
  - One adverse interaction, registered as D12: rejected leakage frames inside a dead-spot tone (D4) re-arm the digit tracker.
    - 6 of 5952 dead-spot trials change. In five, one digit becomes two; one existing duplicate gains a third digit.
    - See [P6-01-ADVERSE-REVIEW.md](regression/migration-reports/P6-01-ADVERSE-REVIEW.md).
- **Depends on:** nothing.
  - It exposes D12, with D4 supplying the invalid frames.
  - It does not change D7 (IT-RT-03): REQ-RT-pause40 stays at 132/144.

### D2: noise accepted (FV-10, IT-NG-02, IT-NZ-04)
- **Expected:** noise produces no digits, and exact accuracy is ≥ 0.99 at ≥ 20 dB SNR.
- **Actual:**
  - 113 of 1000 noise frames are accepted (sigma 0.05).
  - 27–82 false digits per minute.
  - Protocol B at 20 dB: 0.856.
- **Functions:** `validateDTMFFrame`, `decodeAudioSamples`.
- **Root cause:** above RMS 0.015 only the relative dominance test remains, and random spectra often pass it.
- **Correction P6-03:**
  - Reject a frame if the two chosen tones hold less than 8.5 % of its energy (`TONE_ENERGY.minFraction = 0.085`).
  - False digits fall from 1927 to 3 in 30 minutes of noise. Protocol B at 20 dB rises from 0.856 to 1. The figures under "Actual" are from before the correction.
- **Side effects:**
  - FV-11 is a new known failure: key # with both tones 1.5 % low is rejected (see D4).
  - Accuracy at −10 dB falls: protocol A 287 to 210 of 360, protocol B 221 to 198.
  - Nine CHAR tests were updated; see [migration-reports/P6-03-D2.md](regression/migration-reports/P6-03-D2.md).
- **Dependencies:** IT-NZ-04 follows from D2. P6-01 does not change any noise result.

### D3: no frequency tolerance (FV-12, IT-TF-06, IT-NG-06)
- **Expected:** a pair is rejected when either tone deviates by ≥ 3.5% (ITU-T Q.24).
- **Actual:**
  - 38 of 72 frame-level cases are accepted.
  - 545 dual-tone-grid pairs beyond the limit decode; after P6-01, 462.
- **Functions:** `validateDTMFFrame`, `goertzel` (integer bins).
- **Root cause:** only the ratio between neighbouring bins is tested.
- **Side effects of a fix:** IT-TF-07/08 and IT-NG-07 (CHAR) pin today's acceptance ranges.
- **Dependencies:** best done together with or after D4, since both depend on bin placement.

### D4: integer-bin Goertzel and dead spots (G-06, IT-TF-04, FV-11)
- **Expected:**
  - On-frequency tones measured within 0.5 dB.
  - Every key accepted inside ±1.5%.
- **Actual:**
  - 5 of 8 frequencies lose more than 0.5 dB, up to 2.96 dB at 1336 Hz.
  - Inside ±1.5 %, keys 1, 7, 8 and \* are not decoded as exactly one digit at about +1.0 to +1.3 %.
    - `timing.deviation-map` (IT-TF-04; phase 0, offset 0) lists 5 points: 1@+1.3 %, 7@+1.3 %, 8@+1.0 %, 8@+1.1 % and \*@+1.3 %.
    - These are not rejections: the tones decode as duplicate digits ("111", "77", "888", "888" and "\*\*\*\*" in P5).
    - The experiment's field `rejectedWithinAcceptBand` and IT-TF-04's `actual` text say "rejected", but they mean "not decoded as exactly the key".
  - `timing.dead-spot-robustness` (IT-TF-09; 5,952 randomised trials) gives the same picture:
    - P5: 5,879 exact, 71 duplicate, 2 wrong key, 0 missed.
    - P6-01: 5,874 exact, 76 duplicate, 2 wrong key, 0 missed.
  - The duplicates come from re-arming inside the tone; see D12.
  - **FV-11 (since P6-03):** key # with both tones 1.4 to 1.5 % low is not decoded.
    - Both tones lie 0.75 to 0.92 bins from their bin centres, so only 2.8 to 5.3 % of the frame energy is measured in the pair. The tone-energy check (D2) needs 8.5 %.
    - Before P6-03 these frames passed on the dominance test alone. The check exposes D4 here; no threshold in 0.06 to 0.20 keeps this case.
- **Functions:** `goertzel` (`k = round(N f / fs)`).
- **Root cause:** a rectangular window with integer bins has a null 25 Hz from the bin centre.
- **Dependencies:**
  - D4 supplies the in-tone invalid frames behind D12 (duplicate digits), as seen in the P6-01 dead-spot trials.
  - D12 uses the same re-arm rule as D7 (IT-RT-03), but it is a separate defect.

### D5 and D6: resampler (RS-07, IT-WR-04; RS-10, IT-WR-06, IT-NG-09)
- **Expected:**
  - Pass band within ±0.5 dB.
  - Images that fold into the DTMF band attenuated by ≥ 40 dB.
  - Content above 4 kHz never decodes.
- **Actual:**
  - Pass band: −0.52 and −0.63 dB at 1477 and 1633 Hz from 11025 Hz.
  - Image rejection: 0–5.8 dB.
  - 108/108 (44.1 kHz) and 132/132 (48 kHz) image-only signals decode.
- **Function:** `resampleAudio`.
- **Root cause:** linear interpolation and no low-pass filter before decimation.
- **Side effects of a fix:** IT-WR-05 and IT-WR-07 (CHAR) pin the current failure pattern, and every WAV path baseline changes.
- **Dependencies:** IT-NG-09 needs D6.

### D7: repeated digits collapse at 40 ms (IT-RT-03)
- **Expected:** 144/144 repeated pairs are detected at a 40 ms pause.
- **Actual:** 132/144; all 12 repeated pairs collapse.
- **Function:** `nextDigitState` (silence re-arm needs `silenceCount >= 2`).
- **Side effects of a fix:** IT-RT-04, -07 and -08 (CHAR) pin the current 43–46 ms bound.
- **Dependencies:**
  - Shares the re-arm rule in `nextDigitState` with D12.
  - D12 is a separate defect with the opposite failure: it re-arms too early, inside one tone.
  - The P6-01 (D1) and D4 interaction seen in the dead-spot trials is recorded under D12, not here.

### D8: no minimum duration (IT-TF-02)
- **Expected:** 20 ms tones are rejected.
- **Actual:** 960/960 accepted; IT-TF-03 pins a 5–8 ms minimum.
- **Function:** `nextDigitState` and the frame overlap.
- **Dependencies:** a fix shares the state machine with D7. Do it as a separate change.

### D9: generator parameter validation (TG-11, SQ-09)
- **Expected:** NaN, infinite and negative arguments throw.
- **Actual:**
  - NaN duration gives an empty buffer.
  - NaN amplitude gives NaN samples.
  - A −10 ms pause gives overlapping tones.
- **Functions:** `generateDTMFTone` (dsp.js), `generateSequence` (encoder.js), and the Download WAV handler (`handleDownloadWav`, ENC-08 CHAR).
- **Dependencies:** none.
- **Correction P6-02:**
  - `generateDTMFTone` throws `RangeError` if `duration` or `amplitude` is not finite.
  - `generateSequence` throws `RangeError` if `duration`, `pause` or `amplitude` is not finite, or if `pause` is negative. The check runs after the existing sequence check, so an invalid sequence still reports "Enter a valid DTMF sequence.".
  - Not changed: a negative `duration` in `generateDTMFTone` still throws only incidentally (TG-10), since TG-11 does not require it; ranges (for example the 50–1000 ms Play limits) stay in `app.js`, so ENC-08 (20 ms download accepted) is unchanged.
  - The UI handlers already catch errors and show `error.message` in the status line, so invalid Download WAV input now gives a message instead of a silent or overlapping file.
  - Tests: TG-11 and SQ-09 pass (known-failure markers removed, assertions unchanged). CHAR TG-10 (NaN half), SQ-07 and SQ-08 pinned the defective behaviour and now pin the rejection; their titles changed, so their inventory keys changed.
  - Baseline: no measured value changes. Candidate `d5eb1bce8982` equals the active baseline `dadc23b3e45a` in every deterministic field and passes `P2-equivalence` without a migration. See [migration-reports/P6-02-D9.md](regression/migration-reports/P6-02-D9.md).

### D10: WAV truncation (W-07)
- **Expected:** quantisation error ≤ 0.5 LSB.
- **Actual:** up to 0.9997 LSB.
- **Function:** `encodeWavBuffer` (`setInt16` truncates).
- **Side effects of a fix:** IT-WR-02 (CHAR) pins the truncation, and the WAV-path baselines change.

### D11: browser defects (ENC-05, NZ-06)
- **ENC-05:**
  - **Expected:** at most one active source.
  - **Actual:** `playSamples` starts a new source without stopping the previous one.
- **NZ-06:**
  - **Expected:** without Chart.js the experiment completes and reports its status.
  - **Actual:** `initializeNoiseChart` calls `new Chart()` unguarded, and the status stays "Running…".
- **Dependencies:** no DSP effect and no P2 baseline effect.

### D12: duplicate digits from invalid frames inside one tone (no registered test)
- **Expected:** one continuous tone produces exactly one digit.
  - No requirement states this explicitly.
  - It is implied by REQ-TF-accept1.5 / IT-TF-04, where "accepted" means decoded `=== key`.
- **Actual:** two consecutive invalid frames inside a continuous tone reset `previousKey`, and the next two valid frames emit the same digit again.
- **Measurements** (P6-01 adverse review §3.4):
  - `timing.dead-spot-robustness` (5,952 trials, ±1.5 %, 100 ms):
    - P5: 71 duplicates.
    - P6-01: 76 duplicates.
    - P6-01 changes exactly 6 trials: 1@+1.3 % "11" → "111"; 1@+1.4 % "1" → "11"; 7@+1.4 % "7" → "77"; 7@+1.5 % "7" → "77"; \*@+1.3 % "\*" → "\*\*" (2 trials).
  - `timing.deviation-map` (phase 0): all 5 D4 points decode as duplicates. 1@+1.3 % is "111" in P5 and "1111" in P6-01.
  - Both tones shifted −3.5 to +3.5 % (scratch sweep with 16 seeded trials per point):
    - 100 ms: P5 788 duplicates, P6-01 841.
    - 200 ms: P5 1,401 duplicates, P6-01 1,476.
  - Nominal frequencies (3,072 signals, 40–300 ms): 0 duplicates in P5 and P6-01.
  - Noisy single 1070 Hz tone (`negative.single-frequency`, `sweepWithLowNoise` case 40, σ = 0.005): "\*" in P5, "\*\*" in P6-01. The tone is a false acceptance (D3/D2) whose duplicate comes from the same re-arm.
- **Conditions:**
  - One tone lies about one bin from the integer Goertzel bin centre (`k = round(N f / fs)`, 25 Hz bins), on the first rectangular-window null (D4):
    - 1209 Hz column (keys 1, 4, 7 and \*): bin centre 1200 Hz; at +1.3 / +1.4 / +1.5 % the tone is 0.99 / 1.04 / 1.09 bins away.
    - 1336 Hz (key 8): bin centre 1325 Hz; at +1.0 / +1.1 % the tone is 0.97 / 1.03 bins away.
  - Some frames of such a tone fail the dominance test, or select a leakage bin (1336 Hz for the 1209 Hz column).
  - Duplicates are more frequent between 1.5 % and 3.5 %.
- **Interaction with P6-01 (D1):**
  - In P5, some in-tone frames selected the 1336 Hz leakage bin and decoded as a wrong key ("2", "8" or "0").
  - A valid wrong key resets `silenceCount` and cannot be emitted on its own. It therefore masked the re-arm.
  - P6-01's tone-presence check rejects those frames (Hann/rect −40.1 to −47.7 dB). That turns them into invalid frames and completes a two-frame gap.
  - The P6-01 frame decisions are correct. The correction unmasks D12; it does not create the re-arm path. P5 already shows D12 without any P6-01 involvement.
- **Functions:** `nextDigitState` (decoder.js; re-arm when `silenceCount >= 2`). The invalid frames come from `validateDTMFFrame` and `goertzel` (D4).
- **Root cause:** the tracker infers a pause only from the number of consecutive invalid frames. It cannot tell a pause between digits from invalid frames inside one tone.
- **Relationship to D7 (IT-RT-03):**
  - Both involve the same re-arm rule, but they are different defects with opposite failures.
  - D7 re-arms too late: a real 40 ms pause rarely yields two invalid frames, so repeated digits collapse (REQ-RT-pause40: 132/144 pairs).
  - D12 re-arms too early: invalid frames inside one tone produce an extra digit.
  - A fix for one is not a fix for the other.
- **Proposed correction (unvalidated hypothesis, not implemented):**
  - Re-arm only if the invalid-frame run also shows an energy drop, for example a minimum frame RMS below 0.7 × the RMS of the last accepted frame.
  - In a scratch replay of P6-01 frame results (review §3.8):
    - It removed all 76 dead-spot duplicates.
    - It left repeated-pair detection at 40, 45, 50, 60 and 100 ms, random sequences and noisy pairs unchanged.
  - Not yet measured: the full baseline effect, real recordings, amplitude fades and the threshold choice. It does not address D7.
- **Side effects of a fix:**
  - IT-TF-09 (CHAR) pins `worst` key 8 at +1.1 % = 0.0625. Those failures are duplicates, so a fix changes that value.
  - The `timing.dead-spot-robustness` and `timing.deviation-map` baselines change.
  - Possibly IT-RT-04/07/08 and IT-NZ-02/03 (CHAR); not measured.
- **Dependencies:**
  - D4 supplies the invalid frames.
  - D7 shares `nextDigitState`; do D7 and D12 as separate changes.
  - D12 was exposed by D1 (P6-01).
