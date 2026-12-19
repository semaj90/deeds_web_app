import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bindOpenSpecTaxonomyCardsV1 } from './openspec-taxonomy-card-binding-v1.mjs';

test('binds only matching source coordinates and digest; rejects substituted export', () => {
  const bytes = Buffer.from(JSON.stringify({ taskId: 'change:L5', sourceRef: 'a.md', line: 5,
    sourceSha256: 'sha256:abc', cluster_id: 'em:02', text: 'task title' }) + '\n');
  const input = { bytes, expectedSha256: createHash('sha256').update(bytes).digest('hex'),
    cards: [{ stableKey: 'stable', taskRevision: 'revision', sourcePath: 'a.md', sourceLine: 5, claim: 'task title' }],
    taskFileHashes: { 'a.md': 'sha256:abc' } };
  assert.equal(bindOpenSpecTaxonomyCardsV1(input)[0].status, 'PROPOSAL_ONLY');
  assert.equal(bindOpenSpecTaxonomyCardsV1({ ...input, taskFileHashes: { 'a.md': 'sha256:stale' } })[0].status, 'UNBOUND');
  assert.equal(bindOpenSpecTaxonomyCardsV1({ ...input, cards: [{ ...input.cards[0], claim: 'different task' }] })[0].status, 'UNBOUND');
  assert.throws(() => bindOpenSpecTaxonomyCardsV1({ ...input, expectedSha256: '0'.repeat(64) }), /CHECKSUM_MISMATCH/);
});
