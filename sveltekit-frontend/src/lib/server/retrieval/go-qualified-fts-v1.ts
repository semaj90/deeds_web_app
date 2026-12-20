import { createHash } from 'node:crypto';

const digest = /^sha256:[a-f0-9]{64}$/;
// The lineage writer stores its checksum as bare SHA-256 hex.
const lineageDigest = /^(?:sha256:)?[a-f0-9]{64}$/;

export interface QualifiedFtsScopeV1 {
  workspaceRevision: string;
  sourceRevisionByRef: Readonly<Record<string, string>>;
  scorer?: 'PG_TS_RANK_CD' | 'PARADEDB_BM25';
}

export function qualifiedFtsRequestV1(query: string, limit: number, scope: QualifiedFtsScopeV1) {
  const refs = Object.keys(scope.sourceRevisionByRef);
  if (!digest.test(scope.workspaceRevision) || !refs.length || refs.length > 768 ||
      refs.some(ref => !ref || ref.trim() !== ref || !digest.test(scope.sourceRevisionByRef[ref]))) {
    throw new Error('QUALIFIED_FTS_SCOPE_INVALID');
  }
  return { query, limit, qualified_only: true, scorer: scope.scorer ?? 'PG_TS_RANK_CD', workspace_revision: scope.workspaceRevision,
    allowed_source_refs: refs, source_revision_by_ref: scope.sourceRevisionByRef };
}

export function qualifyGoFtsResponseV1(data: Record<string, unknown>, scope: QualifiedFtsScopeV1, query?: string) {
  if (query !== undefined) {
    const expected = 'sha256:' + createHash('sha256').update(query.trim(), 'utf8').digest('hex');
    if (data.query_checksum !== expected) throw new Error('QUALIFIED_FTS_QUERY_MISMATCH');
  }
  const capability = data.capability && typeof data.capability === 'object'
    ? data.capability as Record<string, unknown> : null;
  if (scope.scorer === 'PARADEDB_BM25' && (
    capability?.trueBm25 !== true || capability.operation !== 'BM25_SEARCH' ||
    capability.capabilityId !== 'go-retrieval:postgres-bm25:v1' ||
    capability.scoreType !== 'PARADEDB_BM25' || data.scorer_revision !== 'pg-search-bm25-v1'
  )) throw new Error('QUALIFIED_BM25_CAPABILITY_UNPROVEN');
  if (data.qualified_only !== true || data.qualified_workspace_revision !== scope.workspaceRevision ||
      data.lane !== (scope.scorer === 'PARADEDB_BM25' ? 'postgres_bm25' : 'postgres_fts') ||
      (scope.scorer === 'PARADEDB_BM25' && data.score_type !== 'PARADEDB_BM25') || !Array.isArray(data.results)) {
    throw new Error('QUALIFIED_FTS_CONTRACT_UNSUPPORTED');
  }
  if (!data.results.length) return [];
  if (data.identity_status !== 'PASS') throw new Error('QUALIFIED_FTS_IDENTITY_REJECTED');
  const seen = new Set<string>();
  return data.results.map((row: Record<string, unknown>) => {
    if (!row || typeof row !== 'object') throw new Error('QUALIFIED_FTS_IDENTITY_REJECTED');
    const ref = typeof row.source_ref === 'string' ? row.source_ref : '';
    const key = typeof row.packet_key === 'string' ? row.packet_key : '';
    const chunkKey = JSON.stringify([key, row.canonical_chunk_id]);
    if (row.identity_status !== 'PASS' || (scope.scorer === 'PARADEDB_BM25' && row.score_type !== 'PARADEDB_BM25') || !key || seen.has(chunkKey) ||
        !Object.hasOwn(scope.sourceRevisionByRef, ref) || row.source_revision !== scope.sourceRevisionByRef[ref] ||
        row.workspace_revision !== scope.workspaceRevision || typeof row.content_hash !== 'string' || !digest.test(row.content_hash) ||
        row.content_hash_recipe !== 'fullrepo-source-ordinal-content-sha256-v1' ||
        typeof row.canonical_chunk_id !== 'string' || !row.canonical_chunk_id ||
        typeof row.lineage_binding_checksum !== 'string' || !lineageDigest.test(row.lineage_binding_checksum) ||
        typeof row.lineage_producer_revision !== 'string' || !row.lineage_producer_revision ||
        typeof row.score !== 'number' || !Number.isFinite(row.score)) {
      throw new Error('QUALIFIED_FTS_IDENTITY_REJECTED');
    }
    seen.add(chunkKey);
    return row;
  });
}
