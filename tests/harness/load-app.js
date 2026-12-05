'use strict';

/*
 * Loads the unmodified browser scripts of the DTMF application into an
 * isolated Node `vm` context so their global functions can be called from tests.
 *
 * - Script list and order are taken from index.html (CDN scripts are skipped),
 *   so the sandbox evaluates the files the same way the browser does.
 * - Minimal DOM / browser stubs are provided only so the scripts can be
 *   evaluated; no browser behaviour is emulated.
 * - Math.random inside the sandbox is routed through a replaceable function.
 *   By default it THROWS, so any randomness that has not been seeded
 *   explicitly is caught instead of silently making results unreproducible.
 * - SHA-256 of every loaded file is recorded for result manifests.
 *
 * Cross-realm note: typed arrays created by the application belong to the
 * sandbox realm, so `x instanceof Float32Array` is false in the host. Use
 * ArrayBuffer.isView(x) or Float32Array.from(x) instead.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

// The scripts that contain the DSP/encoder/decoder/noise logic. app.js and
// analysis.js are UI glue and are only loaded with { all: true }.
const DSP_SCRIPTS = Object.freeze([
    'js/dsp.js',
    'js/encoder.js',
    'js/decoder.js',
    'js/noise.js'
]);

// Global names the application is known to define (from reading js/*.js).
const KNOWN_GLOBALS = Object.freeze([
    'DTMF', 'DECODER',
    'getDTMFFrequencies', 'generateDTMFTone', 'goertzel', 'analyzeDTMF',
    'detectDTMFFrequencies', 'getDTMFKey', 'decodeDTMFFrame',
    'getAudioContext', 'playSamples', 'generateSequence', 'createWavBlob', 'downloadWav',
    'calculateRMS', 'getTopTwo', 'validateDTMFFrame', 'decodeAudioSamples',
    'resampleAudio', 'decodeAudioFile',
    'generateGaussianNoise', 'calculateSignalRMS', 'addAWGN',
    'initializeNoiseChart', 'runNoiseExperiment',
    'initializeAnalysisCharts', 'updateAnalysis', 'displayDecodedResult'
]);

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function sha256(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

// Local <script src="..."> entries of index.html, in document order.
function scriptsFromIndexHtml(root = DEFAULT_ROOT) {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const pattern = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
    const scripts = [];
    let match;

    while ((match = pattern.exec(html)) !== null) {
        const src = match[1];
        if (!/^(?:[a-z]+:)?\/\//i.test(src)) {
            scripts.push(src);
        }
    }

    return scripts;
}

function createElementStub(id) {
    const classes = new Set();

    return {
        id,
        textContent: '',
        innerHTML: '',
        value: '',
        files: [],
        dataset: {},
        listeners: {},
        classList: {
            add: name => classes.add(name),
            remove: name => classes.delete(name),
            contains: name => classes.has(name)
        },
        addEventListener(type, handler) {
            (this.listeners[type] ||= []).push(handler);
        },
        appendChild() {},
        remove() {},
        click() {}
    };
}

function createDocumentStub() {
    const elements = new Map();

    const document = {
        getElementById(id) {
            if (!elements.has(id)) {
                elements.set(id, createElementStub(id));
            }
            return elements.get(id);
        },
        querySelectorAll() {
            return [];
        },
        createElement() {
            return createElementStub(null);
        },
        body: { appendChild() {} }
    };

    return { document, elements };
}

function unseededRandom() {
    throw new Error(
        'Math.random() was called inside the application sandbox without a seeded ' +
        'RNG. Wrap the call in app.withRandom(rng, () => ...).'
    );
}

function loadApp(options = {}) {
    const root = path.resolve(options.root || DEFAULT_ROOT);
    const declared = scriptsFromIndexHtml(root);
    const scripts = options.scripts
        ? [...options.scripts]
        : options.all ? declared : [...DSP_SCRIPTS];

    // Requested scripts must be loaded by index.html, in the same order.
    let previousIndex = -1;
    for (const script of scripts) {
        const index = declared.indexOf(script);
        if (index === -1) {
            throw new Error(`${script} is not loaded by index.html`);
        }
        if (index < previousIndex) {
            throw new Error(`Script order differs from index.html at ${script}`);
        }
        previousIndex = index;
    }

    const { document, elements } = createDocumentStub();
    const logs = [];
    const consoleStub = {};

    for (const level of ['log', 'info', 'warn', 'error', 'debug', 'table']) {
        consoleStub[level] = (...args) => logs.push({ level, args });
    }

    const sandbox = {
        console: consoleStub,
        document,
        navigator: {},
        Blob,
        URL: {
            createObjectURL: () => 'blob:harness-stub',
            revokeObjectURL: () => {}
        },
        setTimeout,
        clearTimeout,
        __harnessRandom: options.strictRandom === false ? Math.random : unseededRandom
    };

    const context = vm.createContext(sandbox, { name: 'dtmf-app-sandbox' });

    vm.runInContext(
        'Math.random = function random() { return __harnessRandom(); };',
        context,
        { filename: 'harness:install-random' }
    );

    const files = [];

    for (const script of scripts) {
        const absolute = path.join(root, script);
        const source = fs.readFileSync(absolute, 'utf8');

        files.push({
            path: script,
            sha256: sha256(source),
            bytes: Buffer.byteLength(source)
        });

        vm.runInContext(source, context, { filename: absolute });
    }

    const codeHash = sha256(files.map(f => `${f.path}:${f.sha256}`).join('\n'));

    function has(name) {
        if (!IDENTIFIER.test(name)) {
            throw new TypeError(`Not a valid identifier: ${name}`);
        }
        return vm.runInContext(`typeof ${name} !== 'undefined'`, context);
    }

    // Read a top-level binding (function, const or let) from the sandbox.
    function get(name) {
        if (!has(name)) {
            throw new ReferenceError(`${name} is not defined by the loaded scripts`);
        }
        return vm.runInContext(name, context);
    }

    const api = {};
    for (const name of KNOWN_GLOBALS) {
        if (has(name)) {
            api[name] = get(name);
        }
    }

    function toRandomFunction(source) {
        if (typeof source === 'function') return source;
        if (source && typeof source.next === 'function') return () => source.next();
        throw new TypeError('Expected an Rng instance or a zero-argument function');
    }

    function setRandom(source) {
        context.__harnessRandom = toRandomFunction(source);
    }

    function resetRandom() {
        context.__harnessRandom = options.strictRandom === false ? Math.random : unseededRandom;
    }

    // Run `body` with Math.random inside the sandbox replaced by `source`,
    // then restore the previous function (also after an async body settles).
    // Do not run overlapping async bodies on the same app instance.
    function withRandom(source, body) {
        const previous = context.__harnessRandom;
        context.__harnessRandom = toRandomFunction(source);

        let restoreNow = true;
        try {
            const result = body();
            if (result && typeof result.then === 'function') {
                restoreNow = false;
                return Promise.resolve(result).finally(() => {
                    context.__harnessRandom = previous;
                });
            }
            return result;
        } finally {
            if (restoreNow) {
                context.__harnessRandom = previous;
            }
        }
    }

    // Plain-data copy of the application's constant tables.
    function constants() {
        return JSON.parse(vm.runInContext(
            'JSON.stringify({ DTMF: typeof DTMF === "undefined" ? null : DTMF,' +
            ' DECODER: typeof DECODER === "undefined" ? null : DECODER })',
            context
        ));
    }

    return {
        root,
        scripts,
        files,
        codeHash,
        context,
        api,
        has,
        get,
        setRandom,
        resetRandom,
        withRandom,
        constants,
        logs,
        elements,
        document
    };
}

module.exports = {
    DEFAULT_ROOT,
    DSP_SCRIPTS,
    KNOWN_GLOBALS,
    scriptsFromIndexHtml,
    loadApp,
    sha256
};
