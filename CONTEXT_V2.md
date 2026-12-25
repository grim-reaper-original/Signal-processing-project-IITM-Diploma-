# CONTEXT V2: tone-energy check against noise (defect D2)

Compiled 2026-12-25. This adds to `CONTEXT.md`; where the two disagree, this file is right **for branch `energy-check`**. The tag `pre-energy-check` (commit `0f190cd`) holds the version without the check.

**Update, 2026-12-25 evening:** the check was adopted (P6-03). Its baseline is approved, the 9 pinned tests are updated, and FV-11 is a registered known defect. §6 and §7 describe the state before that decision.

**Sources**
- **Before** = `tests/integration/baselines/d5eb1bce8982/`. **After** = `tests/integration/baselines/27dd5abae8d4/`. Both use the same seeds and trial counts.
- **RUN 2026-12-25** = measured today, recorded only in this file.
- Methods as in `CONTEXT.md` §7.2. **A** = tone only. **B** = 100 ms of noisy silence on each side of the tone.

## 1. Result in brief

1. **Noise alone almost never produces digits now:** 3 false digits in 30 minutes of noise, down from 1927 (0.1 per minute, down from 64). It is not zero, so the project's "no digits from noise" requirement is still **not met**.
2. **Accuracy with noisy silence (B) rose from 84-88 % to 100 %** from 0 to 20 dB, and from 86.94 % to 99.44 % at -5 dB.
3. **Accuracy with tone only (A) is almost unchanged at -5 dB** (358 to 357 of 360) and is 100 % from 0 dB up.
4. **Requirements met: 5 of 14, up from 4.**
5. **Two things got worse:**
   - Key `#` is no longer detected when both tones are 1.4-1.5 % low. This breaks a specification test that used to pass (FV-11).
   - At -10 dB, more digits are missed.

## 2. Threshold: 0.085

R is the fraction of the frame's energy held by the two chosen tones:

    R = 2 (P_low + P_high) / (N * sum(x[n]^2))

**Estimates checked (RUN 2026-12-25)**

| Signal | R |
|---|---|
| On-bin pair, 775 + 1325 Hz | 1.000 |
| Clean key 5 | 0.688 (estimate 0.69) |
| All 12 clean nominal keys, first frame | 0.555 (key 0) to 0.979 (key 9) |
| White noise, 200,000 frames | mean 0.026 (estimate 0.03); 99.9 % of frames below 0.073 |

**How it was chosen.** Calibration used seed namespace `CAL-D2`; the evaluation uses `P2` and app seeds 1-3. The value was committed before the evaluation run and not changed afterwards. A first sweep covered 0.06 to 0.20. A finer sweep, with identical signals at every threshold, gave:

| Threshold | False digits in 240 min of noise | A at -5 dB, correct of 4800 | A at -10 dB, correct of 1200 | Clean points lost within ±1.5 % (of 367) |
|---|---|---|---|---|
| none | 16488 | 4776 (99.50 %) | 974 | 0 |
| 0.080 | 21 | 4770 (99.38 %) | 735 | 2 |
| **0.085** | **8** | **4769 (99.35 %)** | **675** | **2** |
| 0.090 | 5 | 4767 (99.31 %) | 606 | 3 |
| 0.095 | 2 | 4760 (99.17 %) | 530 | 3 |
| 0.100 | 1 | 4759 (99.15 %) | 447 | 3 |

- 0.085 removes 99.95 % of false digits. It is the highest value tried that loses only 2 clean points.
- Raising it to 0.10 would remove most of the remaining false digits, but costs a third clean point and more low-SNR accuracy.
- In the first sweep, 0.20 cut A at -5 dB to 62 % (1487 of 2400).
- **No value from 0.06 to 0.20 keeps every clean result.** See §5, item 1.

## 3. Code change

| Location | Change |
|---|---|
| `js/decoder.js:92-99` | New constant `TONE_ENERGY.minFraction = 0.085` |
| `js/decoder.js:101-113` | New function `tonePairEnergyFraction`, which computes R |
| `js/decoder.js:153-157` | In `validateDTMFFrame`, after the dominance test and before the Hann test: reject the frame if R < 0.085 |

```js
if (tonePairEnergyFraction(samples, low.first.power, high.first.power)
    < TONE_ENERGY.minFraction) {
    return null;
}
```

Nothing else in the application changed. Decoding speed is unchanged: 7.1 s of audio takes 52.4 ms before and 51.6 ms after (median of 25, RUN 2026-12-25).

## 4. Before and after

### 4.1 SNR sweep, 360 trials per point (`noise.snr-sweep.json`)

| SNR (dB) | A before | A after | B before | B after | B after, 95 % interval | B extra digits | B missed digits |
|---|---|---|---|---|---|---|---|
| -10 | 287 (79.72 %) | **210 (58.33 %)** | 221 (61.39 %) | **198 (55.00 %)** | 49.8-60.1 % | 122 → 14 | 29 → **149** |
| -5 | 358 (99.44 %) | 357 (99.17 %) | 313 (86.94 %) | 358 (99.44 %) | 98.0-99.8 % | 52 → 2 | 0 → 0 |
| 0 | 360 (100 %) | 360 (100 %) | 311 (86.39 %) | 360 (100 %) | 98.9-100 % | 49 → 0 | 0 → 0 |
| 5 | 360 (100 %) | 360 (100 %) | 318 (88.33 %) | 360 (100 %) | 98.9-100 % | 44 → 0 | 0 → 0 |
| 10 | 360 (100 %) | 360 (100 %) | 311 (86.39 %) | 360 (100 %) | 98.9-100 % | 51 → 0 | 0 → 0 |
| 15 | 360 (100 %) | 360 (100 %) | 304 (84.44 %) | 360 (100 %) | 98.9-100 % | 57 → 0 | 0 → 0 |
| 20 | 360 (100 %) | 360 (100 %) | 308 (85.56 %) | 360 (100 %) | 98.9-100 % | 53 → 0 | 0 → 0 |
| 25 | 360 (100 %) | 360 (100 %) | 360 (100 %) | 360 (100 %) | 98.9-100 % | 0 → 0 | 0 → 0 |
| 30 | 360 (100 %) | 360 (100 %) | 360 (100 %) | 360 (100 %) | 98.9-100 % | 0 → 0 | 0 → 0 |

For A at -10 dB: extra digits 25 → 5, missed 46 → 145, wrong 2 → 0.

### 4.2 App noise experiment, 1000 trials per SNR (RUN 2026-12-25)

Correct / incorrect / missed. From 0 to 30 dB every run scored 1000/0/0.

| Seed | -5 dB before | -5 dB after | Total before | Total after |
|---|---|---|---|---|
| 1 | 992/8/0 | 991/9/0 | 7992 (99.900 %) | 7991 (99.888 %) |
| 2 | 996/4/0 | 996/4/0 | 7996 (99.950 %) | 7996 (99.950 %) |
| 3 | 994/6/0 | 993/7/0 | 7994 (99.925 %) | 7993 (99.912 %) |

The 50-trial run is still 400/400 (`noise.app-experiment.json`).

### 4.3 Noise only, 180 s per level (`negative.noise-only.json`)

| Noise RMS | False digits before | After | Per minute before | After |
|---|---|---|---|---|
| 0.0055, 0.0098, 0.01 | 0 | 0 | 0 | 0 |
| 0.0149 | 81 | 0 | 27.0 | 0 |
| 0.015 | 92 | **1** | 30.7 | 0.33 |
| 0.0175 | 218 | 0 | 72.7 | 0 |
| 0.02 | 229 | 0 | 76.3 | 0 |
| 0.0311 | 227 | **1** | 75.7 | 0.33 |
| 0.0553 | 203 | 0 | 67.7 | 0 |
| 0.0984 | 210 | 0 | 70.0 | 0 |
| 0.175 | 205 | 0 | 68.3 | 0 |
| 0.3112 | 215 | **1** | 71.7 | 0.33 |
| 0.5534 | 247 | 0 | 82.3 | 0 |
| **Total at 0.0149 and above (30 min)** | **1927** | **3** | **64.2** | **0.1** |

### 4.4 Clean signals and operating limits

| Test | Before | After |
|---|---|---|
| All keys | 12/12 | same |
| Key pairs, pauses 50-100 ms | 144/144 at each of 4 pauses | same |
| Triples | 1728/1728 | same |
| Random 100-digit sequences | 500/500, two generators | same |
| Durations × amplitudes × keys | 420/420 | same |
| Start offsets | 960/960 | same |
| WAV, 8-48 kHz, mono and stereo | all exact | same |
| Sample recordings (`CONTEXT.md` §7.8) | 5; 1234567890 (twice); 1234569870 | same (RUN 2026-12-25) |
| Shortest accepted tone | 5-8 ms | same |
| Shortest pause between repeated digits | 43-46 ms | same |
| Repeated digits, 40 ms pause | 132/144 pairs | same |
| Minimum clean amplitude | 0.030-0.0305 | same |
| Twist with all keys accepted | -24 to +28 dB | same |
| Interfering tone, -20 to +6 dB | no errors | same |
| Single tones at the 8 DTMF frequencies | 0 decode | same |
| Single-tone sweep 300-3800 Hz, frequencies giving a digit | 25 of 351 | **7** |
| Same sweep with light noise | 85 of 351 | **22** |
| Out-of-range pairs accepted (beyond ±3.5 %) | 462 | **212** |
| In-range pairs accepted (within ±1.5 %) | 110 | **109** (worse) |
| Frequency-error map, points accepted within ±1.5 % | 367 of 372 | **365** (worse) |
| Same map, accepted beyond ±3.5 % | 130 | **18** |
| Images above 4 kHz decoded | 108/108 and 132/132 | same |

### 4.5 The 14 requirements (`requirements.json`): 5 met, 9 not met (was 4 and 10)

| Requirement | Before | After |
|---|---|---|
| ≥ 99 % at SNR ≥ 20 dB (A and B) | Not met (B 85.6 %) | **Met** (both 100 % at 20, 25 and 30 dB) |
| Noise alone gives no digits | Not met, 27-82 per minute | Not met, 0-0.33 per minute |
| Accept within ±1.5 % frequency error | Not met, 5 failing points; worst 6.25 % | Not met, **7 failing points; worst 0 %** (`#`, -1.4 and -1.5 %) |
| Reject beyond ±3.5 % | Not met, 462 pairs | Not met, 212 pairs |
| A single tone never decodes | Not met, 25 frequencies | Not met, 7 frequencies |
| The other nine | 4 met, 5 not met | same status |

## 5. What got worse

1. **Key `#` with both tones 1.4-1.5 % low.** Accepted in 16 of 16 randomised trials at each point before; 0 of 16 after.
   - **Cause:** both tones fall almost one full bin from the bin centres the decoder uses, where Goertzel response is nearly zero. R drops to 0.028 at -1.5 % and 0.053 at -1.4 %. Average noise is 0.026, so this check cannot tell them apart.
   - The underlying weakness is defect D4 (whole-number bins), which was there before. The decoder used to accept these frames on the dominance test alone.
   - A threshold low enough to keep them (below 0.028) would remove very little noise: at 0.03, 53 % of false digits remain (RUN 2026-12-25).
2. **Very low SNR (-10 dB).** A falls from 79.72 % to 58.33 % and B from 61.39 % to 55.00 %. Errors are now mostly missed digits instead of extra or wrong ones.
3. **Tone only at -5 dB.** 1 trial fewer in 360, and 2 fewer in 3000 app trials. The larger calibration set shows a small real cost: 99.50 % to 99.35 %.
4. **Very weak tones in noise** (amplitude 0.02, -6 dB): 91.7 % to 86.8 %. No change from amplitude 0.03 up.
5. **Tones 1.5-3.5 % off frequency** are accepted less often: 362 to 204 map points. The project sets no requirement in this range.

## 6. Tests

| Suite | Before: pass / known / unexpected | After: pass / known / unexpected |
|---|---|---|
| P0 harness (71) | 71 / 0 / 0 | 71 / 0 / 0 |
| P1 unit (86) | 80 / 6 / 0 | 80 / 5 / **1** |
| P2 integration (50) | 40 / 10 / 0 | 29 / 9 / **12** |
| P4 browser (49) | 47 / 2 / 0 (2026-12-05) | 47 / 2 / 0 (RUN 2026-12-25) |
| **Total (256)** | **238 / 18 / 0** | **227 / 16 / 13** |

"Before" for P0-P2 was run today at `pre-energy-check`. **The suite on `energy-check` currently FAILS.** The 13 unexpected failures are:

- **1 real regression: FV-11** (item 1 in §5). The test was not changed or marked as known.
- **9 tests that pin the old measured values:** IT-NG-03, IT-NG-05, IT-NG-07, IT-NZ-02, IT-NZ-03, IT-NZ-06, IT-TF-05, IT-TF-07, IT-TF-09. They fail because results changed, mostly for the better. IT-TF-05 and IT-TF-09 record the `#` loss, and IT-NZ-02 the low-SNR loss. Not edited; new values need approval.
- **3 baseline tests:** IT-BL-01 to 03, because the new results are not approved. They pass on a temporary copy with the results put in place. The baseline integrity and equivalence checks will also fail until approval.

FV-10 and IT-NZ-04, previously known failures, now pass. Their "known failure" markers were removed; their assertions were not touched. No test was weakened, skipped or deleted. A second generation of the new results gave 0 differences in 26 files.

## 7. Lines of CONTEXT.md now out of date

**Out of date on both branches (P6-02 is now activated and committed)**

| Lines | Correction |
|---|---|
| 11, 70 | `CAND/` has moved to `tests/integration/baselines/d5eb1bce8982/` and is approved |
| 31, 33, 50, 80, 440, 452, 471 | P6-02 is committed (`0f190cd`). `main` is now 3 commits ahead of GitHub; nothing has been pushed |
| 69 | HEAD of `main` now matches `d5eb1bce8982`, not `dadc23b3e45a` |
| 350-354 | On `main`: P2 is 40 / 10 / 0 and P0-P2 pass |

**Out of date only if `energy-check` is adopted**

| Lines | Correction |
|---|---|
| 18, 443 | The noisy-silence result is now 100 % from 0 to 20 dB and 99.44 % at -5 dB. Still state the test conditions |
| 19 | 5 met, 9 not met |
| 94-95, 119-125 | Add the energy test after the dominance test |
| 119, 127, 158, 162, 207, 226-227 | `js/decoder.js` line numbers moved: `validateDTMFFrame` 118, `nextDigitState` 227, accept 246, re-arm 258, `decodeAudioSamples` 291, `resampleAudio` 330, `mixToMono` 355, `decodeAudioFile` 388 |
| 139, 146-170 | Add the energy check (0.085) to the design choices and parameters |
| 242, 244, 246 | Seeds 1 and 3 each lose one trial, so midterm and current code no longer give identical counts |
| 255-268 | Replace with §4.1. Lines 267-268 explain the old errors |
| 269 | The "why A works at -5 dB" reasoning still holds, but the energy test now limits performance below about -5 dB |
| 295-298, 302 | Replace with §4.5 |
| 317-322 | Still correct for P6-01 alone; the current totals are 7 frequencies and 212 pairs |
| 333 | Speed comes from the old code; the change makes no measurable difference |
| 344-354 | Replace with §6 |
| 373 | The accuracy chart should now show before and after |
| 430 | D2 is greatly reduced, not eliminated |
| 432 | D4 now also causes the `#` loss |
| 446 | 16 known defects plus the failures in §6 |
| 476 | The advice not to fix more defects was overridden for D2 only |

**Safe wording for the report:** "With noisy silence around the tone, exact accuracy improved from 84-88 % to 100 % between 0 and 20 dB SNR (360 trials per point). Noise alone produced 3 false digits in 30 minutes, compared with 1927 before. The cost is lower accuracy at -10 dB and the loss of key # at frequency errors of -1.4 to -1.5 %."
