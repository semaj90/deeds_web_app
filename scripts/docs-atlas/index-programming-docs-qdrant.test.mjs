import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildFrozenDocPoint, computeExternalDocChunkEvidenceRevision, deterministicPointId, frozenDocProjectionStatusV1, verifyFrozenDocRows } from './index-programming-docs-qdrant.mjs';

test('distinguishes verified existing projections from pending and incomplete writes', () => {
  const counts = { selectedCount: 852, verifiedCount: 852, pendingCount: 0, readbackCount: 0 };
  assert.equal(frozenDocProjectionStatusV1({ ...counts, write: false }), 'EXISTING_PROJECTION_READBACK_VERIFIED');
  const pending = { selectedCount: 2, verifiedCount: 1, pendingCount: 1, readbackCount: 0 };
  assert.equal(frozenDocProjectionStatusV1({ ...pending, write: false }), 'DRY_RUN_READY_FOR_CANARY');
  assert.throws(() => frozenDocProjectionStatusV1({ ...pending, write: true }), /READBACK_INCOMPLETE/);
  assert.equal(frozenDocProjectionStatusV1({ ...pending, write: true, readbackCount: 1 }), 'PROJECTION_READBACK_VERIFIED');
  assert.throws(() => frozenDocProjectionStatusV1({ ...counts, pendingCount: 1 }), /COUNTS_INVALID/);
});

test('refuses the legacy embedding write path before contacting services', () => {
  const script = fileURLToPath(new URL('./index-programming-docs-qdrant.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--write'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /LEGACY_OLLAMA_PROJECTION_WRITE_DISABLED/);
});

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

function frozenRow(chunkId, revision, vectorText = JSON.stringify([1, ...Array(767).fill(0)])) {
  const text = 'A frozen documentation chunk: café';
  const row = {
    chunk_id: chunkId,
    embedding_text: vectorText,
    page_id: '8abeef93-47ac-49eb-b20c-525aea2ff21c',
    page_evidence_revision: revision,
    url: 'https://example.test/docs',
    source_authority: 'OFFICIAL',
    source_authority: 'OFFICIAL',
    text,
    chunk_checksum: sha(text),
    content_hash: 'b'.repeat(64),
    ordinal: 0,
    heading_path: ['API'],
    start_char: 0,
    end_char: text.length,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, 'utf8'),
    provider: 'example',
    product: 'example-docs',
    product_version: 'v1',
    domain_class: 'api',
  };
  row.evidence_revision = computeExternalDocChunkEvidenceRevision(row);
  return row;
}

function manifest(rows) {
  const ordered = [...rows].sort((a, b) => a.evidence_revision < b.evidence_revision ? -1 : a.evidence_revision > b.evidence_revision ? 1 : 0);
  const cohortHash = createHash('sha256');
  for (const row of ordered) cohortHash.update(`${row.evidence_revision}\n${row.embedding_text}\n`, 'utf8');
  return {
    schema: 'atlas.semantic-doc-embedding-cohort-manifest.v1',
    representation: 'semantic_768',
    representationRevision: 'semantic_768:test:cohort-v1',
    dimension: 768,
    rowLocalProvenance: false,
    generatedAt: '2026-09-23T21:28:28.461Z',
    chunkCount: rows.length,
    cohortChecksum: cohortHash.digest('hex'),
    sourceCorpusChecksum: sha(ordered.map((row) => row.evidence_revision).join('\n')),
    model: 'EmbeddingGemma legacy test fixture',
    executor: 'fixture',
  };
}

test('verifies the frozen cohort from exact revision and vector bytes', () => {
  const rows = [frozenRow('b', 'sha256:' + 'b'.repeat(64)), frozenRow('a', 'sha256:' + 'a'.repeat(64))];
  const receipt = verifyFrozenDocRows(rows, manifest(rows));
  assert.equal(receipt.rows.length, 2);
  assert.equal(receipt.rows[0].chunk_id, 'a');
});

test('matches the shared TypeScript/Python chunk evidence revision golden', () => {
  assert.equal(computeExternalDocChunkEvidenceRevision({
    page_evidence_revision: 'sha256:abcdefgh', ordinal: 0, start_byte: 0, end_byte: 5, chunk_checksum: 'a'.repeat(64),
  }), 'sha256:98cbfe4d64ab8f50dd05e59da3b31ddcc8bd9445bde3327eada3bdcf732be786');
});

test('rejects added, missing, or changed frozen rows', () => {
  const original = [frozenRow('a', 'sha256:' + 'a'.repeat(64))];
  const frozen = manifest(original);
  assert.throws(() => verifyFrozenDocRows([...original, frozenRow('b', 'sha256:' + 'b'.repeat(64))], frozen), /FROZEN_DOC_COHORT_ROW_COUNT_OR_VECTOR_MISMATCH/);
  const changed = [frozenRow('a', 'sha256:' + 'a'.repeat(64), JSON.stringify([0.5, ...Array(767).fill(0)]))];
  assert.throws(() => verifyFrozenDocRows(changed, frozen), /FROZEN_DOC_COHORT_CHECKSUM_MISMATCH/);
});

test('builds a source-bound semantic_768 point with the existing point ID scheme', () => {
  const row = frozenRow('chunk-a', 'sha256:' + 'a'.repeat(64));
  const receipt = manifest([row]);
  const point = buildFrozenDocPoint(row, receipt);
  assert.equal(point.id, deterministicPointId(row.chunk_id)); // preserve the existing projection key
  assert.ok(Number.isSafeInteger(point.id));
  assert.equal(buildFrozenDocPoint(row, receipt).id, point.id);
  assert.equal(point.vector.length, 768);
  assert.equal(point.payload.source_id, row.page_id);
  assert.equal(point.payload.source_revision, row.page_evidence_revision);
  assert.equal(point.payload.representation_id, 'semantic_768');
  assert.equal(point.payload.representation_revision, receipt.representationRevision);
  assert.equal(point.payload.canonical_authority, false);
  assert.equal(point.payload.chunk_checksum, sha(row.text));
  assert.equal(point.payload.source_authority, 'OFFICIAL');
});

test('rejects changed chunk bytes and invalid vector dimensions', () => {
  const row = frozenRow('chunk-a', 'sha256:' + 'a'.repeat(64));
  const receipt = manifest([row]);
  assert.throws(() => buildFrozenDocPoint({ ...row, text: 'different' }, receipt), /FROZEN_DOC_CHUNK_CHECKSUM_MISMATCH/);
  assert.throws(() => buildFrozenDocPoint(frozenRow('chunk-b', 'sha256:' + 'b'.repeat(64), JSON.stringify([1, 2])), receipt), /EMBEDDING_DIMENSION_MISMATCH/);
  assert.throws(() => buildFrozenDocPoint({ ...row, evidence_revision: 'sha256:' + 'c'.repeat(64) }, receipt), /FROZEN_DOC_EVIDENCE_REVISION_MISMATCH/);
});
