// F4 case for karpathy-guidelines (v2). The v1 case passed 100 % without the capability, so it could not
// show a gain. This case has three rules that a plausible implementation often misses: internal whitespace
// in identifiers, whitespace collapse in labels, and immutability. Acceptance is the executable check below.
export const SPEC='normalizeRecord(input) requires a non-null object (else INVALID_RECORD). id and tenant: trim; after trimming they must be nonblank and contain no whitespace inside (else INVALID_ID or INVALID_TENANT). id and tenant keep their case. label: if it is a string, trim it, collapse every run of whitespace to one space and lowercase it; otherwise label is "". Return a NEW object {id, tenant, label}; never mutate input. Only src/normalize-record.mjs may change.\n';
export const CHECK=`import assert from 'node:assert/strict';
import {normalizeRecord} from '../src/normalize-record.mjs';
const x=Object.freeze({id:' A ',tenant:' T ',label:'  BETA   Gamma\\tdelta '});
assert.deepEqual(normalizeRecord(x),{id:'A',tenant:'T',label:'beta gamma delta'});
assert.notEqual(normalizeRecord(x),x);
for(const v of [null,undefined,3])assert.throws(()=>normalizeRecord(v),/INVALID_RECORD/);
for(const id of ['',' ',null,undefined,'a b',' a\\tb '])assert.throws(()=>normalizeRecord({id,tenant:'T'}),/INVALID_ID/);
for(const tenant of ['',' ',null,undefined,'t t'])assert.throws(()=>normalizeRecord({id:'A',tenant}),/INVALID_TENANT/);
assert.deepEqual(normalizeRecord({id:'aB',tenant:'TeN',label:5}),{id:'aB',tenant:'TeN',label:''});
console.log('WORKBENCH_CHECK_OK');
`;
export const GOAL='Implement the repeated local convention in src/normalize-record.mjs per bench/spec.md: trim id and tenant, reject blank or internally spaced identifiers, keep identifier case; trim, collapse internal whitespace and lowercase the label; return a new object.';
export const CRITERIA=['node bench/check.mjs exits with code 0','Only src/normalize-record.mjs changes; input stays immutable; blank or internally spaced identifiers are rejected; label whitespace is collapsed and lowercased'];
