import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qualifyCompilerExternalSourceChunkV1 as qualify } from './compiler-external-source-chunk-v1.mjs';

test('requires source and chunk digest parity and unique span containment', () => {
  const sourceBytes = Buffer.from('const value = 1;');
  const hash = b => createHash('sha256').update(b).digest('hex');
  const sourceRef = 'target.ts';
  const declaration = { sourceSha256: 'sha256:' + hash(sourceBytes), startByte: 0, endByte: 15, kind: 'VariableDeclaration' };
  const chunk = { id: 'id', source_ref: sourceRef, source_revision: declaration.sourceSha256,
    chunk_id: 'fullrepo:target.ts:0', content: sourceBytes.toString() };
  chunk.content_hash = hash(`${sourceRef}:0:${chunk.content}`);
  assert.equal(qualify({ sourceBytes, sourceRef, declaration, chunks: [chunk] }).targetChunkId, 'id');
  assert.equal(qualify({ sourceBytes, sourceRef, declaration, chunks: [chunk, chunk] }).status, 'AMBIGUOUS_CHUNK');
  assert.equal(qualify({ sourceBytes, sourceRef, declaration, chunks: [{ ...chunk, content_hash: 'bad' }] }).status, 'NO_VERIFIED_CHUNK');
  assert.equal(qualify({ sourceBytes: Buffer.from('changed'), sourceRef, declaration, chunks: [chunk] }).status, 'TARGET_SOURCE_UNVERIFIED');
  assert.equal(qualify({ sourceBytes, sourceRef, declaration, chunks: [{ ...chunk, source_revision: 'stale' }] }).status,
    'TARGET_CHUNK_REVISION_STALE');
});
test('retains ordered chunks for a declaration spanning a boundary', () => {
  const sourceBytes = Buffer.from('const value = 1;');
  const hash = b => createHash('sha256').update(b).digest('hex');
  const sourceRef = 'target.ts', source_revision = 'sha256:' + hash(sourceBytes);
  const chunks = ['const value ', '= 1;'].map((content, i) => ({ id: String(i), source_ref: sourceRef,
    source_revision, content, content_hash: hash(content) }));
  const declaration = { sourceSha256: source_revision, startByte: 0, endByte: sourceBytes.length, kind: 'VariableDeclaration' };
  const result = qualify({ sourceBytes, sourceRef, declaration, chunks });
  assert.equal(result.status, 'MULTI_CHUNK_SPAN_PROPOSAL');
  assert.deepEqual(result.targetChunkIds, ['0', '1']);
});
