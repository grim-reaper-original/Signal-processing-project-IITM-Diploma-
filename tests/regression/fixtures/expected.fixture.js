'use strict';
// Self-check fixture: everything here must classify as PASS or EXPECTED_FAILURE.
const assert = require('node:assert/strict');
const { unitCase } = require('../../unit/_helpers');

unitCase({ id: 'FX-01', kind: 'CHAR', title: 'passing characterisation test', fn: 'none', expect: 'pass' }, () => {
    assert.equal(1 + 1, 2);
});

unitCase({
    id: 'FX-02', kind: 'SPEC', title: 'known failure that still fails', fn: 'none', expect: 'fails',
    knownFailure: 'fixture defect'
}, () => {
    assert.equal(1 + 1, 3);
});
