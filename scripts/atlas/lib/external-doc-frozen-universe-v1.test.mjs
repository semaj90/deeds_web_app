import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readExternalDocFrozenUniverseV1 } from './external-doc-frozen-universe-v1.mjs';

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
