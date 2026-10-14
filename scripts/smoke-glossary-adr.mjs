import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { CODE_PROFILE_POLICY, scopedCodeProfile, assertCodeProfileScan } from '../dist/style.js';

test('code profile policy reads GLOSSARY.md and docs/adr only when they exist', () => {
  assert.match(CODE_PROFILE_POLICY, /GLOSSARY\.md/);
  assert.match(CODE_PROFILE_POLICY, /docs\/adr\/\*\.md/);
  assert.match(CODE_PROFILE_POLICY, /GLOSSARY\.md fixes vocabulary \(names and meanings\), not behavior/);
  assert.match(CODE_PROFILE_POLICY, /If neither exists, omit this section and do not mention them/);
  assert.match(CODE_PROFILE_POLICY, /The first line must be exactly CODE_PROFILE/);
});

test('profile validators are unchanged by the added glossary guidance', () => {
  assert.doesNotThrow(() => assertCodeProfileScan('CODE_PROFILE\nrepo shape: src/ and scripts/', 1));
  assert.throws(() => assertCodeProfileScan('no header\nbody', 1));
  assert.deepEqual(
    { found: scopedCodeProfile(null, '/repo').found, reason: scopedCodeProfile(null, '/repo').reason },
    { found: false, reason: 'code_profile_missing' },
  );
});

test('source authority hierarchy admits accepted ADRs at level 3 and scopes GLOSSARY to vocabulary', async () => {
  const scout = await readFile(new URL('../dist/scout.js', import.meta.url), 'utf8');
  assert.match(scout, /accepted ADRs in docs\/adr\//);
  assert.match(scout, /GLOSSARY\.md fixes vocabulary, not behavior/);
  const index = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
  assert.match(index, /accepted docs\/adr ADRs included; GLOSSARY\.md fixes vocabulary, not behavior/);
});
