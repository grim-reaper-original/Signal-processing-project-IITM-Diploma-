# P6-01 adverse-change review (investigation only)

- **Migration:** P6-01 (defect IT-NG-04, D1 in `tests/defect-inventory.md`).
  - Status at the time of review: **proposed** (`approvedBy` null, 54 changes).
  - Current status: **approved** on 2026-12-05 (grim-reaper-original) and **active**.
- **Baseline:** `dadc23b3e45a`, now **active** at `tests/integration/baselines/dadc23b3e45a/`. At the time of review it was an inactive candidate at `tests/integration/baseline-candidates/dadc23b3e45a/`; §1 and §6 record that state.
- **References:**
  - Original baseline: `3d7b6dddf1ae`.
  - P5 baseline: `5caf30fe67dc`.
- **Code under review:** P5 = HEAD `d5fce4b`, code hash `5caf30fe67dc…`; P6 = working tree, code hash `dadc23b3e45a…`.
  - The only production difference is `js/decoder.js` (+41 lines, SHA-256 `80efbfcd…`).
  - That change adds one rejection path in `validateDTMFFrame`: the tone-presence check, which compares Hann-windowed with rectangular Goertzel power at −40 dB.
- **Changes in this review:** nothing in the repository other than this file. No production code, test, baseline, migration record or inventory file was changed.
- **Correction (P6-01 documentation reconciliation):**
  - The bin-geometry statements in §2.3 (A1, A2), the §3.2 table and §3.3 were corrected; see [P6-01-DOCUMENTATION-GATE.md](P6-01-DOCUMENTATION-GATE.md), addendum.
  - The original text measured distances from the *nominal* DTMF frequencies (0.63–0.73 bin from 1209 Hz).
  - `goertzel` evaluates the integer bin `k = round(N f / fs)`: for 1209 Hz that is k = 48, centred at **1200 Hz**. The dead-spot tones are 0.99–1.09 bins from that centre.
  - The leakage explanation was also corrected: in full-tone frames the 1336 Hz bin mostly holds leakage from the low tone.
  - No measurement, classification or verdict changed.

Contents:
1. Preflight
2. The four adverse changes
3. The duplicate-digit interaction
4. Activation assessment
5. Missing evidence and open points
6. Integrity at the end of the review
7. Reproduction

---

## 1. Preflight

| Check | Result |
|---|---|
| HEAD | `d5fce4be6c8f26f32c9e5f874ccb977c2454286f` "P5: behaviour-preserving refactoring and baseline equivalence check"; `main` ahead of `origin/main` by 1 |
| `git status --short` | modified (M) and untracked (??) files are listed in §6 |
| Five approved CHAR updates present | IT-NG-05 `emitting, 25`; IT-NG-07 `[2706, 957, 110, 385, 462]`; IT-TF-07 key 4 `[-0.031, 0.035]`; IT-TF-08 941 `[-0.025, 0.085, -0.04, 0.305]`; IT-TF-11 `allKeysAcceptedToDb, 28` |
| Production files since the P6-01 correction | `git diff HEAD -- js index.html css` touches only `js/decoder.js`. Its SHA-256 `80efbfcd864b…` equals the hash recorded in the candidate manifest (`requirements.json` → `manifest.code.files`) and in the pre-review snapshot. |
| Baselines exist | `baselines/3d7b6dddf1ae` (28 files), `baselines/5caf30fe67dc` (28 files), `baseline-candidates/dadc23b3e45a` (28 files). All match the SHA-256 lists recorded before the P6 work. |
| Active baseline directory | `tests/integration/baselines/` holds only `3d7b6dddf1ae` and `5caf30fe67dc`. There is no `dadc23b3e45a`, so the candidate is inactive. |
| Migration | `baseline-migrations.json` and `reference-baseline.json` are hash-identical to the pre-review snapshot. P6-01 is `proposed`. |

---

## 2. The four adverse changes

### 2.1 Common facts

**Source and reproduction:**
- All four records come from migration **P6-01** (`tests/regression/baseline-migrations.json`, entries with `"effect": "adverse-interaction"`).
- All four are reproduced exactly by running the experiment functions afresh on both code versions (§7, script part 1). Fresh P5 equals the `5caf30fe67dc` baseline value; fresh P6 equals the candidate value. The only textual difference is the key order inside an object for A4: the baseline files store sorted keys, and the values are identical.
- The experiments are deterministic (seeded RNG `deriveSeed("P2", experimentId, …labels)`), so the differences are reproducible bit for bit.

**What the P6 diff can change:**
- It adds one `return null` path in `validateDTMFFrame` and changes no other computation.
- So a P5→P6 difference in a decoded sequence can only arise from a frame that P5 accepted and P6 rejects.
- For every such frame in A1–A4 (§3.3), P5 had selected a bin whose Hann/rectangular power ratio is between −40.1 and −50.2 dB. That is a bin holding leakage rather than a tone near the bin.

### 2.2 Summary table

| # | Experiment and evidence path | Metric and conditions | P5 | P6 | Absolute | Relative |
|---|---|---|---|---|---|---|
| A1 | `negative.single-frequency.json` → `metrics.measured.sweepWithLowNoise.cases.[40].decoded` | Decoded output of a single 1070 Hz sine, amplitude 0.25, 300 ms, 100 ms padding, white noise σ = 0.005 | `"*"` | `"**"` | +1 emitted digit | 1 → 2 digits (+100 %) |
| A2 | `timing.dead-spot-robustness.json` → `metrics.measured.perKey.*.pointsBelowFullAcceptance.[0].acceptedFraction` | Key `*`, both tones +1.3 %, 16 trials, random phases, onset offset 0–79 samples, 100 ms tone, 50 ms padding, amplitude 0.5 | 0.5625 (9/16) | 0.4375 (7/16) | −0.125 (−2 trials) | −22.2 % |
| A3 | `timing.dead-spot-robustness.json` → `metrics.measured.perKey.1.pointsBelowFullAcceptance.[1].acceptedFraction` | Key `1`, +1.4 %, same conditions | 0.75 (12/16) | 0.6875 (11/16) | −0.0625 (−1 trial) | −8.3 % |
| A4 | `timing.dead-spot-robustness.json` → `metrics.measured.perKey.7.pointsBelowFullAcceptance` | Key `7`, +1.3 / +1.4 / +1.5 %, same conditions | `[{0.013: 0.75}, {0.014: 0.875}]` | `[{0.013: 0.75}, {0.014: 0.8125}, {0.015: 0.9375}]` | +1.4 %: −0.0625 (14/16 → 13/16); +1.5 %: 1 → 0.9375 (16/16 → 15/16), a new entry | −7.1 %; −6.25 % |

Fields the migration leaves unchanged:
- `metrics.measured.worst` (key 8 at +1.1 %, 0.0625).
- `sweepWithLowNoise.emitting` (85).

The P6 values at the other weak points are equal to P5 (§7, script part 1):
- key 1 at +1.3 %: 0.25;
- key 7 at +1.3 %: 0.75;
- key `*` at +1.4 %: 0.625.

### 2.3 Per-change review

**A1: noisy 1070 Hz single tone, `"*"` → `"**"`**

- **Underlying behaviour:**
  - 1070 Hz sits between 941 Hz and 1209 Hz. The decoder evaluates these at the integer-bin centres 950 Hz (k = 38) and 1200 Hz (k = 48), which are 4.8 and 5.2 bins (25 Hz bins) from 1070 Hz.
  - Its leakage reaches both bins with enough relative dominance to pass the 2.0 dominance test. P5 accepted every full-tone frame (f10–f36) as `*`.
  - With σ = 0.005 noise, the Hann-windowed power in those bins is dominated by noise rather than by leakage. The Hann/rect ratio is therefore −19.6 to −39.6 dB in most frames, above the −40 dB threshold.
  - Only four frames fall below the threshold and are rejected in P6: f22 (941 Hz, −43.4 dB), f25 (941 Hz, −50.2 dB), f34 (941 Hz, −45.5 dB) and f36 (1209 Hz, −44.7 dB).
  - f36 is followed by f37, which both versions reject (240/320 tone overlap at the tone's end). That gives two consecutive invalid frames.
  - `nextDigitState` resets `previousKey` when `silenceCount >= 2`. The next two `*` frames (f38, f39) then emit `*` again.
- **Why the migration classifies it adverse:** the output moves further from the requirement (one more false digit for an input that should produce none).
- **Classification: an existing defect exposed by the correction.**
  - The input is a negative case and is decoded wrongly in both versions.
  - The false acceptance itself is D3 (no frequency tolerance; the tone is off-nominal between the groups), assisted by D2 (noise). The extra digit is the re-arm behaviour of `nextDigitState` (§3).
  - It is not a regression of frame validation: each frame P6 rejects is a leakage frame.
- **Requirements and tests affected:**
  - REQ-NG-single is "not met" before and after. Its measured `sweepEmitting` (clean sweep) goes 32 → 25, an improvement. The noisy sweep is not part of its measured value.
  - IT-NG-05 asserts `sweepWithLowNoise.emitting = 85`, which is unchanged. No test asserts `cases[40]`.
- **Separate correction needed:** yes. It is the same re-arm correction as for A2–A4 (§3.8). Removing the false acceptance belongs to D3/D2.
- **Should it block activation:** no (§4).
- **Observation outside the migration's scope:**
  - This case shows the tone-presence check is noise-limited.
  - At σ = 0.005 and amplitude 0.25 (signal-to-noise ratio about 31 dB), the Hann bin's noise floor keeps far leakage above −40 dB in 23 of the 27 full-tone frames (f10–f36).
  - The check therefore removes leakage acceptance reliably only in clean or high-SNR frames. This does not affect the IT-NG-04 result (clean nominal tones, 16/16 → 0/16 phases), but it limits what the correction can contribute to D2/D3.

**A2: key `*` at +1.3 %, 0.5625 → 0.4375 (trials 3 and 14)**

- **Underlying behaviour:**
  - At +1.3 % the high tone is 1224.72 Hz. The decoder measures the 1209 Hz group member at the integer bin k = 48, centred at 1200 Hz.
    - The tone is 24.72 Hz, or 0.99 bin, from that centre: on the first null of the rectangular-window response (D4).
    - The 1200 Hz bin therefore receives very little of the tone's power.
  - In some full-tone frames the 1336 Hz bin (k = 53, centred at 1325 Hz) wins the high group, and the frame decodes as `0`.
    - That bin holds leakage only. Its rectangular power in those frames is dominated by leakage from the low tone (953.23 Hz), combined with weaker leakage from the 1224.72 Hz tone, which lies 4.01 bins away near a rectangular null of that bin.
    - The Hann/rect ratio at 1336 Hz in those frames is −39.2 to −41.3 dB.
  - P5 accepted these `0` frames. The `0` key broke the run of invalid frames (`silenceCount` returned to 0), so `previousKey` stayed `*` and no second digit was emitted.
  - P6 rejects the frames below −40 dB (−40.8 dB in trial 3, −41.3 dB in trial 14). Each joins an adjacent invalid frame, `silenceCount` reaches 2 and `*` is emitted a second time.
  - The frame-level traces are in §3.3 (trials T5 and T6).
- **Why the migration classifies it adverse:** the accepted fraction for an in-band (±1.5 %) point decreases.
- **Classification: an existing defect exposed by the correction.**
  - The per-frame decision in P6 is correct: the frame's high bin holds only leakage, and P5 decoded it as the wrong key.
  - P5's correct final output depended on that wrong-key frame. The failure mechanism (re-arm after two invalid frames inside one tone) already produced 71 duplicate outputs in P5 in the same experiment (§3.4).
  - Net effect: a small, real worsening of an already-failing measurement at sequence level. It is not a regression of frame classification.
- **Requirements and tests affected:**
  - REQ-TF-accept1.5 is "not met" before and after. Its measured values (`deadSpots` from the deviation map; `worstRandomised` key 8 at +1.1 %, 0.0625) are unchanged.
  - IT-TF-04 (expected failure, XFAIL) stays XFAIL.
  - IT-TF-09 (CHAR) asserts `worst` and the empty lists of keys 0, 3, 5, 6, 9 and #, so it is unaffected.
- **Separate correction needed:** yes, the re-arm correction (§3.8). D4 is the source of the in-tone invalid frames.
- **Should it block activation:** no (§4).

**A3: key `1` at +1.4 %, 0.75 → 0.6875 (trial 4)**

- **Behaviour:**
  - Same mechanism as A2. The high tone is 1225.93 Hz and frame f5 decodes in P5 as `2` (697/1336 Hz, high Hann/rect −47.7 dB).
  - P6 rejects f5. f5 and f6 form a two-frame gap, and `1` is emitted again at f8.
- **Classification:** as A2.
- **Requirements and tests:** as A2.
- **Separate correction:** as A2.
- **Should it block activation:** no.

**A4: key `7` at +1.4 % (0.875 → 0.8125, trial 2) and +1.5 % (new entry 0.9375, trial 6)**

- **Behaviour at +1.4 %:**
  - The high tone is 1225.93 Hz. Frame f5 decodes in P5 as `8` (852/1336 Hz, −41.6 dB).
  - P6 rejects it, creating the gap f5+f6, and `7` is emitted again at f8.
- **Behaviour at +1.5 %:**
  - The high tone is 1227.13 Hz. Frame f12 decodes in P5 as `8` (−40.7 dB).
  - P6 rejects it, creating the gap f11+f12, and `7` is emitted again at f14.
- **New entry:** +1.5 % is the edge of the accept band. One trial out of 16 now fails at a point where all 16 succeeded in P5.
- **Classification:** as A2.
- **Requirements and tests:** as A2. IT-TF-09 does not assert key 7's list.
- **Separate correction:** as A2.
- **Should it block activation:** no.

**Not an adverse record, but part of the same interaction:**
- One further trial changed without altering any metric: key `1`, +1.3 %, trial 14, `"11"` → `"111"`.
- P5 already emitted a duplicate there through the same re-arm mechanism (frames f6, f7). P6 adds a second re-arm at f10/f11.
- The fraction for key 1 at +1.3 % is 0.25 in both versions.

---

## 3. The duplicate-digit interaction

### 3.1 Experiment implementation and recorded outputs

- **Implementation:** `tests/integration/lib/timing.js`, `deadSpotRobustness`, with parameters `{ fromPermille: -15, toPermille: 15, trials: 16, toneMs: 100, padMs: 50 }`.
- **Signal per trial:**
  - `S.dtmfTone(key, { ms: 100, deviation: d, phaseLow, phaseHigh })`, with both tones scaled by (1 + d);
  - padded by `decodeTone(app, key, opts, { padMs: 50, offset })`, giving 400 + offset samples before and 400 after;
  - decoded with `decodeAudioSamples`.
- **Random draws:**
  - RNG `C.rngFor('timing.dead-spot-robustness', key, d)`, re-seeded per (key, deviation);
  - per trial, in order: `phaseLow ~ U(0, 2π)`, `phaseHigh ~ U(0, 2π)`, `offset ~ U{0..79}`.
- **Size:** 12 keys × 31 deviations × 16 trials = 5,952 trials.
- **Success criterion:** decoded sequence `=== key`.
- **Recorded output:** `metrics.measured.perKey[key].pointsBelowFullAcceptance` and `worst`, in `baselines/5caf30fe67dc/timing.dead-spot-robustness.json` (P5) and `baseline-candidates/dadc23b3e45a/timing.dead-spot-robustness.json` (P6).
  - Individual trial outputs are not recorded in the baseline; they are reproduced in §7.

### 3.2 The six changed trials: complete parameters

Settings shared by all six trials:
- Amplitude: 0.5 total, twist 0 dB, so 0.25 per tone (`twistAmplitudes`); measured peak 0.498–0.500.
- Tone: 100 ms = 800 samples at 8000 Hz.
- One digit only; there is no pause or second digit. Padding is silence: 400 + offset samples before, 400 after.
- No noise.
- Frames: 320 samples, hop 80; frame *i* starts at 80·*i*.

| Trial | Key, trial no. | Deviation | Low tone (Hz) | High tone (Hz) | High tone: offset from 1200 Hz centre (k = 48) / distance to 1325 Hz centre (k = 53) | phaseLow / phaseHigh (rad) | Onset offset | P5 → P6 |
|---|---|---|---|---|---|---|---|---|
| T1 | `1`, 14 | +1.3 % | 697 → 706.06 | 1209 → 1224.72 | +0.989 / 4.011 bins | 4.0870 / 1.2659 | 16 | `"11"` → `"111"` |
| T2 | `1`, 4 | +1.4 % | 697 → 706.76 | 1209 → 1225.93 | +1.037 / 3.963 bins | 0.6980 / 0.3347 | 15 | `"1"` → `"11"` |
| T3 | `7`, 2 | +1.4 % | 852 → 863.93 | 1209 → 1225.93 | +1.037 / 3.963 bins | 3.2532 / 0.9966 | 20 | `"7"` → `"77"` |
| T4 | `7`, 6 | +1.5 % | 852 → 864.78 | 1209 → 1227.13 | +1.085 / 3.915 bins | 2.7552 / 0.4633 | 69 | `"7"` → `"77"` |
| T5 | `*`, 3 | +1.3 % | 941 → 953.23 | 1209 → 1224.72 | +0.989 / 4.011 bins | 3.6764 / 3.8385 | 32 | `"*"` → `"**"` |
| T6 | `*`, 14 | +1.3 % | 941 → 953.23 | 1209 → 1224.72 | +0.989 / 4.011 bins | 3.7276 / 5.8195 | 36 | `"*"` → `"**"` |

**Bin geometry:**
- `goertzel` uses the integer bin `k = round(320 f / 8000)` (25 Hz bins). The 1209 Hz group member is measured at k = 48 (1200 Hz), and 1336 Hz at k = 53 (1325 Hz).
- All six keys use the 1209 Hz column. In every trial the high tone sits 0.99–1.09 bins above the 1200 Hz centre: on or just past the first rectangular-window null of that bin (D4). This agrees with IT-TF-05, which pins one tone of each dead spot at 0.9–1.1 bins from its measured bin centre.
- The measured 1209 Hz power is therefore small, and in some frames the 1336 Hz bin, which holds only leakage, is larger and wins the high group.

### 3.3 Frame-level traces

**How to read the traces:**
- Each frame shows the decoded key (`.` = rejected) followed by the tracker state `[previousKey, candidate×count, silenceCount]`.
- **EMIT** marks an emitted digit.
- "Hann/rect" is 10·log10 of the Goertzel power of the Hann-windowed frame over the rectangular power at the selected bin. The P6 check rejects a frame when this is below −40 dB for the selected low or high bin.
- Both versions are traced with their own `createDigitState` / `nextDigitState`. These are identical in P5 and P6, since the P6 diff does not touch them.

**T5 (`*`, +1.3 %, trial 3), complete trace:**

| Frame | Start | Tone overlap | P5 | P6 | Selected pair (P5), high dominance, Hann/rect low / high |
|---|---|---|---|---|---|
| f2 | 160 | 48/320 | `*` [-, \*×1, 0] | `*` [-, \*×1, 0] | 941/1209, 3.15, −21.1 / −21.7 dB |
| f3 | 240 | 128 | `*` **EMIT \*** [\*, \*×2, 0] | `*` **EMIT \*** [\*, \*×2, 0] | 941/1209, 18.52, −8.4 / −7.5 dB |
| f4 | 320 | 208 | `*` [\*, \*×3, 0] | `*` [\*, \*×3, 0] | 941/1209, 8.56 |
| f5 | 400 | 288 | `.` [\*, -, 1] | `.` [\*, -, 1] | rejected in both (dominance) |
| f6 | 480 | 320 | `0` [\*, 0×1, 0] | `0` [\*, 0×1, 0] | 941/**1336**, 2.71, −5.9 / **−39.2 dB** (above −40, kept) |
| f7–f8 | 560–640 | 320 | `*`, `*` | `*`, `*` | 941/1209, high +24.0 / +20.4 dB |
| f9 | 720 | 320 | `.` [\*, -, 1] | `.` [\*, -, 1] | rejected in both |
| **f10** | 800 | 320 | `0` [\*, 0×1, **0**] | `.` [**-**, -, **2**] | 941/**1336**, 2.19, −5.9 / **−40.8 dB → P6 rejects** |
| f11 | 880 | 320 | `*` [\*, \*×1, 0] | `*` [-, \*×1, 0] | 941/1209 |
| f12 | 960 | 272 | `*` [\*, \*×2, 0], no emit (key = previousKey) | `*` **EMIT \*** [\*, \*×2, 0] | 941/1209, 2.01 |
| f13–f14 | 1040–1120 | 192, 112 | `*` | `*` | |

**The deciding frames of the other five trials:**

| Trial | Frames | P5 | P6 | Rejected frame (P5 pair, high dominance, Hann/rect high) | Re-emission |
|---|---|---|---|---|---|
| T1 | f10, f11 | `.`, `2` (sil 1 → 0) | `.`, `.` (sil 1 → 2, prev reset) | f11: 697/1336, 2.14, −40.1 dB | f13 EMIT `1` (3rd digit). P5's own duplicate came earlier from f6, f7, two invalid full-tone frames in both versions. |
| T2 | f5, f6 | `2`, `.` | `.`, `.` | f5: 697/1336, 2.58, −47.7 dB | f8 EMIT `1` |
| T3 | f5, f6 | `8`, `.` | `.`, `.` | f5: 852/1336, 2.78, −41.6 dB | f8 EMIT `7` |
| T4 | f11, f12 | `.`, `8` | `.`, `.` | f12: 852/1336, 2.09, −40.7 dB | f14 EMIT `7` |
| T6 | f10, f11 | `0`, `.` | `.`, `.` | f10: 941/1336, 2.14, −41.3 dB | f13 EMIT `*` |

In every trial the frame P6 rejects is fully or almost fully inside the tone (305–320 of 320 samples overlap).

**Frames that are leakage but still pass the check:**

The migration report says P6 "rejects exactly those frames". The traces show this is not quite right: some wrong-key leakage frames sit just above −40 dB and are still accepted by P6.

| Trial | Frame | P6 decoding | Hann/rect at 1336 Hz |
|---|---|---|---|
| T5 | f6 | `0` | −39.2 dB |
| T6 | f7 | `0` | −39.9 dB |
| T3 | f9 | `8` | −37.7 dB |

This does not change any recorded value, but it shows the threshold margin for this kind of leakage is small.

**What the 1336 Hz bin holds in these frames** (by superposition: each frame recomputed with the low tone only and the high tone only; the reconstruction error is about 2e-8):

| Frame type | Frames | Dominant source of the 1336 Hz rectangular power |
|---|---|---|
| Full-tone frames (320/320 samples of tone) | T1 f11, T3 f9, T5 f6, T5 f10, T6 f7, T6 f10 | Leakage from the **low** tone: 8.8e-2 to 4.5e-1, against 1.2e-2 to 1.5e-1 from the high tone |
| Onset frames (300–309/320 samples of tone) | T2 f5, T3 f5, T4 f12 | The **high** tone: 4.4 to 5.9, against 0.13 to 0.28 from the low tone |

- In full-tone frames the high tone contributes little *rectangular power* to the 1336 Hz bin. It lies 3.96–4.01 bins from the 1325 Hz centre, close to the whole-bin distance where that bin's rectangular response has a null.
- In onset frames the truncated tone no longer falls on that null.
- In every case the nearest tone is about 4 bins from 1325 Hz, so the bin holds leakage only, and the P6 decision for these frames is correct.

**Leakage ratio** (Hann/rect at the 1336 Hz bin, 320-sample frames). Three things need to be kept apart:

1. **Ordinary attenuation at about 4 bins.**
   - A lone tone about 4 bins from a bin centre gives a Hann/rect ratio of about −28 to −31 dB.
   - Measured over 64 phases: −28.0 to −28.7 dB at 3.75 bins and −30.2 to −31.1 dB at 4.25 bins.
   - The lone dead-spot high tones (3.915–4.011 bins) give −28.7 to −30.0 dB. This is the ordinary value for their distance; the nearby null is not the cause.
2. **Behaviour near a whole-bin distance.**
   - Both windows have nulls there: the rectangular window at every whole-bin distance, the periodic Hann window at whole-bin distances of 2 or more.
   - As the tone approaches 4.0 bins, both powers fall together. For a lone 0.25-amplitude tone, rectangular power falls from 5.3–6.3 at 3.75 bins to 1.1e-2–1.3e-2 at 4.011 bins, and Hann power from 8.4e-3 to 1.3e-5.
   - The ratio stays on its trend (−29.2 to −30.0 dB at 4.005 and 4.011 bins).
   - Only at an exact whole-bin distance, where both powers fall to rounding level (about 1e-26), does the ratio become erratic: −30.4 to +4.2 dB at 4.000 bins, and up to about +9 dB at other exact whole-bin distances in a 3.5–8-bin sweep. A bin in that state holds essentially no power.
   - The ratio therefore depends on the frequency offset and on phase, not on distance alone.
3. **The measured P6-01 frames.**
   - These contain both tones, and both leak into the 1336 Hz bin.
   - The measured values, −37.7 to −47.7 dB, come from that combined leakage and vary with phase and onset.

**Consequence for the source comment:**
- The comment's "−45 to −52 dB for a tone 4 or more bins away" does not hold at about 4 bins. Lone tones stay above −40 dB out to about 7.5 bins (−40.6 to −42.2 dB at 7.75 bins).
- That range matches the IT-NG-04 single-tone cases, whose nearest other-group bins are 10.4–14.4 bins away (−45.3 to −53.8 dB). This agrees with the corrected D1 entry in `tests/defect-inventory.md`.
- The −40 dB threshold separates the dead-spot leakage frames only partly.

### 3.4 Comparison with P5 and scope of the duplicate

**Dead-spot experiment, all 5,952 trials (§7, script part 2):**

| | Exact | Duplicate (`kk…`) | Wrong key | Missed |
|---|---|---|---|---|
| P5 | 5,879 | 71 | 2 | **0** |
| P6 | 5,874 | 76 | 2 | **0** |

- **Every** failure in this experiment is a duplicate or a wrong key; there are no misses, in either version.
- The deterministic deviation map (`timing.deviation-map`, phase 0, 200 ms) gives the same picture. Its five "dead spots" decode as `"111"` (1 @ +1.3 %), `"77"`, `"888"` (8 @ +1.0 % and +1.1 %) and `"****"`. In P6, 1 @ +1.3 % becomes `"1111"`; the experiment records only accepted/not accepted, so the migration has no record of this.
- So the dead-spot defect as measured is a *duplicate-digit* defect. `tests/defect-inventory.md` (D4) describes it as "rejections at about +1.0 to +1.3 %". This review recommends correcting that text separately; it was not edited here.

**Duplicates at the per-point level:**
- P5 duplicates occur at the same points: 8 @ +1.0/+1.1 % (13 and 15 of 16), 1 @ +1.3 % (11), 4 @ +1.3 % (9), `*` @ +1.3/+1.4 % (7, 6), and others.
- P6 adds 5 net duplicates (1 @ +1.4 %, 7 @ +1.4 %, 7 @ +1.5 %, `*` @ +1.3 % × 2) and one third digit (T1).

**Does it occur only in dead-spot trials? No.** Broader seeded search (§7, script part 3); "New dup" counts P6 duplicates whose output differs from P5:

| Set | Signals | P5 dup | P6 dup | New dup | Where |
|---|---|---|---|---|---|
| Nominal (0 %), 12 keys × 8 durations (40–300 ms) × 32 trials, amplitude 0.05–0.9, random phases and onsets | 3,072 | 0 | 0 | 0 | none; P5 and P6 identical, all 3,072 exact |
| Both tones, −3.5…+3.5 %, step 0.1 %, 100 ms, 16 trials | 13,632 | 788 | 841 | 4 exact → dup, 49 wrong → dup, 1 dup → dup | in band: 1 @ +1.3/+1.4 %; outside: 1 @ −3.1 %, 5 @ −2.8 % |
| Same, 200 ms | 13,632 | 1,401 | 1,476 | 8 exact → dup, 67 wrong → dup, 8 dup → dup | in band: 1, 4, 7, `*` @ +1.3…+1.4 %; outside: 5 @ −2.7 %, 9 @ +2.8 % |
| Low tone only, ±3.5 %, 100 / 200 ms | 2 × 13,632 | 630 / 942 | 660 / 982 | 0 exact → dup; 30 / 40 wrong → dup | mainly `"1*1"` → `"11"` at 1 @ −3.1/−3.2 % |
| High tone only, ±3.5 %, 100 / 200 ms | 2 × 13,632 | 386 / 675 | 424 / 716 | 8 / 0 exact → dup; 30 / 41 wrong → dup | 8 @ −2.7 %, 0 @ −2.7/−2.8 %, `*` @ +1.5 % |

Within the same sweeps P6 also converts wrong → exact (9, 10, 2, 2, 14 and 16 signals) and wrong → miss (18, 24, 0, 0, 22 and 40 signals; every printed example lies at 2.7 % or more, and the full list was not printed).

**By deviation band** (both tones; same seeds as the dead-spot pattern, 16 trials per point):

| Duration | Band | Signals | P5 dup | P6 dup | New |
|---|---|---|---|---|---|
| 100 ms | within ±1.5 % | 5,952 | 70 | 78 | 9 |
| 100 ms | 1.5–3.5 % | 7,296 | 665 | 709 | 44 |
| 100 ms | ±3.5 % | 384 | 36 | 36 | 0 |
| 200 ms | within ±1.5 % | 5,952 | 88 | 96 | 11 |
| 200 ms | 1.5–3.5 % | 7,296 | 1,203 | 1,273 | 70 |
| 200 ms | ±3.5 % | 384 | 95 | 95 | 0 |

**Conclusions:**
- The duplicate never occurs at nominal frequencies, in either version.
- It occurs at specific off-nominal deviations where the high (or low) tone approaches a rectangular-window null of its bin. Inside the accept band that is +1.0 to +1.5 % for the 1209 Hz column, and for key 4 (1209 Hz too) and key 8 (1336 Hz).
- It is much more common between 1.5 % and 3.5 %, where the cited rule (ITU-T Q.24) neither requires acceptance nor rejection.
- P6 raises the duplicate count by roughly 5–10 % relative in each set. In those sets, most "new" duplicates replace an output that was already wrong (`"1*1"` → `"11"`, `"212"` → `"22"`).

### 3.5 Why P6 changes the decoder's behaviour

- P6 changes no state-machine code. It rejects frames whose selected bin holds only leakage.
- At a dead spot, the leakage frame was decoded by P5 as a **valid but wrong key**. A valid key resets `silenceCount` to 0 and sets `candidateKey` to the wrong key.
- A wrong key seen in one frame cannot be emitted, because emission needs two equal consecutive frames. So that frame acted as a "bridge": it stopped two rejected frames from counting as silence.
- P6 turns that bridge into an invalid frame. Next to an adjacent invalid frame, `silenceCount` reaches 2, `previousKey` is cleared, and the following two valid frames of the same key are emitted as a new digit.
- P5 got the correct output only because a wrong per-frame decision masked a state-machine flaw.

### 3.6 Classification of the duplicate

**An unresolved interaction between the correction and the pre-existing re-arm behaviour (with D4 supplying the in-tone invalid frames).** It is not a new regression of the corrected function:
- Every P6 frame decision involved is correct: each rejected frame's selected bin is leakage at −40.1 to −50.2 dB, and P5 decoded it as a wrong key.
- The same re-arm path already produces 71 duplicates in P5 in this experiment and 788–1,401 in the ±3.5 % sweeps, with no P6 involvement.
- P6 removes accidental masking. It does not add a new failure path.

It is also not the IT-RT-03 defect as registered:
- IT-RT-03 / D7 is the *opposite* failure: two real digits separated by a 40 ms pause are collapsed into one, because the decoder re-arms too *late* (REQ-RT-pause40: `pairsAt40ms` 132/144, all 12 repeated pairs collapse; `repeatedAllOffsets40ms` 0.186458).
- The duplicate is the decoder re-arming too *early*: inside one tone, on a gap that is not a pause.
- Both stem from the same rule in `nextDigitState`, which decides "pause" purely from the count of invalid frames.

**Practical significance:**
- A duplicated digit in a dialled sequence produces a wrong number or command, and nothing in the output signals the error. Each occurrence is therefore severe.
- Frequency of the newly exposed cases:
  - 5 of 5,952 trials (0.084 %) inside the accept band, against 71 already present;
  - concentrated at a few deviations (+1.3 % to +1.5 %, 1209 Hz column);
  - zero at nominal frequency in 8,716 nominal and valid-sequence signals (3,072 here; 5,644 in the earlier P6 verification).
- A transmitter that is consistently about 1.3 % high on the 1209 Hz column would be affected repeatedly, not randomly. In P5 it would already have seen duplicates 7–11 times out of 16 at that deviation.

### 3.7 Is the two-frame re-arm sufficient for the documented timing requirements?

**No.** Evidence:

1. **REQ-RT-pause40 (not met, IT-RT-03).**
   - A 40 ms pause is shorter than or equal to one 40 ms frame. At most one frame lies wholly in the pause, and only for one onset alignment in 80. Straddling frames still decode the key.
   - Two invalid frames are therefore rarely produced, and repeated digits collapse.
   - Measured: 0/12 repeated pairs at 40 ms in IT-RT-03; 18.6 % across all offsets (`roundtrip.repeated-alignment`).
   - Scratch measurement in this review: 30/192 repeated pairs (random onset, amplitude 0.1–0.9) at 40 ms, 142/192 at 45 ms, 190/192 at 50 ms, and 192/192 at 60 and 100 ms.
2. **REQ-RT-clean (met).** Pauses of 50 ms or more work: `pairsAt50to100` 144/144 at every pause, triples 1728/1728.
3. **No requirement is stated for the false re-arm.** The rule cannot distinguish a pause from two invalid frames inside a tone, as §3.4 shows. No requirement in `requirements.json` states "one tone produces exactly one digit". This gap is filled only implicitly by IT-TF-04/REQ-TF-accept1.5 ("accepted" means decoded `=== key`).

The rule is thus too slow for genuine 40 ms pauses and too eager for in-tone dropouts. Both properties come from using the count of invalid frames as the only evidence of a pause.

### 3.8 Smallest separate correction (identified, NOT implemented)

**Proposal:** in the digit tracker, re-arm only when the run of two or more invalid frames also shows an **energy dip**.

- Rule: the minimum frame RMS over the invalid run is below a fraction *r* of the RMS of the last accepted frame.
- A real pause always lowers the energy of the frames that cover it. An in-tone dead-spot frame keeps full tone energy.
- Scope of the change:
  - `nextDigitState(state, key)` gains the frame RMS as an input (or the caller passes it), and the state gains the last valid RMS and the run minimum.
  - `validateDTMFFrame` and the IT-NG-04 tone-presence check are untouched.

**Scratch model:** the rule replayed over P6's own frame results. No project file was changed. The model of the current rule reproduces `decodeAudioSamples` exactly; the script asserts this for every signal.

| Set (seeded) | Current rule | dip, r = 0.5 | dip, r = 0.7 | dip, r = 0.85 |
|---|---|---|---|---|
| Dead-spot experiment, exact single digit (5,952) | 5,874 | 5,950 | **5,950** | 5,950 |
| Both tones ±3.5 %, 200 ms, 8 trials, exact (6,816) | 5,948 | 6,680 | **6,680** | 6,667 |
| Repeated pair, 40 ms pause (192) | 30 | **9** | 30 | 30 |
| Repeated pair, 45 / 50 / 60 / 100 ms pause (192 each) | 142 / 190 / 192 / 192 | same | same | same |
| Random 8-digit sequences, 50–100 ms tones and pauses (300) | 300 | 300 | 300 | 300 |
| Noisy repeated pair, 50 ms pause, σ = 0.02 (192) | 163 | 163 | 163 | 163 |

**Results:**
- With r = 0.7, all 76 dead-spot duplicates are removed; the 2 remaining failures are the wrong-key trials.
- All measured timing cases are left exactly as they are, so the rule does not weaken the existing behaviour.
- r = 0.5 is too strict, because it worsens the 40 ms case.

For comparison, the naive "re-arm only on frames below the RMS gate" rule also removes the duplicates. But it drops 50 ms repeated pairs from 143/144 to 5/144, which would break REQ-RT-clean. That makes it unacceptable.

**Limits of this proposal:**
- It does **not** fix IT-RT-03; the 40 ms case is unchanged. That defect needs its own design, for example shorter analysis frames or explicit dip detection within a frame.
- A sensible order is this correction first, as its own defect entry, then D7. Both touch `nextDigitState`, so they must not be combined into one change.
- The threshold r = 0.7 comes from a small model. Before implementation it needs the full baseline comparison: IT-TF-09's pinned `worst` and IT-RT-04/07/08 and IT-NZ-02/03 may change, and those are CHAR values.
- It needs evidence on amplitude fades and real recordings (§5).

**Alternative:** removing the dead spots themselves (D4, for example windowed or fractional-bin detection) would remove the in-tone invalid frames at their source. It is a larger change with wider baseline effects (IT-TF-05/07/08, IT-NG-07). It does not address the general weakness of the re-arm rule, which would remain for other in-tone dropouts such as noise bursts or fades.

---

## 4. Activation assessment

| Item | Verdict | Basis |
|---|---|---|
| A1 (noisy 1070 Hz, `"*"` → `"**"`) | **Acceptable for activation** | A negative input that is wrong in both versions. The per-frame P6 rejections are correct (leakage, −43 to −50 dB). Emitting count and requirement statuses unchanged. Root causes D3/D2 and the re-arm rule are already tracked or identified here. |
| A2 (`*` +1.3 %, 0.5625 → 0.4375) | **Acceptable for activation** | The requirement is already not met. Its measured values (`deadSpots`, `worstRandomised`) are unchanged. The mechanism is fully traced (§3.3), and the P6 frame decisions are correct. |
| A3 (`1` +1.4 %, 0.75 → 0.6875) | **Acceptable for activation** | Same as A2. |
| A4 (`7` +1.4 % 0.875 → 0.8125; +1.5 % new 0.9375) | **Acceptable for activation** | Same as A2. The new +1.5 % entry is at the edge of the band (1 trial in 16). |
| Duplicate-digit interaction | **Acceptable for activation, provided it is registered as a separate open defect before or with activation** | Nominal decoding is unchanged (0 differences in 8,716 nominal or valid-sequence signals). The net increase is small and confined to off-nominal deviations, and it is caused by a pre-existing state-machine flaw that already produces most duplicates. Blocking activation would not fix it: the fix belongs to the tracker, and keeping the candidate inactive only keeps the suite red. |

**Overall recommendation:**
- The evidence supports **activating the P6-01 candidate baseline once the reviewer approves the migration**.
- The correction removes a requirement-level defect: nominal 852, 941 and 1209 Hz single tones decode in 0/16 phases instead of 16/16.
- It also reduces off-grid acceptance (dual-tone grid 1048 → 957; beyond the reject limit 545 → 462) and widens the twist window to +28 dB, with no change at nominal frequencies.
- The four adverse records are reproducible, fully explained at frame level, and caused by an existing defect that the correction unmasks rather than introduces.

**Recommended conditions** (for the reviewer; none were carried out here):
1. Record the false re-arm inside a tone as a separate defect, for example "re-arm on in-tone invalid frames produces duplicate digits".
   - Evidence: §3.4.
   - Proposed correction: §3.8.
   - Link it to D4 and D7.
2. Correct the D4 description in `tests/defect-inventory.md`. Its measured failures are duplicates, not rejections.
3. Keep the migration's adverse entries and this review with the approval record.

The candidate was **not** activated and the migration was **not** approved in this review.

---

## 5. Missing evidence and open points

- **Real-world inputs.** Recorded or microphone signals, amplitude fades, generator frequency drift and combined twist plus deviation were not tested for the duplicate. All evidence is synthetic.
- **Tone-presence margin.** Dead-spot leakage frames lie between −37.7 and −47.7 dB, so the −40 dB threshold separates them only partly (§3.3). The margin under different deviations or noise levels has not been mapped. This affects how far the correction suppresses leakage; it does not affect the activation decision.
- **Noise dependence of the check** (A1). At about 31 dB SNR the Hann-bin noise floor keeps most far-leakage frames above −40 dB. Not quantified beyond case 40.
- **Re-arm correction.** The §3.8 numbers come from a scratch model on selected sets. The full 26-experiment baseline effect has not been measured.

---

## 6. Integrity at the end of the review

| Check | Result |
|---|---|
| Production code | unchanged in this review; `js/decoder.js` still `80efbfcd…`, and the other app files equal HEAD |
| Tests | unchanged in this review (hash snapshot of `tests/` before and after; only this report is new) |
| Baselines and migration records | `3d7b6dddf1ae` and `5caf30fe67dc` byte-identical (28/28 files each); candidate `dadc23b3e45a` unchanged (28/28); `baseline-migrations.json` and `reference-baseline.json` unchanged; P6-01 still `proposed` |
| Candidate | inactive: `tests/integration/baselines/` contains only the two historical directories |
| Regression run | not rerun for this review; the last full run (233 passed, 20 XFAIL, 3 unexpected: IT-BL-01..03) still applies, since no code or test changed |
| Commits or pushes | none; HEAD `d5fce4b`, ahead of `origin/main` by 1 |

`git status --short` after the review:

```
 M js/decoder.js
 M tests/README.md
 M tests/integration/negative-inputs.test.js
 M tests/integration/timing-frequency.test.js
 M tests/regression/baseline-equivalence.js
 M tests/regression/inventory.json
 M tests/unit/frame-validator.test.js
?? tests/defect-inventory.md
?? tests/integration/baseline-candidates/
?? tests/regression/baseline-migrations.json
?? tests/regression/migration-reports/
```

This review adds only `tests/regression/migration-reports/P6-01-ADVERSE-REVIEW.md`, which falls under the already untracked `migration-reports/`.

---

## 7. Reproduction

All runs use the project harness (`tests/harness/load-app.js`, `tests/integration/lib/*`):
- **P5 code:** `git archive HEAD index.html js css` extracted to a scratch directory and loaded with `loadApp({ root })`.
- **P6 code:** the working tree.

Seeds:
- The experiment seeds are those of the experiments themselves.
- The broader searches use `C.rngFor('p6-01-dup-search')` and `C.rngFor('p6-01-review-rearm-model')`.

**Part 1: adverse values, fresh against recorded.**

```js
const T = require('./tests/integration/lib/timing'), N = require('./tests/integration/lib/negative');
const ds5 = T.deadSpotRobustness(p5), ds6 = T.deadSpotRobustness(p6);   // compare perKey[...] with both baselines
const sf5 = N.singleFrequency(p5), sf6 = N.singleFrequency(p6);         // sweepWithLowNoise.cases[40]
```

**Part 2: the six trials, with frame and state traces.**

```js
for (const key of C.KEYS) for (const d of C.grid(-15, 15, 1, 0.001)) {
  const rng = C.rngFor('timing.dead-spot-robustness', key, d);
  for (let t = 0; t < 16; t++) {
    const phaseLow = rng.uniform(0, 2 * Math.PI), phaseHigh = rng.uniform(0, 2 * Math.PI), offset = rng.int(C.HOP);
    const sig = S.pad(S.dtmfTone(key, { ms: 100, deviation: d, phaseLow, phaseHigh }), { before: 400 + offset, after: 400 });
    const a = p5.api.decodeAudioSamples(sig), b = p6.api.decodeAudioSamples(sig);
    if (a.sequence !== b.sequence) { /* step frames through app.get('nextDigitState'); for each frame P6 rejects,
      compare goertzel(Hann-windowed frame, f) with the frame's rectangular powers[f] */ }
  }
}
```

**Case 40:**
- Replay the sweep 300…3800 Hz in 10 Hz steps, with the rng `C.rngFor('negative.single-frequency', 'sweep-noise')` advanced through each frequency in order. Each signal is `C.padMs(S.sine({ freq, amp: 0.25, ms: 300 }), 100, 100)` plus `S.addWhiteNoise(…, 0.005, rng)`.
- Stop at 1070 Hz, the 41st emitting frequency of P5's noisy sweep.

**Part 3: broader search.**
- Nominal: 12 keys × durations {40, 50, 60, 80, 100, 150, 200, 300} ms × 32 trials, amplitude U(0.05, 0.9).
- Deviations: −3.5…+3.5 % in 0.1 % steps for both tones, low only and high only; 100 and 200 ms; 16 trials.
- Each signal is classified as exact, duplicate (`/^(k)\1+$/`), missed or wrong.

**Re-arm model:**
- The decoder's frame results are replayed through a copy of the tracker in which re-arm additionally requires `min(gap RMS) < r × RMS of the last accepted frame`.
- The copy with no extra condition is asserted to equal `decodeAudioSamples` for every signal.
