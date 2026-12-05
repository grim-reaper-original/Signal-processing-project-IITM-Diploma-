# P6-01 documentation gate

- **Pass type:** documentation only.
- **Why:** completes the two conditions set in [P6-01-ADVERSE-REVIEW.md](P6-01-ADVERSE-REVIEW.md) §4:
  1. register the duplicate-digit / re-arm interaction as a separate open defect;
  2. correct the D4 description.
- **Migration status:** P6-01 is still **proposed** and the candidate baseline `dadc23b3e45a` is still **inactive**. Nothing was approved, activated or regenerated.

## 1. Preflight

| Item | Finding |
|---|---|
| HEAD | `d5fce4be6c8f26f32c9e5f874ccb977c2454286f` (P5); `main` ahead of `origin/main` by 1 |
| Defect register | `tests/defect-inventory.md`. It is the only defect inventory, and no script or test reads it, so it is not an executable test input. `tests/regression/inventory.json` is the *test* inventory (test name → PASS / EXPECTED_FAILURE) and was not touched. |
| Schema | Summary table `\| # \| Defect (root cause) \| Tests \| Status \|`. Plus one `### Dn: title (tests)` section per defect, with bullets Expected / Actual / Functions / Root cause / Side effects of a fix / Dependencies. D5 and D6 share one section. |
| Numbering | D1–D11, sequential. `D12` occurs nowhere in the repository (searched all `.js`, `.json` and `.md` outside the baselines), so the next ID is unambiguous. |
| D4 entry | `tests/defect-inventory.md`, section `### D4: integer-bin Goertzel and dead spots (G-06, IT-TF-04)`, bullet "Actual". The inaccurate line was "Rejections at about +1.0 to +1.3% for keys 1, 7, 8 and \*." |
| IT-RT-03 entry | D7, `### D7: repeated digits collapse at 40 ms (IT-RT-03)`. Related requirements in `requirements.json`: REQ-RT-pause40 (not met, 132/144) and REQ-RT-clean (met, pauses ≥ 50 ms). |

## 2. New defect: D12

- **ID:** D12 (next in sequence; no conflict).
- **Table row:**
  - `| D12 | Re-arm on invalid frames inside one continuous tone emits the digit again (duplicate digits) | none registered | open (no registered test) |`
  - Location: `tests/defect-inventory.md`, after the D11 row.
- **Detail record:** `### D12: duplicate digits from invalid frames inside one tone (no registered test)`, at the end of `tests/defect-inventory.md`.
- **Contents:**
  - **Behaviour:** two consecutive invalid frames inside a continuous tone re-arm the tracker, and the same digit is emitted again.
  - **Interaction with P6-01:**
    - In P5, leakage frames decoded as wrong keys masked the re-arm.
    - P6-01 correctly rejects those frames (Hann/rect −40.1 to −47.7 dB), which completes a two-frame gap.
    - P5 already exhibits D12 without P6-01: 71 duplicates in the dead-spot experiment.
  - **Measurements:**
    - Dead spots: P5 71 duplicates, P6-01 76; the 6 changed trials are listed.
    - Deviation map: all 5 D4 points decode as duplicates.
    - ±3.5 % sweeps: 788 → 841 duplicates at 100 ms and 1,401 → 1,476 at 200 ms.
    - Nominal: 0 duplicates in 3,072 signals.
    - Noisy 1070 Hz tone (case 40): "\*" → "\*\*".
  - **Conditions:** one tone about one bin from its integer Goertzel bin centre, on the first rectangular null:
    - 1209 Hz column: bin centre 1200 Hz; at +1.3 / +1.4 / +1.5 % the tone is 0.99 / 1.04 / 1.09 bins away.
    - 1336 Hz: bin centre 1325 Hz; at +1.0 / +1.1 % the tone is 0.97 / 1.03 bins away.
    - Duplicates are more frequent between 1.5 % and 3.5 %.
  - **Relationship to D7 / IT-RT-03:** same re-arm rule, opposite failure (D7 re-arms too late, D12 too early). Explicitly stated as *not* the same defect; a fix for one is not a fix for the other.
  - **Proposed correction:** the energy-drop re-arm, labelled **"unvalidated hypothesis, not implemented"**, with what it was and was not measured against.
  - **Status:** open (no registered test). Not marked fixed or resolved.
- **Why there is no test ID:**
  - The defect was found by measurement in the P6-01 review, not by a registered SPEC test.
  - Registering a test or XFAIL would be a test change, which this pass does not allow.
  - The intro paragraph and status legend now say how D12 was added and what "open (no registered test)" means.

## 3. D4 correction

- **Location:** `tests/defect-inventory.md`, D4 detail section, "Actual" bullet. Only that bullet was replaced.
- **Old text:**

  > Rejections at about +1.0 to +1.3% for keys 1, 7, 8 and \*.

- **New text:**

  > - Inside ±1.5 %, keys 1, 7, 8 and \* are not decoded as exactly one digit at about +1.0 to +1.3 %.
  >   - `timing.deviation-map` (IT-TF-04; phase 0, offset 0) lists 5 points: 1@+1.3 %, 7@+1.3 %, 8@+1.0 %, 8@+1.1 % and \*@+1.3 %.
  >   - These are not rejections: the tones decode as duplicate digits ("111", "77", "888", "888" and "\*\*\*\*" in P5).
  >   - The experiment's field `rejectedWithinAcceptBand` and IT-TF-04's `actual` text say "rejected", but they mean "not decoded as exactly the key".
  > - `timing.dead-spot-robustness` (IT-TF-09; 5,952 randomised trials) gives the same picture:
  >   - P5: 5,879 exact, 71 duplicate, 2 wrong key, 0 missed.
  >   - P6-01: 5,874 exact, 76 duplicate, 2 wrong key, 0 missed.
  > - The duplicates come from re-arming inside the tone; see D12.

- **Preserved:**
  - the experiment references (G-06, IT-TF-04, `timing.deviation-map`);
  - the measured points (the same 5 dead spots, +1.0 to +1.3 %, keys 1, 7, 8 and \*);
  - the other "Actual" bullet (5 of 8 frequencies lose more than 0.5 dB, up to 2.96 dB);
  - the "Expected" criteria (within 0.5 dB; every key accepted inside ±1.5 %);
  - Functions, Root cause and Dependencies, including the existing line "interacts with D7, as seen in the P6-01 dead-spot trials";
  - the table row and status (open).
- **Added:** the P6-01 counts for the dead-spot experiment, which preserve the relationship to the migration.
- **Not changed, flagged for later:**
  - The test metadata that still says "rejected": IT-TF-04 `expect` / `actual`, and the experiment field `rejectedWithinAcceptBand`. Changing them would be a test or experiment change.
  - Cross-references in D1 ("adverse interaction with D4 and D7"), D4 Dependencies and D7 Dependencies ("interacts with D1 and D4"). They still point at D7 rather than D12. Repointing them would go beyond the requested D4 correction; this is a candidate for a later wording pass.

## 4. Validation

| Check | Result |
|---|---|
| Schema | 12 table rows, all with 4 columns. IDs D1–D12 are sequential. Every ID has a detail section (D5 and D6 shared, as before). Both report links resolve. |
| Existing defects reclassified | none: 0 of the 11 pre-existing table rows changed, including their status values |
| D4 change scope | the section diff is limited to the "Actual" line (1 line replaced by the bullets above) |
| Inventory diff overall | 3 original lines replaced: the intro sentence (extended), the status legend (extended) and the D4 "Actual" line. Everything else is additions (the D12 row and the D12 section). |
| XFAIL status | `tests/regression/inventory.json` is unchanged (hash); it still has 20 `EXPECTED_FAILURE` entries |
| Tests and acceptance criteria | unchanged. A hash snapshot of `js`, `css`, `index.html` and `tests/` (170 files) was taken before the edits; only `tests/defect-inventory.md` differs. |
| Production code | unchanged; `js/decoder.js` still `80efbfcd…` |
| Baselines and migration | `3d7b6dddf1ae`, `5caf30fe67dc` and candidate `dadc23b3e45a` unchanged (28/28 files each). `baseline-migrations.json` and `reference-baseline.json` unchanged. P6-01 `proposed`, `approvedBy` null, 54 changes. |
| Candidate | inactive: `tests/integration/baselines/` contains only `3d7b6dddf1ae` and `5caf30fe67dc` |
| Validation commands run | `node tests/run-all.js --suite P3-selfcheck` → PASS (7 checks; protected files unchanged, 152). `node tests/regression/baseline-equivalence.js` → original baseline byte-identical OK; migrations valid OK (P6-01 proposed); "baseline for the current code hash exists" FAIL, as expected while the candidate is inactive. |
| Full regression | not run: no executable test input changed, since nothing reads `defect-inventory.md` |

## 5. Erratum found in the adverse review (not corrected here)

`P6-01-ADVERSE-REVIEW.md` §2.3 (A2) and the §3.2 table say the dead-spot high tones lie "0.63–0.73 bin from the 1209 Hz bin centre".

- That figure is the offset from the *nominal* 1209 Hz.
- `goertzel` uses an integer bin, `k = round(320 · 1209 / 8000) = 48`, so the bin centre is **1200 Hz**. The tones are 0.99–1.09 bins from it, which is on the first rectangular null.
- This agrees with IT-TF-05, which pins one tone's offset in [0.9, 1.1] bins.
- The review's mechanism and conclusions are unaffected.
- D12 uses the corrected geometry.
- The review file itself was not edited, because this pass covers only the two documentation conditions.

## 6. Files changed in this pass

| File | Change |
|---|---|
| `tests/defect-inventory.md` | intro and status legend extended; D12 row added; D4 "Actual" bullet corrected; D12 section added |
| `tests/regression/migration-reports/P6-01-DOCUMENTATION-GATE.md` | new (this file) |

Both files are untracked (`tests/defect-inventory.md` and `tests/regression/migration-reports/` were untracked before this pass).

## 7. Git status and HEAD

HEAD `d5fce4be6c8f26f32c9e5f874ccb977c2454286f`; `main` ahead of `origin/main` by 1; no commit or push.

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

## 8. Gate result

Both documentation conditions from the adverse review are met.

P6-01 remains **proposed**, and the candidate baseline `dadc23b3e45a` remains **inactive**. Approval and activation are left to the reviewer.

---

## Addendum: final documentation reconciliation

- **Scope:** documentation only. HEAD is still `d5fce4be6c8f26f32c9e5f874ccb977c2454286f`; no commit or push.
- **What it resolves:** the erratum in §5 above.
- **Status:** P6-01 is still **proposed**, and the candidate `dadc23b3e45a` is still **inactive**.

### A.1 Adverse review corrected (`P6-01-ADVERSE-REVIEW.md`)

- **Header:** a correction note was added.
- **§2.3 A1:**
  - Old: 1070 Hz is "5.2 and 5.5 bins" from 941 and 1209 Hz.
  - New: 4.8 and 5.2 bins from the measured bin centres 950 Hz (k = 38) and 1200 Hz (k = 48).
- **§2.3 A2:**
  - Old: "15.7 Hz (0.63 bin) from the 1209 Hz bin centre".
  - New: 24.72 Hz = 0.99 bin from the 1200 Hz centre (k = 48), on its first rectangular null.
  - The explanation of the winning 1336 Hz bin was also corrected: it holds leakage, mainly from the low tone in full-tone frames.
- **§3.2 table:** the column "High offset from 1209 Hz bin" (+0.63 / 0.68 / 0.73) was replaced by the offset from the 1200 Hz centre (+0.989 / 1.037 / 1.085) and the distance to the 1325 Hz centre (4.011 / 3.963 / 3.915 bins). The paragraph below the table was rewritten to match.
- **§3.3, "frames that are leakage but still pass":**
  - Old: "about 4.4 bins of separation".
  - New: a superposition decomposition of the 1336 Hz bin, frame by frame.
    - Full-tone frames: low-tone leakage dominates.
    - Onset frames: the high tone dominates.
    - A lone high tone at about 4.0 bins gives −28.7 to −30.0 dB. This is the ordinary leakage ratio at that distance, not a null effect; the original causal wording here was corrected in addendum B.
  - The statement that the source comment's "−45 to −52 dB at ≥ 4 bins" does not hold was kept. Its reason was revised again in addendum B.
- **Conclusions:** unchanged. Every rejected frame's selected bin still has no tone within about 4 bins, so the P6 frame decisions are correct, and the duplicate mechanism is the same. No measurement, classification, verdict or activation recommendation changed.

### A.2 Defect references reconciled (`tests/defect-inventory.md`)

| Defect | Old | New |
|---|---|---|
| D1, Side effects | "One adverse interaction with D4 and D7: 6 of 5952 dead-spot trials now emit a digit twice." | The adverse interaction is registered as D12: rejected leakage frames inside a dead-spot tone (D4) re-arm the tracker. 6 of 5952 trials change: in five, one digit becomes two; one existing duplicate gains a third digit. Link to the review added. |
| D1, Depends on | "nothing. It interacts with D4 and D7." | "nothing." Exposes D12, with D4 supplying the invalid frames. Does not change D7 (IT-RT-03): REQ-RT-pause40 stays at 132/144. |
| D4, Dependencies | "interacts with D7, as seen in the P6-01 dead-spot trials." | D4 supplies the in-tone invalid frames behind D12. D12 uses the same re-arm rule as D7 (IT-RT-03) but is a separate defect. |
| D7, Dependencies | "interacts with D1 and D4." | Shares the re-arm rule with D12, a separate defect with the opposite failure (re-arm too early, inside one tone). The P6-01 / D4 interaction is recorded under D12, not under D7. |

- D1's old "6 … now emit a digit twice" was also slightly inaccurate: one of the 6 trials went from "11" to "111". The new wording states it exactly.
- D12 itself is unchanged and still **open (no registered test)**.

### A.3 Validation

| Check | Result |
|---|---|
| Bin distances agree with experiment evidence | `timing.deviation-map` records `highBinOffset` 0.9887 (keys 1, 7 and \* at +1.3 %), 0.9744 and 1.0278 (key 8 at +1.0 / +1.1 %), identical in `5caf30fe67dc` and `dadc23b3e45a`. The harness's own `C.binOffset` gives 1.037 and 1.0854 at +1.4 / +1.5 %, and −4.0113 / −3.963 / −3.9146 from the 1336 Hz bin. These are the review's new figures. |
| Leakage decomposition | low-only + high-only frames reproduce the full frame to about 2e-8 |
| D1 / D4 / D7 / D12 consistency | D7 is referenced only as the 40 ms timing defect (IT-RT-03). Every mention of the dead-spot duplicate interaction points to D12. D12 describes its relation to D7 the same way. |
| Status and acceptance criteria | the summary table is byte-identical (12 rows; statuses unchanged, D12 still "open (no registered test)"); all "Expected" lines are unchanged; `inventory.json` has 20 `EXPECTED_FAILURE` entries, unchanged |
| Production code, tests, baselines, migration records | hash snapshot of `js`, `css`, `index.html` and `tests/` (171 files): only `tests/defect-inventory.md` and `P6-01-ADVERSE-REVIEW.md` changed, with no files added or removed before this addendum. Both baselines and the candidate are 28/28 byte-identical. `baseline-migrations.json`, `reference-baseline.json` and `js/decoder.js` are unchanged. |
| Commands | `node tests/run-all.js --suite P3-selfcheck` → PASS (protected files unchanged, 152). `node tests/regression/baseline-equivalence.js` → original baseline byte-identical OK; migrations valid OK (P6-01 proposed); "baseline for the current code hash exists" FAIL, as expected while the candidate is inactive. |
| Candidate | inactive: `tests/integration/baselines/` contains only `3d7b6dddf1ae` and `5caf30fe67dc` |

### A.4 Left unchanged, flagged

- **D1's correction description** ("Leakage from ≥4 bins away falls to −45 to −52 dB") and the matching comment in `js/decoder.js`.
  - Neither holds at about 4 bins: a lone tone there gives −28.7 to −30.0 dB, the ordinary leakage ratio at that distance (see addendum B).
  - Changing D1's technical description or production code is outside this pass.
- **IT-TF-04 `actual` text and the experiment field `rejectedWithinAcceptBand`** still say "rejected" (test metadata; out of scope).

### A.5 Files changed in this pass

- `tests/regression/migration-reports/P6-01-ADVERSE-REVIEW.md`
- `tests/defect-inventory.md`
- `tests/regression/migration-reports/P6-01-DOCUMENTATION-GATE.md` (this addendum)

All three are untracked, so `git status --short` is unchanged from §7 above.

---

## Addendum B: leakage-ratio explanation corrected

- **Scope:** documentation only. HEAD is still `d5fce4be6c8f26f32c9e5f874ccb977c2454286f`; nothing is staged, committed or pushed.
- **Status:** P6-01 is still **proposed**, and the candidate `dadc23b3e45a` is still **inactive**.
- **Production code:** `js/decoder.js` is byte-identical (`80efbfcd…`). The current code hash is still `dadc23b3e45a`, matching the migration's `toCodeHash`.

### B.1 What was wrong

- Addendum A.1 and review §3.3 said a lone tone about 4 bins away gives −28.7 to −30.0 dB "because its rectangular leakage is itself near a null".
- The measurements show this value is the **ordinary** Hann/rect ratio at about 4 bins.
- Both windows have nulls at whole-bin distances (rectangular at every one, periodic Hann at 2 or more). Near such a distance both powers fall together, so the ratio stays on its trend.

### B.2 Evidence

Lone 0.25-amplitude tone against the 1336 Hz bin (k = 53, 1325 Hz), 320-sample frames, 64 phases:

| Distance (bins) | Rectangular power | Hann power | Hann/rect (dB) |
|---|---|---|---|
| 3.75 | 5.3–6.3 | 8.4e-3 | −28.7 to −28.0 |
| 3.915 | 0.67–0.81 | 9.0e-4 | −29.5 to −28.7 |
| 3.963 | 0.13–0.15 | 1.6e-4 | −29.8 to −29.0 |
| 4.000 (exact) | 1e-28 to 2e-26 (rounding level) | 4e-30 to 2e-27 | −30.4 to +4.2 (erratic) |
| 4.005 | 2.3e-3 to 2.7e-3 | 2.8e-6 | −30.0 to −29.2 |
| 4.011 | 1.1e-2 to 1.3e-2 | 1.3e-5 | −30.0 to −29.2 |
| 4.25 | 4.1–4.9 | 3.9e-3 | −31.1 to −30.2 |

- A wider sweep from 3.5 to 8 bins in 0.25-bin steps (32 phases): the ratio falls from about −27 dB at 3.5 bins to −40.6 to −42.2 dB at 7.75 bins. It is erratic only at exact whole-bin distances, up to +8.8 dB at 6.00 bins.
- The IT-NG-04 single-tone cases (nearest other-group bin 10.4–14.4 bins away) give −45.3 to −53.8 dB.

### B.3 Wording changes

**Review §3.3, below the superposition table.**

Old:
> - In full-tone frames the high tone contributes little to the 1336 Hz bin: it lies 3.92–4.01 bins from the 1325 Hz centre, close to a rectangular-window null of that bin.
> - …
> - A lone high tone at these distances gives only −28.7 to −30.0 dB (Hann/rect at the 1336 Hz bin, over 64 phases), because its rectangular leakage is itself near a null. The measured frame values of −37.7 to −47.7 dB arise from the combined leakage of both tones and vary with phase and onset.
> - The source code comment's "−45 to −52 dB for a tone 4 or more bins away" therefore does not hold for a tone at an almost integer bin distance. The −40 dB threshold separates these leakage frames only partly.

New:
- The first bullet now says "little *rectangular power*", with 3.96–4.01 bins. The full-tone frames are at 3.963 and 4.011 bins; 3.915 bins is T4's onset frame. The null statement is kept, because it is true of the rectangular power.
- The old lone-tone and source-comment bullets were replaced by a three-part "Leakage ratio" section:
  1. Ordinary attenuation at about 4 bins: −28 to −31 dB (−28.0 to −28.7 at 3.75 bins, −30.2 to −31.1 at 4.25 bins). The dead-spot tones' −28.7 to −30.0 dB is this ordinary value, not a null effect.
  2. Near a whole-bin distance both windows' powers fall together and the ratio stays on its trend. It becomes erratic only at an exact whole-bin distance, where both powers reach rounding level. The ratio depends on frequency offset and phase, not on distance alone.
  3. The measured P6-01 frames contain both tones; −37.7 to −47.7 dB is their combined leakage.
- A consequence for the source comment was added: "−45 to −52 dB at ≥ 4 bins" does not hold at about 4 bins (lone tones stay above −40 dB out to about 7.5 bins). It matches the IT-NG-04 cases at 10.4–14.4 bins, consistent with D1.

**Gate A.1.**
- Old: "A lone high tone at about 4.0 bins gives only −28.7 to −30.0 dB, because it sits near a rectangular null of that bin."
- New: "… gives −28.7 to −30.0 dB. This is the ordinary leakage ratio at that distance, not a null effect; …"
- The related line "kept, with the corrected reason" now refers to this addendum.

**Gate A.4.**
- Old: "Neither holds for a tone at an almost integer bin distance: …"
- New: "Neither holds at about 4 bins: … the ordinary leakage ratio at that distance."

**Unchanged and still correct:**
- The dead-spot high tones (0.99–1.09 bins from 1200 Hz) are on the first null of the *rectangular* response of their own bin. The Hann main lobe is ±2 bins, so this is the D4 mechanism.
- The 1224.72 Hz tone's *rectangular* leakage into the 1336 Hz bin is small because it is 4.011 bins away, near that bin's null (review §2.3 A2).
- All measurements, classifications, verdicts and the activation recommendation.

### B.4 Inconsistency found, not corrected

The corrected D1 entry in `tests/defect-inventory.md` says:

> Near a whole-bin distance the rectangular leakage has a null and the ratio rises sharply (up to about +9 dB). Such a bin holds almost no rectangular power.

B.2 shows the ratio rises only at an **exact** whole-bin distance, where both powers are at rounding level. It stays on trend even 0.005 bin away. The +9 dB is a numerical artefact of an exact null.

Suggested wording:

> At an exact whole-bin distance both windows' leakage falls to rounding level and the ratio is erratic (up to about +9 dB); close to it, both powers fall together and the ratio stays on its trend.

This pass was not allowed to modify the defect inventory, so the D1 text is unchanged.

### B.5 Verification

| Check | Result |
|---|---|
| Corrected figures against the sweep data | every figure in the new review text and in A.1 / A.4 matches the B.2 measurements |
| Remaining incorrect causal wording | search for "because its rectangular leakage is itself near", "because it sits near a rectangular null" and "almost integer" in both reports: no matches. The remaining "null" mentions describe rectangular *power* or the D4 own-bin null, and are correct. |
| Defect inventory | unchanged in this pass (hash) |
| Production code, tests, baselines, migration | hash snapshot of `js`, `css`, `index.html` and `tests/`: only the two reports changed, with no files added or removed. Both baselines and the candidate are 28/28 byte-identical. `baseline-migrations.json`, `reference-baseline.json` and `js/decoder.js` are unchanged. |
| Commands | `node tests/run-all.js --suite P3-selfcheck` → PASS (protected files unchanged, 152). `node tests/regression/baseline-equivalence.js` → original baseline OK; migrations valid OK (P6-01 proposed); current-hash baseline missing FAIL, as expected while the candidate is inactive. |
| Candidate | inactive: `tests/integration/baselines/` holds only `3d7b6dddf1ae` and `5caf30fe67dc` |

### B.6 Files changed in this pass

- `tests/regression/migration-reports/P6-01-ADVERSE-REVIEW.md`
- `tests/regression/migration-reports/P6-01-DOCUMENTATION-GATE.md`

Both files are untracked, so `git status --short` is unchanged (11 entries).

---

## Addendum C: P6-01 approved and activated (2026-12-05)

This supersedes the "still proposed / inactive" statements in §8 and in addenda A and B. Those remain accurate as records of their own passes.

### C.1 Approval and activation

- **Authority:** approval and activation were explicitly authorized by the user.
- **Recovery checkpoint:** taken first and verified (172 files, SHA-256 manifest, patch restore tested): `dtmf-project-backups/P6-01-preactivation-checkpoint-20261205T175653Z/`, a sibling of the repository.
- **Approval** in `tests/regression/baseline-migrations.json`:
  - `status` set to `approved`;
  - `approvedBy` set to `grim-reaper-original` (the git `user.name`);
  - `approvedOn` set to `2026-12-05`;
  - the informational `candidateDirectory` field updated to `tests/integration/baselines/dadc23b3e45a`.
  - The 54 changes, the 7 causes and `toCodeHash` are unchanged.
- **Activation:** `mv tests/integration/baseline-candidates/dadc23b3e45a tests/integration/baselines/dadc23b3e45a`. Plain `mv` was used, because `git mv` does not work on an untracked directory. All 28 files match their candidate SHA-256 values.

### C.2 Documentation updated

- `tests/README.md`: the P6-01 table row now reads "approved 2026-12-05, active", with path `baselines/dadc23b3e45a/`.
- `P6-01-IT-NG-04.md`: header status and candidate location.
- `tests/defect-inventory.md`:
  - D1 status is now "corrected, P6-01 (approved and active 2026-12-05)";
  - the status legend defines **corrected**;
  - the D1 deferred-comment note refers to the active baseline.

### C.3 Verification

**`node tests/run-all.js` → Overall PASS:**

| Scope | Total | Passed | Expected failures | Unexpected |
|---|---|---|---|---|
| All | 256 | 236 | 20 | 0 |

- Baseline verification: PASS, 8/8 checks.
- Baseline equivalence: PASS, 13/13 checks.
- Protected files unchanged.

**Changes against the last pre-activation run:** IT-BL-01..03 went from UNEXPECTED to PASS. No other test changed status, and the 20 XFAILs are identical.

### C.4 Still open

- **Defects:** D2–D12, including D12 (duplicate digits from in-tone re-arm).
- **Deferred `js/decoder.js` comment:** fixing it changes the code hash, so it needs a new baseline and migration.
- **README activation step 2:** still says `git mv`.
