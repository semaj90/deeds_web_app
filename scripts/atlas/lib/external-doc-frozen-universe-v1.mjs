import { createHash } from 'node:crypto';

const sha = value => createHash('sha256').update(value).digest('hex');

const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/;
const digestHex = value => String(value ?? '').replace(/^sha256:/, '');

/** Accept the legacy digest contract or the exact PG18 PDF producer binding. */
export function isQualifiedExternalDocPageEvidenceRevisionV1(revision, pageDigest) {
  if (SHA256_REVISION.test(String(revision ?? ''))) return true;
  const digest = digestHex(pageDigest);
  return /^[a-f0-9]{64}$/.test(digest)
    && revision === `pg18-pdf-wave48-v1:page:${digest}`;
}

/** The PG18 PDF chunk revision is producer-qualified to its exact chunk ID. */
export function isQualifiedExternalDocChunkEvidenceRevisionV1(revision, chunkId) {
  if (SHA256_REVISION.test(String(revision ?? ''))) return true;
  const prefix = 'pg18-pdf-wave48-v1:';
  const chunkIdentity = String(chunkId ?? '').startsWith(prefix) ? String(chunkId).slice(prefix.length) : '';
  return /^[a-f0-9]{64}$/.test(chunkIdentity)
    && revision === `${prefix}chunk:${chunkIdentity}`;
}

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
