import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolveBoundedPacketSourceRevisionV1, resolvePacketSourceRevisionV1, verifyPacketRegistrationLineageV1 } from './packet-source-revision-admission-v1.mjs';

const scope = { sourceRef: 'src/a.ts', executionId: 'exec-1', workspaceRevision: `sha256:${'a'.repeat(64)}` };
const rev1 = `sha256:${'b'.repeat(64)}`;
const rev2 = `sha256:${'c'.repeat(64)}`;
const row = (overrides = {}) => {
  const codeRevision = overrides.code_source_revision ?? rev1;
  return {
    source_ref: scope.sourceRef,
    execution_id: scope.executionId,
    workspace_revision: scope.workspaceRevision,
    repository_id: 'repo:root',
    code_source_revision: codeRevision,
    binding_source_revision: codeRevision,
    binding_repository_id: 'deeds-web-app',
    content_hash: codeRevision.slice('sha256:'.length),
    binding_checksum: 'f'.repeat(64),
    ...overrides,
  };
};

test('preserves the exact admitted code_source_revision', () => {
  assert.equal(resolvePacketSourceRevisionV1({ ...scope, rows: [row(), row()] }), rev1);
});

test('keeps two source revisions distinct across exact execution scopes', () => {
  assert.equal(resolvePacketSourceRevisionV1({ ...scope, rows: [row()] }), rev1);
  assert.equal(resolvePacketSourceRevisionV1({ ...scope, executionId: 'exec-2', rows: [row({ execution_id: 'exec-2', code_source_revision: rev2, content_hash: 'c'.repeat(64) })] }), rev2);
});

test('rejects multiple revisions for one source in an execution instead of collapsing them', () => {
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row(), row({ code_source_revision: rev2, content_hash: 'c'.repeat(64) })] }), /PACKET_SOURCE_REVISION_AMBIGUOUS/);
});

test('does not accept content hash as a substitute for source revision', () => {
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row({ code_source_revision: null })] }), /PACKET_SOURCE_REVISION_INVALID/);
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row({ content_hash: 'd'.repeat(64) })] }), /PACKET_SOURCE_CONTENT_DIGEST_MISMATCH/);
});

test('rejects missing, sentinel, workspace-mismatched, and cross-execution identity', () => {
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, workspaceRevision: 'latest', rows: [row()] }), /PACKET_SOURCE_SCOPE_REQUIRED/);
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row({ code_source_revision: 'unknown' })] }), /PACKET_SOURCE_REVISION_INVALID/);
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row({ workspace_revision: `sha256:${'d'.repeat(64)}` })] }), /PACKET_SOURCE_WORKSPACE_MISMATCH/);
  assert.throws(() => resolvePacketSourceRevisionV1({ ...scope, rows: [row({ execution_id: 'exec-other' })] }), /PACKET_SOURCE_EXECUTION_MISMATCH/);
});

test('preserves an exact bounded source-binding revision and rejects workspace or digest substitution', () => {
  const binding = { sourceRef: scope.sourceRef, sourceRevision: rev1, workspaceRevision: scope.workspaceRevision,
    contentDigest: 'b'.repeat(64), bindingChecksum: `sha256:${'e'.repeat(64)}` };
  assert.equal(resolveBoundedPacketSourceRevisionV1({ sourceRef: scope.sourceRef, workspaceRevision: scope.workspaceRevision, rows: [binding, { ...binding }] }), rev1);
  assert.throws(() => resolveBoundedPacketSourceRevisionV1({ sourceRef: scope.sourceRef, workspaceRevision: `sha256:${'d'.repeat(64)}`, rows: [binding] }), /PACKET_SOURCE_WORKSPACE_MISMATCH/);
  assert.throws(() => resolveBoundedPacketSourceRevisionV1({ sourceRef: scope.sourceRef, workspaceRevision: scope.workspaceRevision, rows: [{ ...binding, contentDigest: 'c'.repeat(64) }] }), /PACKET_SOURCE_CONTENT_DIGEST_MISMATCH/);
});
test('validates two exact physical siblings and refuses a different row or binding before admission', async () => {
  const sourceBytes = Buffer.from('first section\nsecond section\n');
  const sourceRevision = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const sourceRef = 'docs/fabric.md';
  const workspaceRevision = `sha256:${'a'.repeat(64)}`;
  const workspaceId = 'workspace';
  const binding = {
    canonical_source_ref: sourceRef, workspace_revision: workspaceRevision, source_revision: sourceRevision,
    content_digest: sourceRevision.slice(7), binding_checksum: 'b'.repeat(64),
    producer_revision: 'source-binding:v1', byte_length: sourceBytes.length, repo_id: 'repo',
  };
  const candidates = [1, 2].map(index => ({
    chunk_row_id: `11111111-1111-1111-1111-11111111111${index}`,
    canonical_chunk_id: `fullrepo:${sourceRef}:${index}`,
    workspace_id: workspaceId, source_ref: sourceRef, workspace_revision: workspaceRevision,
    source_revision: sourceRevision, binding_checksum: binding.binding_checksum,
  }));
  const rows = candidates.map((candidate, index) => ({
    id: candidate.chunk_row_id, chunk_id: candidate.canonical_chunk_id,
    source_ref: sourceRef, source_revision: sourceRevision, workspace_revision: workspaceRevision,
    repo_id: null, content: ['first section', 'second section'][index],
    lineage_binding_checksum: binding.binding_checksum, lineage_producer_revision: binding.producer_revision,
  }));
  let currentRows = rows;
  const db = { query: async (sql) => ({ rows: sql.includes('workspace_source_bindings') ? [binding] : currentRows }) };
  const input = { sourceRef, sourceRevision, workspaceRevision, workspaceId, sourceBytes, candidates };
  const qualified = await verifyPacketRegistrationLineageV1(db, input);
  assert.deepEqual(qualified.members.map(member => member.canonicalChunkId), candidates.map(row => row.canonical_chunk_id));
  assert.equal(qualified.bindingChecksum, binding.binding_checksum);
  await assert.rejects(verifyPacketRegistrationLineageV1(db, {
    ...input, candidates: [{ ...candidates[0], binding_checksum: '0'.repeat(64) }, candidates[1]],
  }), /PACKET_SOURCE_BINDING_READBACK_MISMATCH/);
  currentRows = [{ ...rows[0], workspace_revision: `sha256:${'0'.repeat(64)}` }, rows[1]];
  await assert.rejects(verifyPacketRegistrationLineageV1(db, input), /PACKET_CHUNK_PHYSICAL_BINDING_MISMATCH/);
});
