'use strict';
// Self-check fixture: every test here must classify as UNEXPECTED.
const test = require('node:test');
const assert = require('node:assert/strict');
const { unitCase } = require('../../unit/_helpers');

test('FX-10 plain failing test', () => {
    assert.equal(1, 2);
});

unitCase({
    id: 'FX-11', kind: 'SPEC', title: 'known failure that now passes', fn: 'none', expect: 'fails',
    knownFailure: 'fixture defect that was fixed'
}, () => {
    assert.equal(1, 1);
});

test('FX-12 skipped test', { skip: 'not run' }, () => {});

test('FX-13 failing todo test', { todo: 'node:test does not count this as a failure' }, () => {
    assert.equal(1, 2);
});

test('FX-14 passing todo without KNOWN FAILURE marker', t => {
    t.todo('just a note');
});
