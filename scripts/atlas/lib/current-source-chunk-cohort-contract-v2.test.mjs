import test from 'node:test';
import assert from 'node:assert/strict';
import { currentSourceChunkCohortViolationsV2 } from './current-source-chunk-cohort-contract-v2.mjs';

const valid = {
  sourceRef: 'src/a.ts', sourceRevision: 'sha256:source', workspaceRevision: 'sha256:workspace',
  sourceContentDigest: 'source', chunkRowId: 'row-1', physicalChunkRowId: 'row-1',
  canonicalChunkId: 'chunk-1', chunkId: 'chunk-1', chunkContentHash: 'chunk-hash', revisionStatus: 'PROVEN',
  packetSourceRef: 'src/a.ts', packetSourceRevision: 'sha256:source', packetWorkspaceRevision: 'sha256:workspace',
  chunkSourceRef: 'src/a.ts', chunkSourceRevision: 'sha256:source', chunkWorkspaceRevision: 'sha256:workspace',
  packetLineageBindingChecksum: 'binding', chunkLineageBindingChecksum: 'binding',
  lineageProducerRevision: 'producer-v1', representationRevision: 'eg2-representation-v1',
};

test('accepts exact source, packet, physical chunk, checksum, and representation identity', () => {
  assert.deepEqual(currentSourceChunkCohortViolationsV2(valid), []);
});

test('rejects a packet from a different workspace even when all bindings use one requested revision', () => {
  assert.deepEqual(currentSourceChunkCohortViolationsV2({ ...valid, packetWorkspaceRevision: 'sha256:old' }),
    ['PACKET_WORKSPACE_BINDING_MISMATCH']);
});

test('rejects a physical chunk from a historical workspace', () => {
  assert.deepEqual(currentSourceChunkCohortViolationsV2({ ...valid, chunkWorkspaceRevision: 'sha256:old' }),
    ['CHUNK_WORKSPACE_BINDING_MISMATCH']);
});

test('rejects mismatched packet and chunk lineage checksums', () => {
  assert.deepEqual(currentSourceChunkCohortViolationsV2({ ...valid, chunkLineageBindingChecksum: 'other' }),
    ['PACKET_CHUNK_BINDING_CHECKSUM_MISMATCH']);
});

test('rejects a missing representation revision instead of treating it as a qualified chunk', () => {
  assert.deepEqual(currentSourceChunkCohortViolationsV2({ ...valid, representationRevision: null }),
    ['CHUNK_REPRESENTATION_BINDING_MISSING']);
});

