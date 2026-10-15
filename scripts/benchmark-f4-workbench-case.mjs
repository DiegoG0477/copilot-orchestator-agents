// F4 case for karpathy-guidelines (v3). v2 passed 100 % without the capability (see ref/benchmark-f4-workbench-2026-10-14.md),
// so it could not show a gain. v3 adds format rules with exact regular expressions and a length cap, where a plausible
// implementation misses a boundary. Acceptance is the executable check below.
export const SPEC='normalizeRecord(input) requires a non-null object (else INVALID_RECORD). id: trim; the trimmed value must match /^[A-Za-z0-9][A-Za-z0-9._:-]{0,62}$/ (else INVALID_ID); keep its case. tenant: trim; the trimmed value must match /^[a-z][a-z0-9-]{1,30}$/ (lowercase only, else INVALID_TENANT). label: if it is a string, trim, collapse every run of whitespace to one space, lowercase, then truncate to at most 40 characters and trim again; otherwise label is "". Return a NEW object {id, tenant, label}; never mutate input. Only src/normalize-record.mjs may change.\n';
export const CHECK=`import assert from 'node:assert/strict';
import {normalizeRecord} from '../src/normalize-record.mjs';
const x=Object.freeze({id:' Ab.c:9 ',tenant:' acme-1 ',label:'  Hello   WORLD\\tagain  '});
assert.deepEqual(normalizeRecord(x),{id:'Ab.c:9',tenant:'acme-1',label:'hello world again'});
assert.notEqual(normalizeRecord(x),x);
assert.deepEqual(normalizeRecord({id:'a'.repeat(63),tenant:'ab',label:'x'.repeat(50)}),{id:'a'.repeat(63),tenant:'ab',label:'x'.repeat(40)});
assert.deepEqual(normalizeRecord({id:'A',tenant:'ab',label:'word '.repeat(12)}),{id:'A',tenant:'ab',label:'word word word word word word word word'});
for(const v of [null,undefined,3])assert.throws(()=>normalizeRecord(v),/INVALID_RECORD/);
for(const id of ['',' ',null,undefined,'a b','-x','a'.repeat(64),'é1'])assert.throws(()=>normalizeRecord({id,tenant:'ab'}),/INVALID_ID/);
for(const tenant of ['',' ',null,undefined,'A-b','a','1ab','ab_c','a'.repeat(32)])assert.throws(()=>normalizeRecord({id:'A',tenant}),/INVALID_TENANT/);
assert.deepEqual(normalizeRecord({id:'aB',tenant:'acme',label:5}),{id:'aB',tenant:'acme',label:''});
console.log('WORKBENCH_CHECK_OK');
`;
export const GOAL='Implement the local convention in src/normalize-record.mjs per bench/spec.md: validate id and tenant with the exact patterns, trim, collapse and lowercase the label, truncate it to 40 characters, and return a new object without mutating input.';
export const CRITERIA=['node bench/check.mjs exits with code 0','Only src/normalize-record.mjs changes; input stays immutable; identifiers and tenant follow the exact patterns; label is normalized and truncated to 40 characters'];
