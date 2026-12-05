'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const L = require('../load-app');
const S = require('../signals');
const W = require('../wav');
const { Rng } = require('../rng');

const ROOT = L.DEFAULT_ROOT;

// Hash every application file (everything outside tests/ and .git/).
function snapshotApplicationFiles() {
    const out = {};
    const walk = directory => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            const rel = path.relative(ROOT, full);
            if (rel === 'tests' || rel === '.git') continue;
            if (entry.isDirectory()) {
                walk(full);
            } else {
                const stat = fs.statSync(full);
                out[rel] = {
                    sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'),
                    mtimeMs: stat.mtimeMs
                };
            }
        }
    };
    walk(ROOT);
    return out;
}

test('DEFAULT_ROOT points at the project (index.html and js/ exist)', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'index.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'js', 'dsp.js')));
});

test('scriptsFromIndexHtml: local scripts in document order, CDN excluded', () => {
    assert.deepEqual(L.scriptsFromIndexHtml(ROOT), [
        'js/dsp.js', 'js/encoder.js', 'js/decoder.js',
        'js/analysis.js', 'js/noise.js', 'js/app.js'
    ]);
});

test('loading the application does not modify any application file', () => {
    const before = snapshotApplicationFiles();
    L.loadApp();
    L.loadApp({ all: true });
    const after = snapshotApplicationFiles();
    assert.deepEqual(after, before);
    assert.ok(Object.keys(before).includes('js/dsp.js'));
});

test('loadApp: exposes the DSP functions and constants', () => {
    const app = L.loadApp();
    for (const name of [
        'generateDTMFTone', 'goertzel', 'analyzeDTMF', 'getDTMFKey', 'generateSequence',
        'createWavBlob', 'validateDTMFFrame', 'decodeAudioSamples', 'resampleAudio',
        'addAWGN', 'generateGaussianNoise', 'calculateRMS'
    ]) {
        assert.equal(typeof app.api[name], 'function', name);
    }
    assert.equal(app.api.updateAnalysis, undefined); // analysis.js not loaded by default
    const constants = app.constants();
    assert.equal(constants.DTMF.sampleRate, 8000);
    assert.deepEqual(constants.DTMF.lowFrequencies, [...S.LOW_FREQUENCIES]);
    assert.deepEqual(constants.DTMF.highFrequencies, [...S.HIGH_FREQUENCIES]);
    assert.deepEqual(constants.DTMF.keypad.map(r => r.join('')), [...S.KEYPAD_ROWS]);
    assert.equal(constants.DECODER.frameSize, 320);
});

test('loadApp: records SHA-256 of each loaded file and a combined code hash', () => {
    const app = L.loadApp();
    assert.deepEqual(app.files.map(f => f.path), [...L.DSP_SCRIPTS]);
    for (const f of app.files) {
        const expected = crypto.createHash('sha256')
            .update(fs.readFileSync(path.join(ROOT, f.path), 'utf8')).digest('hex');
        assert.equal(f.sha256, expected, f.path);
    }
    assert.match(app.codeHash, /^[0-9a-f]{64}$/);
    assert.equal(L.loadApp().codeHash, app.codeHash);
});

test('loadApp: rejects scripts not in index.html or in the wrong order', () => {
    assert.throws(() => L.loadApp({ scripts: ['js/missing.js'] }), /not loaded by index.html/);
    assert.throws(() => L.loadApp({ scripts: ['js/decoder.js', 'js/dsp.js'] }), /order/);
});

test('get/has: only accept identifiers', () => {
    const app = L.loadApp();
    assert.equal(app.has('goertzel'), true);
    assert.equal(app.has('doesNotExist'), false);
    assert.throws(() => app.get('doesNotExist'), ReferenceError);
    assert.throws(() => app.has('process.exit()'), TypeError);
});

test('strict random: unseeded Math.random inside the app throws', () => {
    const app = L.loadApp();
    assert.throws(() => app.api.generateGaussianNoise(), /without a seeded RNG/);
    assert.throws(() => app.api.addAWGN(new Float32Array(4), 10), /without a seeded RNG/);
    // Host Math.random is untouched.
    assert.equal(typeof Math.random(), 'number');
});

test('withRandom: seeded app noise is reproducible and the RNG is restored', () => {
    const app = L.loadApp();
    const clean = S.dtmfTone('5', { ms: 100 });
    const run = seed => app.withRandom(new Rng(seed), () => Float32Array.from(app.api.addAWGN(clean, 0)));
    const a = run(42);
    const b = run(42);
    const c = run(43);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.throws(() => app.api.generateGaussianNoise(), /without a seeded RNG/);
});

test('withRandom: restores after an exception and after an async body', async () => {
    const app = L.loadApp();
    assert.throws(() => app.withRandom(new Rng(1), () => { throw new Error('boom'); }), /boom/);
    assert.throws(() => app.api.generateGaussianNoise(), /without a seeded RNG/);

    const value = await app.withRandom(new Rng(1), async () => {
        await new Promise(resolve => setImmediate(resolve));
        return app.api.generateGaussianNoise();
    });
    assert.ok(Number.isFinite(value));
    assert.throws(() => app.api.generateGaussianNoise(), /without a seeded RNG/);
    assert.throws(() => app.withRandom(123, () => 0), TypeError);
});

test('setRandom / resetRandom and strictRandom: false', () => {
    const app = L.loadApp();
    app.setRandom(() => 0.5);
    assert.ok(Number.isFinite(app.api.generateGaussianNoise()));
    app.resetRandom();
    assert.throws(() => app.api.generateGaussianNoise(), /without a seeded RNG/);
    const lax = L.loadApp({ strictRandom: false });
    assert.ok(Number.isFinite(lax.api.generateGaussianNoise()));
});

test('instances are isolated from each other', () => {
    const a = L.loadApp();
    const b = L.loadApp();
    a.get('DECODER').minRMS = 999;
    assert.equal(a.constants().DECODER.minRMS, 999);
    assert.equal(b.constants().DECODER.minRMS, 0.015);
});

test('all scripts (including UI) evaluate against the DOM stubs', () => {
    const app = L.loadApp({ all: true });
    assert.equal(typeof app.api.updateAnalysis, 'function');
    assert.equal(typeof app.api.displayDecodedResult, 'function');
    assert.equal(app.elements.get('runNoiseTest').listeners.click.length, 1);
    assert.equal(app.elements.get('playSequence').listeners.click.length, 1);
    assert.ok(app.logs.some(l => l.level === 'log' && /initialized/.test(String(l.args[0]))));
    assert.ok(!app.logs.some(l => l.level === 'error'));
});

test('cross-check: harness tone generator matches the app generator', () => {
    const app = L.loadApp();
    for (const key of S.SUPPORTED_KEYS) {
        const fromApp = app.api.generateDTMFTone(key, 200, 0.5);
        const fromHarness = S.dtmfTone(key, { ms: 200, amplitude: 0.5 });
        assert.equal(fromApp.length, fromHarness.length);
        let maxError = 0;
        for (let i = 0; i < fromApp.length; i++) {
            maxError = Math.max(maxError, Math.abs(fromApp[i] - fromHarness[i]));
        }
        assert.ok(maxError < 1e-6, `${key}: ${maxError}`);
    }
});

test('cross-check: WAV parser reads the app\'s createWavBlob output byte-exactly', async () => {
    const app = L.loadApp();
    const samples = app.api.generateSequence('159#', 100, 50, 0.9);
    const blob = app.api.createWavBlob(samples);
    const bytes = Buffer.from(await blob.arrayBuffer());

    const expected = W.encodeWav(Float32Array.from(samples), { quantization: 'truncate-asymmetric' });
    assert.ok(bytes.equals(expected), 'app bytes differ from the independent writer');

    const parsed = W.parseWav(bytes);
    assert.equal(parsed.sampleRate, 8000);
    assert.equal(parsed.channels, 1);
    assert.equal(parsed.bitsPerSample, 16);
    assert.equal(parsed.frames, samples.length);
    assert.equal(parsed.riffSizeMatchesFile, true);
});
