import { createHash } from 'node:crypto';

const digest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

// The caller must also run the existing qualified Go response validator.
export function readPinnedGoBm25ResponseV1(bytes, expectedSha256, expectedQuery) {
  if (!Buffer.isBuffer(bytes) || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) {
    throw new Error('GO_BM25_PIN_INVALID');
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
    throw new Error('GO_BM25_DIGEST_MISMATCH');
  }
  const response = JSON.parse(bytes.toString('utf8'));
  if (typeof expectedQuery === 'string') {
    const checksum = 'sha256:' + createHash('sha256').update(expectedQuery.trim()).digest('hex');
    if (!expectedQuery.trim() || response.query_checksum !== checksum) throw new Error('GO_BM25_QUERY_MISMATCH');
  }
  const first = response.results?.[0];
  if (!first?.source_ref || !digest(first.source_revision) || !digest(first.workspace_revision)) {
    throw new Error('GO_BM25_SCOPE_MISSING');
  }
  const sourceRevisionByRef = Object.create(null);
  for (const row of response.results) {
    if (!row?.source_ref || row.workspace_revision !== first.workspace_revision || !digest(row.source_revision)
      || (sourceRevisionByRef[row.source_ref] && sourceRevisionByRef[row.source_ref] !== row.source_revision)) {
      throw new Error('GO_BM25_SCOPE_CONFLICT');
    }
    sourceRevisionByRef[row.source_ref] = row.source_revision;
  }
  return { response, workspaceRevision: first.workspace_revision, sourceRevisionByRef };
}
