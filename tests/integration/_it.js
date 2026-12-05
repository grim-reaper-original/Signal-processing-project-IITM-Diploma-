'use strict';

/*
 * Shared glue for the P2 integration test files: the P1 unitCase wrapper
 * (CHAR / SPEC labels, known failures) plus cached experiment results.
 */

const assert = require('node:assert/strict');
const { unitCase } = require('../unit/_helpers');
const C = require('./lib/common');
const { runExperiment } = require('./lib/index');

const app = C.getIntegrationApp();

function experiment(id) {
    return runExperiment(app, id);
}

module.exports = { assert, unitCase, experiment, app, C };
