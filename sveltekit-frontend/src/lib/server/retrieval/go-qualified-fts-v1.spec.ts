import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { qualifiedFtsRequestV1, qualifyGoFtsResponseV1 } from './go-qualified-fts-v1.js';

const hash = `sha256:${'a'.repeat(64)}`;
const other = `sha256:${'b'.repeat(64)}`;
const scope = { workspaceRevision: hash, sourceRevisionByRef: { 'src/a': other } };
const row = { id: 'chunk', packet_key: 'packet', canonical_chunk_id: 'chunk-id', source_ref: 'src/a',
  workspace_revision: hash, source_revision: other, content_hash: hash, lineage_binding_checksum: hash,
  content_hash_recipe: 'fullrepo-source-ordinal-content-sha256-v1',
  lineage_producer_revision: 'producer-v1', identity_status: 'PASS', score: 0.4 };
const response = { qualified_only: true, qualified_workspace_revision: hash, lane: 'postgres_fts',
  identity_status: 'PASS', results: [row] };

describe('qualified Go FTS', () => {
  it('binds qualified results to the requested query', () => {
    const query_checksum = 'sha256:' + createHash('sha256').update('PostgreSQL').digest('hex');
    expect(qualifyGoFtsResponseV1({ ...response, query_checksum }, scope, ' PostgreSQL ')).toEqual([row]);
    expect(() => qualifyGoFtsResponseV1({ ...response, query_checksum }, scope, 'other')).toThrow('QUALIFIED_FTS_QUERY_MISMATCH');
    expect(() => qualifyGoFtsResponseV1(response, scope, 'PostgreSQL')).toThrow('QUALIFIED_FTS_QUERY_MISMATCH');
  });
  it('sends exact source scope and accepts bound results', () => {
    expect(qualifiedFtsRequestV1('test', 10, scope)).toMatchObject({ qualified_only: true,
      allowed_source_refs: ['src/a'], source_revision_by_ref: scope.sourceRevisionByRef });
    expect(qualifyGoFtsResponseV1(response, scope)).toEqual([row]);
  });
  it('rejects incomplete scope and old server responses', () => {
    expect(() => qualifiedFtsRequestV1('test', 10, { ...scope, sourceRevisionByRef: {} })).toThrow();
    expect(() => qualifyGoFtsResponseV1({ results: [] }, scope)).toThrow();
    expect(() => qualifyGoFtsResponseV1({ ...response, qualified_workspace_revision: other }, scope)).toThrow();
  });
  it('rejects stale, unauthorized, duplicate and unproven rows', () => {
    for (const bad of [{ source_ref: 'src/b' }, { source_revision: hash }, { workspace_revision: other },
      { identity_status: 'REVIEW_REQUIRED' }, { lineage_binding_checksum: '' }, { score: NaN }]) {
      expect(() => qualifyGoFtsResponseV1({ ...response, results: [{ ...row, ...bad }] }, scope)).toThrow();
    }
    expect(() => qualifyGoFtsResponseV1({ ...response, results: [row, row] }, scope)).toThrow();
  });
  it('requires the actual ParadeDB scorer and lane for BM25', () => {
    const bm25 = { ...scope, scorer: 'PARADEDB_BM25' as const };
    expect(qualifiedFtsRequestV1('test', 10, bm25).scorer).toBe('PARADEDB_BM25');
    expect(() => qualifyGoFtsResponseV1(response, bm25)).toThrow();
    expect(() => qualifyGoFtsResponseV1({ ...response, lane: 'postgres_bm25', score_type: 'PARADEDB_BM25' }, bm25)).toThrow();
    const scored = { ...row, score_type: 'PARADEDB_BM25' };
    const proven = { ...response, lane: 'postgres_bm25', score_type: 'PARADEDB_BM25', scorer_revision: 'pg-search-bm25-v1',
      capability: { trueBm25: true, operation: 'BM25_SEARCH', capabilityId: 'go-retrieval:postgres-bm25:v1', scoreType: 'PARADEDB_BM25' }, results: [scored] };
    expect(qualifyGoFtsResponseV1(proven, bm25)).toEqual([scored]);
    for (const capability of [undefined, { ...proven.capability, trueBm25: false },
      { ...proven.capability, operation: 'POSTGRES_FTS_SEARCH' }, { ...proven.capability, scoreType: 'PG_TS_RANK_CD' }]) {
      expect(() => qualifyGoFtsResponseV1({ ...proven, capability }, bm25)).toThrow('QUALIFIED_BM25_CAPABILITY_UNPROVEN');
    }
    expect(() => qualifyGoFtsResponseV1({ ...proven, scorer_revision: 'legacy' }, bm25)).toThrow();
  });
  it('accepts distinct chunks in one packet and the stored bare lineage digest', () => {
    const first = { ...row, lineage_binding_checksum: 'c'.repeat(64) };
    const second = { ...first, id: 'chunk-2', canonical_chunk_id: 'chunk-id-2' };
    expect(qualifyGoFtsResponseV1({ ...response, results: [first, second] }, scope)).toEqual([first, second]);
    expect(() => qualifyGoFtsResponseV1({ ...response, results: [first, first] }, scope)).toThrow();
  });
});
