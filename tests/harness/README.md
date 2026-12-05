# DTMF test harness (P0)

Infrastructure for testing and benchmarking the DTMF Signal Lab without
changing the application. It has no dependencies; it needs Node.js 20 or later.

```
cd tests/harness
npm test            # or: node --test "test/*.test.js"
```

## Modules

| File | Purpose |
|---|---|
| `load-app.js` | Loads the unmodified `js/*.js` files into a `vm` sandbox, in `index.html` order, with DOM stubs. `Math.random` inside the sandbox throws unless a seeded RNG is installed with `app.withRandom(rng, fn)`. Records the SHA-256 of every loaded file. |
| `rng.js` | mulberry32 PRNG, FNV-1a/Murmur-finalised `hash32`, `deriveSeed(experimentId, params, trial)`, `Rng` class (uniform, int, pick, Gaussian, fork). |
| `signals.js` | Reference generators written independently of the app: sines, DTMF tones with twist, per-group deviation and phase, sequences, silence/pad/delay, seeded white noise, noise at a given SNR. |
| `metrics.js` | Edit-distance alignment, `DetectionStats` (TPR, miss, substitution, insertion, DER, exact-sequence accuracy, precision, FPR, false alarms/min), Wilson intervals, two-proportion z-test, Goertzel bin quantisation and scalloping loss, timing and real-time factor. |
| `wav.js` | Independent RIFF/WAVE parser (PCM 8/16/24/32, float 32/64, extensible, multichannel, unknown chunks) and 16-bit/float writer, including the app's truncating quantisation mode. |
| `report.js` | Result manifests (seed, params, code hash, environment), byte-stable JSON writing that rejects NaN/Infinity/undefined, baseline comparison (exact / tolerance / proportion / ignore). |
| `util.js` | Sorted-key JSON and input validation shared by the modules above. |
| `index.js` | Re-exports all modules. |

## Usage

```js
const { loadApp } = require('./load-app');
const { Rng, deriveSeed } = require('./rng');
const S = require('./signals');

const app = loadApp();                       // js/dsp, encoder, decoder, noise
const rng = new Rng(deriveSeed('example', { snrDb: 0 }, 0));
const x = S.addNoiseAtSnr(S.pad(S.dtmfTone('5'), { beforeMs: 100, afterMs: 100 }), 0, rng);
const { sequence } = app.api.decodeAudioSamples(x);
```

## Notes

- Arrays returned by the application are created in the sandbox, so in the host
  `instanceof Float32Array` is false. Use `ArrayBuffer.isView` or `Float32Array.from`.
- Results describe behaviour under Node's V8. The browser-only paths
  (`decodeAudioData`, `MediaRecorder`, Web Audio playback, Chart.js) are not run here.
- No test in this directory asserts DTMF decoding performance. Those belong to
  the planned `unit/`, `integration/` and `bench/` suites.
