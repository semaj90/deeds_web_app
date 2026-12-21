import { createHash } from 'node:crypto';

const sha = value => createHash('sha256').update(value).digest('hex');

/** Validate the frozen document population before binding any query observations. */
export function readExternalDocFrozenUniverseV1(bytes) {
  const frozen = JSON.parse(Buffer.from(bytes).toString('utf8'));
  const { checksum, ...body } = frozen;
  if (frozen.schema !== 'atlas.external-doc-ordinal-universe.v1' || !Array.isArray(frozen.entries)
    || checksum !== 'sha256:' + sha(JSON.stringify(body))) throw new Error('FROZEN_DOCUMENT_CHECKSUM_INVALID');
  const ordinals = frozen.entries.map(({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision,
    chunkDigest, startByte, endByte }) => ({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision,
    chunkDigest, startByte, endByte }));
  if (frozen.ordinalMapSha256 !== 'sha256:' + sha(JSON.stringify(ordinals))
    || ordinals.some((row, index) => row.ordinal !== index || typeof row.chunkId !== 'string' || !row.chunkId)
    || new Set(ordinals.map(row => row.chunkId)).size !== ordinals.length) throw new Error('FROZEN_ORDINAL_MAP_INVALID');
  return { checksum, ordinalMapSha256: frozen.ordinalMapSha256,
    byChunk: new Map(frozen.entries.map(row => [row.chunkId, row])) };
}
