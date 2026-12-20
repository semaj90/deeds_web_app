// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  embed: vi.fn(),
  rgSearch: vi.fn(),
  fetch: vi.fn(),
  pgQuery: vi.fn(),
  resolveWorkspaceAuthority: vi.fn(),
  embedEg2: vi.fn(),
}));

vi.mock('./eg2-codebase-query-v1.js', () => ({
  EG2_CODEBASE_REPRESENTATION_ID: 'semantic_768_eg2_trt_rtx_v1',
  EG2_STORED_MODEL_REVISION: 'eg2-rev',
  embedEg2CodeQueryV1: mocks.embedEg2,
}));

vi.mock('$lib/server/llm/runtime-contract.js', () => { throw new Error('contract not loaded in retrieval'); });
vi.mock('./embedding-service.js', () => ({ embedQueryForLane: mocks.embed }));
vi.mock('$lib/server/search/rg-pool.js', () => ({ getRgPool: () => ({ search: mocks.rgSearch }) }));
vi.mock('$lib/server/search/create-codebase-search-backend.js', () => ({ createCodebaseSearchBackendFromEnv: () => ({ kind: 'qdrant' }) }));
vi.mock('node-fetch', () => ({ default: mocks.fetch }));
vi.mock('./trusted-workspace-authority-v1.js', () => ({
  resolveTrustedWorkspaceAuthorityV1: mocks.resolveWorkspaceAuthority,
}));
vi.mock('$lib/server/db/client', () => ({
  pool: {
    query: (...args: unknown[]) => mocks.pgQuery(...args),
    // The pgvector executor runs BEGIN / SET LOCAL / query / COMMIT on one checked-out client.
    connect: async () => ({ query: (...args: unknown[]) => mocks.pgQuery(...args), release() {} }),
  },
}));
vi.mock('pg', () => ({ Pool: class { query = mocks.pgQuery; end = () => Promise.resolve(); on = () => this; connect = () => Promise.resolve({ query: (...args: unknown[]) => mocks.pgQuery(...args), release() {} }); } }));
vi.mock('./parent-atlas-bridge.js', () => ({
  resolveParentAtlasContext: vi.fn(),
  enrichFilterWithDomainTaxonomy: vi.fn(async (f: unknown) => f),
  batchResolveParentAtlasContext: vi.fn(async () => new Map()),
}));

import { executeUnifiedRetrieval, type RetrievalConfig } from './unified-orchestrator';

const config = {
  qdrant: { host: '127.0.0.1', port: 6333 },
  turbovec: { host: '127.0.0.1', port: 8791 },
  goRetrieval: { host: '127.0.0.1', port: 8100 },
  postgres: { host: '127.0.0.1', port: 5434, user: 'u', password: 'pw', database: 'd' },
  ollamaEmbedding: { host: '127.0.0.1', port: 11434 },
  llamaServer: { host: '127.0.0.1', port: 8090 },
} as unknown as RetrievalConfig;

const okVector = () => ({ vector: new Float32Array(768).fill(0.1), model: 'm', dimension: 768, cached: false, exec_ms: 1 });
const rgHit = { file: 'src/a.ts', line: 3, column: 0, content: 'x', match: 'x' };

beforeEach(() => {
  process.env.ATLAS_LEGACY_EMBEDDING_ENABLED = '1'; // the EG1 paths; the default EG2 path is covered at the end
  process.env.UNIFIED_SEMANTIC_EXECUTOR = 'qdrant'; // these cases exercise the Qdrant executor; the pgvector executor is covered below
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.embed.mockResolvedValue(okVector());
  mocks.rgSearch.mockResolvedValue([rgHit]);
  mocks.resolveWorkspaceAuthority.mockResolvedValue({ status: 'UNAVAILABLE', workspaceRevision: null, reason: 'NO_OPERATOR_PIN', resolverRevision: 'atlas.trusted-workspace-resolver.v1' });
  mocks.pgQuery.mockResolvedValue({ rows: [{ id: 'c1', qdrant_id: 'p1', relative_path: 'src/a.ts', symbol: 'a', kind: 'function' }] });
  mocks.fetch.mockImplementation(async (url: string) => {
    if (String(url).includes('/points/query')) {
      return { ok: true, status: 200, json: async () => ({ result: { points: [{ id: 'p1', score: 0.9, payload: { relative_path: 'src/a.ts', source_ref: 'src/a.ts' } }] } }) };
    }
    return { ok: false, status: 503, json: async () => ({}) };
  });
});

describe('unified orchestrator lane degradation (KERNEL-REAL-02B)', () => {
  it('preserves unqualified query embedding metadata as diagnostic-only result metadata', async () => {
    const executionEvidence = {
      representationId: 'semantic_768',
      representationRevision: null,
      model: 'embeddinggemma:latest',
      executor: 'llama-server',
      endpoint: '/v1/embeddings',
      modelArtifactRevision: 'artifact-r1',
      tokenizerRevision: 'tokenizer-r1',
      inputPolicyRevision: 'input-r1',
      admittedTokenCount: 3,
      inputChecksum: `sha256:${'a'.repeat(64)}`,
      outputChecksum: `sha256:${'b'.repeat(64)}`,
      qualification: 'REPRESENTATION_REVISION_UNQUALIFIED',
    } as const;
    mocks.embed.mockResolvedValue({ ...okVector(), semantic768ExecutionEvidence: executionEvidence });

    const result = await executeUnifiedRetrieval({ query: 'find a' }, config);

    expect(result.queryEmbeddingEvidence).toEqual(executionEvidence);
    expect(result.queryEmbeddingEvidence?.representationRevision).toBeNull();
    expect(result.candidates[0]).not.toHaveProperty('semantic768ExecutionEvidence');
  });

  it('A: semantic + lexical both available -> both participate', async () => {
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes).toEqual({ semantic: { status: 'OK' }, lexical: { status: 'OK' } });
    expect(r.evidence_status).toBe('OK');
    expect(r.stages_completed).toEqual(expect.arrayContaining(['embedding', 'qdrant_search', 'rg_pool_lexical']));
    expect(r.candidates.length).toBeGreaterThan(0);
  });

  it('B: embedding fails -> semantic UNAVAILABLE, lexical survives, no throw, no dense search', async () => {
    mocks.embed.mockRejectedValue(new Error('embedding backend down'));
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes?.semantic).toMatchObject({ status: 'UNAVAILABLE', reason: 'EMBEDDING_FAILED' });
    expect(r.lanes?.lexical).toEqual({ status: 'OK' });
    expect(r.stages_completed).toContain('embedding_unavailable');
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(mocks.fetch.mock.calls.some(([u]) => String(u).includes('/points/query'))).toBe(false);
  });

  it('C: lexical fails -> lexical UNAVAILABLE with a reason, semantic survives', async () => {
    mocks.rgSearch.mockRejectedValue(new Error('rg exited with code 2: bad flag'));
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes?.lexical).toMatchObject({ status: 'UNAVAILABLE', reason: 'RG_EXEC_FAILED' });
    expect(r.lanes?.semantic).toEqual({ status: 'OK' });
    expect(r.stages_completed).toContain('rg_pool_lexical_unavailable');
    expect(r.candidates.length).toBeGreaterThan(0);
  });

  it('D: both lanes unavailable -> typed NO_EVIDENCE, no fabricated candidates', async () => {
    mocks.embed.mockRejectedValue(new Error('down'));
    mocks.rgSearch.mockRejectedValue(new Error('rg binary not found'));
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.evidence_status).toBe('NO_EVIDENCE');
    expect(r.candidates).toEqual([]);
    expect(r.lanes?.lexical).toMatchObject({ status: 'UNAVAILABLE', reason: 'RG_NOT_FOUND' });
  });

  it('a wrong-dimension vector is a contract violation, not an availability failure', async () => {
    mocks.embed.mockResolvedValue({ ...okVector(), vector: new Float32Array(384) });
    await expect(executeUnifiedRetrieval({ query: 'find a' }, config)).rejects.toThrow();
  });
});

describe('unified orchestrator execution mode (KERNEL-REAL-02B, E)', () => {
  it('READ_ONLY: receipt records reads only, every Postgres statement is a SELECT, no Qdrant write endpoint is called', async () => {
    const r = await executeUnifiedRetrieval({ query: 'find a', executionMode: 'READ_ONLY' }, config);
    expect(r.read_only_receipt).toMatchObject({ executionMode: 'READ_ONLY', attemptedWrites: 0, committedWrites: 0 });
    expect(r.read_only_receipt!.entries.map((e) => e.operation)).toEqual(
      expect.arrayContaining(['embedding', 'qdrant_search', 'rg_pool_lexical', 'postgres_join']),
    );
    for (const [sql] of mocks.pgQuery.mock.calls) expect(String(sql).trim().toUpperCase()).toMatch(/^(SELECT|BEGIN READ ONLY|COMMIT|ROLLBACK)/);
    for (const [url] of mocks.fetch.mock.calls) {
      expect(String(url)).not.toMatch(/upsert|\/points(\?|$)|\/payload|\/delete|\/snapshots/);
    }
  });

  it('defaults to READ_ONLY and rejects MUTATING (retrieval has no mutating mode)', async () => {
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.read_only_receipt?.executionMode).toBe('READ_ONLY');
    await expect(executeUnifiedRetrieval({ query: 'find a', executionMode: 'MUTATING' }, config))
      .rejects.toThrow('UNIFIED_RETRIEVAL_HAS_NO_MUTATING_MODE');
  });
});

describe('unified orchestrator pgvector semantic executor (default; Qdrant projection unfinished)', () => {
  const chunk = { id: 'chunk-uuid-1', relative_path: 'src/a.ts', symbol: 'a', kind: 'function', source_ref: 'src/a.ts', source_revision: null, workspace_revision: null, representation_revision: null, cosine: 0.9 };
  const wirePg = (opts: { chunkRows?: unknown[]; packets?: unknown[]; fail?: boolean } = {}) => {
    mocks.pgQuery.mockImplementation(async (sql: string) => {
      if (opts.fail) throw new Error('pg down');
      if (/atlas_packets/.test(sql)) return { rows: opts.packets ?? [{ source_ref: 'src/a.ts', packet_key: 'packet:abc', n: 1 }] };
      if (/<=>/.test(sql)) return { rows: opts.chunkRows ?? [chunk] };
      return { rows: [] };
    });
  };
  beforeEach(() => { delete process.env.UNIFIED_SEMANTIC_EXECUTOR; });

  it('uses Postgres by default: canonical candidateId comes straight from the chunk row, no Qdrant call, executor and caveat reported on the lane', async () => {
    wirePg();
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes?.semantic).toMatchObject({ status: 'OK', executor: 'postgres_pgvector', note: expect.stringMatching(/EXACT_SCAN.*parity unproven/) });
    expect(r.stages_completed).toContain('postgres_pgvector_search');
    expect(mocks.fetch.mock.calls.some((c) => String(c[0]).includes('/points/query'))).toBe(false);
    expect(r.candidates[0].identity).toMatchObject({ candidateId: 'chunk-uuid-1', packetKey: 'packet:abc', sourceRef: 'src/a.ts', identitySource: 'POSTGRES_CANONICAL_V1', qdrantPointId: null });
    expect(r.candidates[0].identity.missingFields).toEqual(['sourceRevision', 'workspaceRevision']); // never invented
    const vectorSql = mocks.pgQuery.mock.calls.map((c) => String(c[0])).filter((q) => /<=>/.test(q));
    expect(vectorSql).toHaveLength(1); // one representation, no cross-recipe merge
    expect(vectorSql[0]).toMatch(/content_embedding_768/);
    expect(vectorSql[0]).not.toMatch(/content_embeddings*<=>/);
  });

  it('prefers the PROVEN packet-chunk lineage bridge: exact packetKey, sourceRevision and evidenceRefs, binding LINEAGE_PROVEN', async () => {
    wirePg({ chunkRows: [{ ...chunk, lineage_packet_key: 'packet:lineage', lineage_source_revision: 'sha256:srcrev', lineage_evidence_refs: ['chunk:c1', 'source:a'] }] });
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.candidates[0].identity).toMatchObject({ packetKey: 'packet:lineage', sourceRevision: 'sha256:srcrev', evidenceRefs: ['chunk:c1', 'source:a'], packetBinding: 'LINEAGE_PROVEN' });
    expect(r.candidates[0].identity.missingFields).toEqual(['workspaceRevision']);
    const vectorSql = mocks.pgQuery.mock.calls.map((c) => String(c[0])).find((q) => /<=>/.test(q))!;
    expect(vectorSql).toMatch(/atlas_packet_chunk_lineage/);
    expect(vectorSql).toMatch(/revision_status = 'PROVEN'/);
  });

  it('attaches workspaceRevision only through an exact binding at the admitted workspace; the query binds the admitted revision as a parameter', async () => {
    const admittedRevision = 'sha256:abababababababababababababababababababababababababababababababab';
    mocks.resolveWorkspaceAuthority.mockResolvedValue({ status: 'TRUSTED', workspaceRevision: admittedRevision, source: 'OPERATOR_PIN', receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT', resolverRevision: 'atlas.trusted-workspace-resolver.v1' });
    wirePg({ chunkRows: [{ ...chunk, lineage_packet_key: 'packet:lineage', lineage_source_revision: 'sha256:srcrev', lineage_evidence_refs: ['chunk:c1'], binding_workspace_revision: admittedRevision, binding_source_revision: 'sha256:srcrev' }] });
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.candidates[0].identity).toMatchObject({ workspaceRevision: admittedRevision, sourceRevision: 'sha256:srcrev', revisionBinding: 'EXACT_BINDING' });
    expect(r.candidates[0].identity.missingFields).toEqual([]);
    const call = mocks.pgQuery.mock.calls.find((c) => /atlas_workspace_source_bindings/.test(String(c[0])))!;
    expect(String(call[0])).toMatch(/b.content_digest = t.file_content_hash/);
    expect(call[1][3]).toBe(admittedRevision);
  });

  it('attaches NO revision when the bridge and the binding disagree on source_revision (conflict, never a pick)', async () => {
    wirePg({ chunkRows: [{ ...chunk, lineage_packet_key: 'packet:lineage', lineage_source_revision: 'sha256:A', binding_workspace_revision: 'sha256:abababababababababababababababababababababababababababababababab', binding_source_revision: 'sha256:B' }] });
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.candidates[0].identity).toMatchObject({ sourceRevision: null, workspaceRevision: null, revisionBinding: 'REVISION_CONFLICT' });
    expect(r.candidates[0].identity.missingFields).toEqual(expect.arrayContaining(['sourceRevision', 'workspaceRevision']));
  });

  it('does not guess a packet_key when a source_ref has several packets', async () => {
    wirePg({ packets: [{ source_ref: 'src/a.ts', packet_key: 'packet:abc', n: 2 }] });
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.candidates[0].identity.packetKey).toBeNull();
    expect(r.candidates[0].identity.missingFields).toContain('packetKey');
  });

  it('only issues SELECTs and fails the lane (not the query) on a database error', async () => {
    wirePg({ fail: true });
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes?.semantic).toMatchObject({ status: 'UNAVAILABLE', reason: 'SEMANTIC_SEARCH_FAILED' });
    wirePg();
    await executeUnifiedRetrieval({ query: 'find a' }, config);
    // Transaction control is allowed (the read path runs BEGIN READ ONLY); data statements must be SELECT/WITH and never DML/DDL.
    for (const [sql] of mocks.pgQuery.mock.calls) { expect(String(sql)).toMatch(/^\s*(BEGIN READ ONLY|SET LOCAL|COMMIT|ROLLBACK|WITH|SELECT)/i); expect(String(sql)).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE)\b/i); }
  });

  it('fails the lane instead of silently dropping a filter it cannot apply', async () => {
    wirePg();
    const r = await executeUnifiedRetrieval({ query: 'find a', filters: { feature_ids: ['f1'] } as never }, config);
    expect(r.lanes?.semantic).toMatchObject({ status: 'UNAVAILABLE', detail: expect.stringMatching(/PGVECTOR_FILTER_UNSUPPORTED:feature_ids/) });
  });
});

describe('unified orchestrator EG2 dense lane (default: legacy embeddings retired)', () => {
  const chunk = { id: 'chunk-uuid-1', relative_path: 'src/a.ts', symbol: 'a', kind: 'function', source_ref: 'src/a.ts', source_revision: null, workspace_revision: null, representation_revision: 'eg2-rev', cosine: 0.9 };
  beforeEach(() => {
    delete process.env.ATLAS_LEGACY_EMBEDDING_ENABLED;
    mocks.embedEg2.mockResolvedValue({ vector: new Float32Array(768).fill(0.1), vectorSha256: 'sha256:test', truncated: false });
    mocks.pgQuery.mockImplementation(async (sql: string) => (/<=>/.test(sql) ? { rows: [chunk] } : { rows: [] }));
  });

  it('searches only EG2 vectors, ignores the qdrant executor setting, and sends the query nowhere else', async () => {
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config); // UNIFIED_SEMANTIC_EXECUTOR=qdrant from the outer beforeEach
    expect(r.lanes?.semantic).toMatchObject({ status: 'OK', executor: 'postgres_pgvector', note: expect.stringMatching(/EG2_PARTIAL_COVERAGE/) });
    const vectorSql = mocks.pgQuery.mock.calls.map((c) => String(c[0])).filter((q) => /<=>/.test(q));
    expect(vectorSql).toHaveLength(1);
    expect(vectorSql[0]).toContain("e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND e.model_revision = 'eg2-rev'");
    expect(vectorSql[0]).not.toContain('content_embedding_768');
    expect(r.eg2QueryEvidence).toEqual({ vectorSha256: 'sha256:test', truncated: false }); // evidence kept, vector not echoed
    expect(mocks.embed).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled(); // no Qdrant and no TurboVec: both hold EG1 vectors
    expect(r.stages_completed).not.toContain('turbovec_prefilter');
  });

  it('a failed EG2 query encoder marks the lane unavailable without falling back to EG1', async () => {
    mocks.embedEg2.mockRejectedValue(new Error('EMBEDDINGGEMMA2_ONNX_8094_HEALTH_HTTP_503'));
    const r = await executeUnifiedRetrieval({ query: 'find a' }, config);
    expect(r.lanes?.semantic).toMatchObject({ status: 'UNAVAILABLE', reason: 'EMBEDDING_FAILED' });
    expect(mocks.embed).not.toHaveBeenCalled();
    expect(mocks.pgQuery.mock.calls.some((c) => /<=>/.test(String(c[0])))).toBe(false);
  });
});
