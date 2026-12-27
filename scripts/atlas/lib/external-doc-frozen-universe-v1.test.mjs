import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  isQualifiedExternalDocChunkEvidenceRevisionV1,
  isQualifiedExternalDocPageEvidenceRevisionV1,
  readExternalDocFrozenUniverseV1,
} from './external-doc-frozen-universe-v1.mjs';

const hash = value => 'sha256:' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(entries) {
  const ordinals = entries.map(({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision,
    chunkDigest, startByte, endByte }) => ({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision,
    chunkDigest, startByte, endByte }));
  const body = { schema: 'atlas.external-doc-ordinal-universe.v1', entries, ordinalMapSha256: hash(ordinals) };
  return { ...body, checksum: hash(body) };
}
test('validates frozen checksums, ordinal order and unique chunk identity', () => {
  const row = { ordinal: 0, chunkId: 'c', pageId: 'p', chunkEvidenceRevision: 'e', pageEvidenceRevision: 's',
    chunkDigest: 'd', startByte: 0, endByte: 2 };
  const valid = fixture([row]);
  assert.equal(readExternalDocFrozenUniverseV1(Buffer.from(JSON.stringify(valid))).byChunk.get('c').ordinal, 0);
  assert.throws(() => readExternalDocFrozenUniverseV1(Buffer.from(JSON.stringify({ ...valid, entries: [] }))), /CHECKSUM/);
  for (const entries of [[{ ...row, ordinal: 2 }], [row, { ...row, ordinal: 1 }]]) {
    assert.throws(() => readExternalDocFrozenUniverseV1(Buffer.from(JSON.stringify(fixture(entries)))), /ORDINAL_MAP/);
  }
});

test('accepts PG18 PDF page revisions only when their digest matches the page checksum', () => {
  const digest = 'a'.repeat(64);
  assert.equal(isQualifiedExternalDocPageEvidenceRevisionV1(`pg18-pdf-wave48-v1:page:${digest}`, `sha256:${digest}`), true);
  assert.equal(isQualifiedExternalDocPageEvidenceRevisionV1(`pg18-pdf-wave48-v1:page:${digest}`, `sha256:${'b'.repeat(64)}`), false);
  assert.equal(isQualifiedExternalDocPageEvidenceRevisionV1(`pg18-pdf-wave48-v1:page:${digest}`, null), false);
});

test('accepts PG18 PDF chunk revisions only when they bind the exact chunk identity', () => {
  const digest = 'c'.repeat(64);
  const chunkId = `pg18-pdf-wave48-v1:${digest}`;
  assert.equal(isQualifiedExternalDocChunkEvidenceRevisionV1(`pg18-pdf-wave48-v1:chunk:${digest}`, chunkId), true);
  assert.equal(isQualifiedExternalDocChunkEvidenceRevisionV1(`pg18-pdf-wave48-v1:chunk:${'d'.repeat(64)}`, chunkId), false);
  assert.equal(isQualifiedExternalDocChunkEvidenceRevisionV1(`pg18-pdf-wave48-v1:chunk:${digest}`, 'other:chunk'), false);
});

test('keeps checksum-style page and chunk evidence revisions supported', () => {
  const digest = `sha256:${'e'.repeat(64)}`;
  assert.equal(isQualifiedExternalDocPageEvidenceRevisionV1(digest, null), true);
  assert.equal(isQualifiedExternalDocChunkEvidenceRevisionV1(digest, null), true);
  assert.equal(isQualifiedExternalDocPageEvidenceRevisionV1('page-v1:unknown', null), false);
  assert.equal(isQualifiedExternalDocChunkEvidenceRevisionV1('chunk-v1:unknown', null), false);
});
