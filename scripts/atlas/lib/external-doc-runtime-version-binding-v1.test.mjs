import test from 'node:test';
import assert from 'node:assert/strict';
import { assessExternalDocRuntimeVersionV1 as assess } from './external-doc-runtime-version-binding-v1.mjs';

test('compares live PostgreSQL major and extension exact pins independently', () => {
  const runtime = { postgresql: '18.4', pgvector: '0.8.3' };
  assert.equal(assess('postgresql', '18', runtime).status, 'MAJOR_MATCH');
  assert.equal(assess('postgresql', '17', runtime).status, 'MISMATCH');
  assert.equal(assess('pgvector', '0.8.3', runtime).status, 'EXACT_MATCH');
  assert.equal(assess('pgvector', '0.8', runtime).status, 'MISMATCH');
  assert.equal(assess('other', '18', runtime).status, 'UNVERIFIED');
  assert.equal(assess('pgvector', '0.8.3', {}).status, 'UNVERIFIED');
});
