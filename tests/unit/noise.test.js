'use strict';

/*
 * Unit tests: generateGaussianNoise() and addAWGN(signal, snrDB) in js/noise.js.
 *
 * generateGaussianNoise: Box-Muller cosine branch,
 *   z = sqrt(-2 ln max(u1, 1e-12)) cos(2 pi u2), u1, u2 = Math.random().
 * addAWGN: sigma = RMS(signal) / sqrt(10^(snr/10)), y = x + sigma z.
 *
 * Math.random inside the sandbox is supplied by the harness: a scripted
 * sequence for exact checks, or a seeded mulberry32 Rng for statistics.
 * Without one, the harness makes Math.random throw.
 */

const assert = require('node:assert/strict');

const H = require('./_helpers');
const S = require('../harness/signals');
const { Rng, deriveSeed } = require('../harness/rng');

const app = H.getApp();
const { generateGaussianNoise, addAWGN } = app.api;

function scripted(values) {
    const queue = [...values];
    const random = () => {
        if (!queue.length) throw new Error('scripted random exhausted');
        random.calls++;
        return queue.shift();
    };
    random.calls = 0;
    return random;
}

function moments(values) {
    const n = values.length;
    const mean = values.reduce((s, v) => s + v, 0) / n;
    let m2 = 0, m3 = 0, m4 = 0;
    for (const v of values) {
        const d = v - mean;
        m2 += d * d; m3 += d * d * d; m4 += d * d * d * d;
    }
    m2 /= n; m3 /= n; m4 /= n;
    return { mean, variance: m2, skewness: m3 / Math.pow(m2, 1.5), kurtosis: m4 / (m2 * m2) };
}

function realisedSnrDb(clean, noisy) {
    const noise = Float64Array.from(noisy, (v, i) => v - clean[i]);
    return 20 * Math.log10(S.rms(clean) / S.rms(noise));
}

H.unitCase({
    id: 'N-01', kind: 'SPEC',
    title: 'Box-Muller transform gives the analytic value for given uniforms',
    fn: 'generateGaussianNoise (js/noise.js)',
    expect: '(u1, u2) = (0.5, 0) -> sqrt(2 ln 2); (0.5, 0.5) -> -sqrt(2 ln 2); (e^-2, 0) -> 2; (0.3, 0.25) -> ~0'
}, () => {
    const cases = [
        [[0.5, 0], Math.sqrt(2 * Math.LN2)],
        [[0.5, 0.5], -Math.sqrt(2 * Math.LN2)],
        [[Math.exp(-2), 0], 2],
        [[0.3, 0.25], 0]
    ];
    for (const [uniforms, expected] of cases) {
        const value = app.withRandom(scripted(uniforms), () => generateGaussianNoise());
        H.assertClose(value, expected, 1e-12, JSON.stringify(uniforms));
    }
});

H.unitCase({
    id: 'N-02', kind: 'CHAR',
    title: 'each value consumes two uniforms; the sine branch is discarded',
    fn: 'generateGaussianNoise, addAWGN (js/noise.js)',
    expect: 'one call -> 2 Math.random draws; addAWGN on N samples -> 2N draws',
    actual: 'as expected (half of the Box-Muller output is thrown away)'
}, () => {
    const one = scripted([0.4, 0.1]);
    app.withRandom(one, () => generateGaussianNoise());
    assert.equal(one.calls, 2);

    const many = scripted(Array(20).fill(0.3));
    app.withRandom(many, () => addAWGN(new Float32Array(10).fill(0.1), 10));
    assert.equal(many.calls, 20);
});

H.unitCase({
    id: 'N-03', kind: 'CHAR',
    title: 'u1 = 0 is clamped to 1e-12, limiting |z| to about 7.43',
    fn: 'generateGaussianNoise (js/noise.js)',
    expect: 'z = sqrt(-2 ln 1e-12) cos 0 = sqrt(24 ln 10) = 7.43384...',
    actual: 'as expected; the tail beyond 7.43 sigma can never occur (negligible in practice)'
}, () => {
    const value = app.withRandom(scripted([0, 0]), () => generateGaussianNoise());
    H.assertClose(value, Math.sqrt(24 * Math.LN10), 1e-12);
});

H.unitCase({
    id: 'N-04', kind: 'SPEC',
    title: 'seeded output is standard normal: mean 0, variance 1, skewness 0, kurtosis 3',
    fn: 'generateGaussianNoise (js/noise.js)',
    expect: '200000 samples (standard errors: mean 0.0022, var 0.0032, skew 0.0055, kurt 0.011); limits 0.01, 0.015, 0.03, 0.06'
}, () => {
    const values = app.withRandom(new Rng(deriveSeed('N-04')),
        () => Array.from({ length: 200000 }, () => generateGaussianNoise()));
    const m = moments(values);
    assert.ok(Math.abs(m.mean) < 0.01, `mean ${m.mean}`);
    assert.ok(Math.abs(m.variance - 1) < 0.015, `variance ${m.variance}`);
    assert.ok(Math.abs(m.skewness) < 0.03, `skewness ${m.skewness}`);
    assert.ok(Math.abs(m.kurtosis - 3) < 0.06, `kurtosis ${m.kurtosis}`);
});

H.unitCase({
    id: 'N-05', kind: 'SPEC',
    title: 'deterministic: same seed, same noisy signal; different seed, different signal',
    fn: 'addAWGN (js/noise.js)',
    expect: 'with Math.random supplied by Rng(seed), output is a pure function of (signal, snr, seed)'
}, () => {
    const clean = S.dtmfTone('7', { ms: 100, amplitude: 0.35 });
    const run = seed => Float32Array.from(app.withRandom(new Rng(seed), () => addAWGN(clean, 5)));
    assert.deepEqual(run(11), run(11));
    assert.notDeepEqual(run(11), run(12));
});

H.unitCase({
    id: 'N-06', kind: 'SPEC',
    title: 'realised SNR matches the requested SNR within 0.1 dB',
    fn: 'addAWGN (js/noise.js)',
    expect: '25 s tone (200000 samples): 20log10(RMS(x) / RMS(y - x)) = snr; standard error ~0.007 dB',
    actual: 'within 0.1 dB for -10 ... 30 dB'
}, () => {
    const clean = S.dtmfTone('0', { ms: 25000, amplitude: 0.35 });
    for (const snr of [-10, -5, 0, 10, 20, 30]) {
        const noisy = app.withRandom(new Rng(deriveSeed('N-06', snr)), () => addAWGN(clean, snr));
        H.assertClose(realisedSnrDb(clean, noisy), snr, 0.1, `${snr} dB`);
    }
});

H.unitCase({
    id: 'N-07', kind: 'CHAR',
    title: 'SNR is relative to the RMS of the whole buffer, including silence',
    fn: 'addAWGN (js/noise.js)',
    expect: 'tone followed by an equal length of silence halves the mean power, so the SNR inside the tone ' +
        'is the requested value + 10 log10 2 = +3.01 dB',
    actual: 'as derived: SNR within the tone exceeds the nominal SNR by 3.01 dB (within 0.1)'
}, () => {
    const tone = S.dtmfTone('4', { ms: 12500, amplitude: 0.35 });
    const padded = S.pad(tone, { after: tone.length });
    const noisy = app.withRandom(new Rng(deriveSeed('N-07')), () => addAWGN(padded, 0));
    const inTone = realisedSnrDb(tone, noisy.subarray(0, tone.length));
    H.assertClose(inTone, 10 * Math.log10(2), 0.1);
});

H.unitCase({
    id: 'N-08', kind: 'CHAR',
    title: 'zero and empty signals; input is not modified',
    fn: 'addAWGN (js/noise.js)',
    expect: 'RMS 0 -> sigma 0 -> output identical to input (draws still consumed); empty input -> empty output',
    actual: 'as expected'
}, () => {
    const zeros = new Float32Array(50);
    const out = app.withRandom(new Rng(1), () => addAWGN(zeros, 10));
    assert.ok(out.every(v => v === 0));
    assert.equal(out.length, 50);

    const empty = app.withRandom(new Rng(1), () => addAWGN(new Float32Array(0), 10));
    assert.equal(empty.length, 0);

    const clean = S.dtmfTone('2', { ms: 50 });
    const copy = Float32Array.from(clean);
    app.withRandom(new Rng(2), () => addAWGN(clean, 0));
    assert.deepEqual(clean, copy);
});
