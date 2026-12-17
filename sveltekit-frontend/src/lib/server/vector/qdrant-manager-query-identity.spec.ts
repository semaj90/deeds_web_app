// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QdrantManager } from './qdrant-manager.js';

const store = vi.hoisted(() => new Map<string, string>());

vi.mock('../redis.js', () => ({
  getRedis: () => ({
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => void store.set(key, value),
  }),
}));

vi.mock('../observability/langfuse.js', () => ({
  traceVectorSearch: vi.fn(async (_c: string, _m: unknown, callback: () => Promise<unknown>) => callback()),
}));

const vec = (value: number) => new Array(768).fill(value).map((v, i) => (i === 0 ? 1 : v));
const caseFilter = (id: string) => ({ must: [{ key: 'case_id', match: { value: id } }] });
const langFilter = (id: string) => ({ must: [{ key: 'language', match: { value: id } }] });
let aliases: Array<{ alias_name: string; collection_name: string }> = [];

function makeManager() {
  const manager = new QdrantManager('http://qdrant-query-identity-test.invalid');
  let call = 0;
  const query = vi.fn(async () => {
    const id = `hit-${++call}`;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { points: [{ id, score: 0.9, payload: {} }] };
  });
  manager.client = { query, getAliases: async () => ({ aliases }) } as any;
  return { manager, query };
}

const dense = (overrides: Record<string, unknown> = {}) => ({
  query: 'same text',
  queryVector: vec(0.01),
  vectorName: 'content' as any,
  collection: 'codebase_chunks_768',
  limit: 5,
  suppressObservability: true,
  ...overrides,
});

describe('dense search Redis cache identity', () => {
  beforeEach(() => {
    store.clear();
    aliases = [];
  });

  it('serves an identical repeat from cache', async () => {
    const { manager, query } = makeManager();
    await manager.denseSearch(dense());
    const second = await manager.denseSearch(dense());
    expect(second.metadata.cached).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['filter', { filter: langFilter('ts') }, { filter: langFilter('go') }],
    ['permission revision', { filter: caseFilter('a'), permissionRevision: 'p1' }, { filter: caseFilter('a'), permissionRevision: 'p2' }],
    ['representation', { representationId: 'eg1' }, { representationId: 'eg2' }],
    ['vector contents', { queryVector: vec(0.01) }, { queryVector: vec(0.02) }],
    ['vector name', { vectorName: 'content' }, { vectorName: 'summary' }],
    ['score threshold', { scoreThreshold: 0.2 }, { scoreThreshold: 0.8 }],
    ['ef search', { efSearch: 64 }, { efSearch: 256 }],
  ])('does not share a cached result across a different %s', async (_label, a, b) => {
    const { manager, query } = makeManager();
    await manager.denseSearch(dense(a));
    const second = await manager.denseSearch(dense(b));
    expect(second.metadata.cached).toBe(false);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('cache admission', () => {
  beforeEach(() => {
    store.clear();
    aliases = [];
  });

  it.each([
    ['case_id', caseFilter('a')],
    ['user_id in object shape', { user_id: 7 }],
    ['tenant_id nested in should', { must: [{ should: [{ key: 'tenant_id', match: { value: 't' } }] }] }],
  ])('never caches a private filter (%s) without a permission revision', async (_label, filter) => {
    const { manager, query } = makeManager();
    await manager.denseSearch(dense({ filter }));
    const second = await manager.denseSearch(dense({ filter }));
    expect(second.metadata.cached).toBe(false);
    expect(query).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(0);
  });

  it('caches a private filter once the caller binds a permission revision', async () => {
    const { manager, query } = makeManager();
    const params = dense({ filter: caseFilter('a'), permissionRevision: 'p1' });
    await manager.denseSearch(params);
    expect((await manager.denseSearch(params)).metadata.cached).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('misses after an alias is repointed to a new physical collection', async () => {
    aliases = [{ alias_name: 'codebase_chunks_768', collection_name: 'gen_1' }];
    const first = makeManager();
    await first.manager.denseSearch(dense());
    aliases = [{ alias_name: 'codebase_chunks_768', collection_name: 'gen_2' }];
    const second = makeManager();
    expect((await second.manager.denseSearch(dense())).metadata.cached).toBe(false);
  });

  it('does not use the shared cache when the physical collection cannot be resolved', async () => {
    const { manager } = makeManager();
    manager.client.getAliases = (async () => { throw new Error('down'); }) as any;
    await manager.denseSearch(dense());
    expect(store.size).toBe(0);
  });
});

describe('in-flight query identity', () => {
  const multi = (vector: unknown, extra: Record<string, unknown> = {}) => ({
    collection: 'codebase_chunks_768',
    queries: [{ vector: vector as number[], vectorName: 'content' }],
    suppressObservability: true,
    ...extra,
  });

  it('shares one execution for identical concurrent requests', async () => {
    const { manager, query } = makeManager();
    await Promise.all([manager.multiQuerySearch(multi(vec(0.01))), manager.multiQuerySearch(multi(vec(0.01)))]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['dense vectors of equal length', multi(vec(0.01)), multi(vec(0.02))],
    ['sparse vectors of equal length', multi({ indices: [1], values: [0.5] }), multi({ indices: [2], values: [0.5] })],
    ['score thresholds', multi(vec(0.01), { scoreThreshold: 0.2 }), multi(vec(0.01), { scoreThreshold: 0.8 })],
  ])('does not share an execution across different %s', async (_label, a, b) => {
    const { manager, query } = makeManager();
    await Promise.all([manager.multiQuerySearch(a), manager.multiQuerySearch(b)]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('does not share a dense execution across different vectors with the same text', async () => {
    const { manager, query } = makeManager();
    store.clear();
    await Promise.all([
      manager.denseSearch(dense({ queryVector: vec(0.01) })),
      manager.denseSearch(dense({ queryVector: vec(0.02) })),
    ]);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('unguarded dense entry points', () => {
  const bad: Array<[string, unknown]> = [
    ['missing', undefined],
    ['empty', []],
    ['non-finite', [0.1, Number.NaN]],
    ['all-zero', [0, 0, 0]],
  ];

  it.each(bad)('search() refuses a %s vector', async (_label, vector) => {
    const { manager, query } = makeManager();
    await expect(manager.search('c', { vector: vector as number[] })).rejects.toThrow('QDRANT_DENSE_QUERY_VECTOR_');
    expect(query).not.toHaveBeenCalled();
  });

  it.each(bad)('sectionFilteredSearch() refuses a %s vector instead of returning a result', async (_label, vector) => {
    const { manager, query } = makeManager();
    await expect(
      manager.sectionFilteredSearch({ query: 'q', queryEmbedding: vector as number[], sectionTypes: ['holding'] }),
    ).rejects.toThrow('QDRANT_DENSE_QUERY_VECTOR_');
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['no branches', []],
    ['a branch with text but no vector', [{ query: 'binding missing' }]],
    ['one good and one empty branch', [{ vector: vec(0.01) }, { vector: [] }]],
    ['a mismatched sparse branch', [{ vector: { indices: [1, 2], values: [0.5] } }]],
  ])('multiQuerySearch() refuses %s', async (_label, queries) => {
    const { manager, query } = makeManager();
    await expect(
      manager.multiQuerySearch({ collection: 'c', queries: queries as any, suppressObservability: true }),
    ).rejects.toThrow(/QDRANT_(DENSE|SPARSE)_QUERY_|QDRANT_PREFETCH_/);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('native BM25 prefetch', () => {
  const bm25 = (text: string) => ({
    collection: 'c',
    queries: [{ text: { text, field: 'code_text' } }],
    suppressObservability: true,
  });

  it('serializes text against the indexed field, with no model key', async () => {
    const { manager, query } = makeManager();
    await manager.multiQuerySearch(bm25('binding missing'));
    expect((query.mock.calls[0] as any[])[1].prefetch).toEqual([
      { limit: 20, query: { text: 'binding missing' }, using: 'code_text' },
    ]);
  });

  it('does not share an execution across different text', async () => {
    const { manager, query } = makeManager();
    await Promise.all([manager.multiQuerySearch(bm25('pagerank')), manager.multiQuerySearch(bm25('authorization'))]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('refuses blank text', async () => {
    const { manager, query } = makeManager();
    await expect(manager.multiQuerySearch(bm25('   '))).rejects.toThrow('QDRANT_PREFETCH_TEXT_INVALID');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('dense error handling', () => {
  const failing = (first: unknown) => {
    const manager = new QdrantManager('http://qdrant-query-identity-test.invalid');
    const query = vi.fn().mockRejectedValueOnce(first).mockResolvedValue({ points: [] });
    manager.client = { query } as any;
    return { manager, query };
  };

  it('surfaces an ordinary Qdrant error without retrying a different query', async () => {
    const { manager, query } = failing(new Error('timeout'));
    await expect(manager.denseSearch(dense({ skipCache: true }))).rejects.toThrow('Qdrant search failed: timeout');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('retries unnamed only for a vector-name error, keeping filter and threshold', async () => {
    const error = Object.assign(new Error('Bad Request'), {
      data: { status: { error: 'Wrong input: Not existing vector name error: content' } },
    });
    const { manager, query } = failing(error);
    await manager.denseSearch(dense({ skipCache: true, scoreThreshold: 0.33, filter: caseFilter('a') }));
    expect(query).toHaveBeenCalledTimes(2);
    const [first, second] = query.mock.calls.map((call: any[]) => call[1]);
    const { using, ...expected } = first;
    expect(using).toBe('content');
    expect(second).toEqual(expected);
  });
});

describe('hyperSearch', () => {
  const ok = { results: [{ id: 'a', score: 1, payload: {} }], metadata: {} };
  const run = (impl: (collection: string) => Promise<unknown>, embedding = vec(0.01)) => {
    const { manager } = makeManager();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    manager.hybridSearch = vi.fn((p: any) => impl(p.collection)) as any;
    return manager.hyperSearch({ query: 'q', queryEmbedding: embedding, collections: ['x', 'y'] });
  };

  it('refuses a failed embedding', async () => {
    await expect(run(async () => ok, [])).rejects.toThrow('QDRANT_DENSE_QUERY_VECTOR_MISSING');
  });
  it('throws when every collection fails', async () => {
    await expect(run(async () => { throw new Error('down'); })).rejects.toThrow('QDRANT_HYPER_SEARCH_ALL_COLLECTIONS_FAILED');
  });
  it('reports the failed collections when only some fail', async () => {
    const result = await run(async (c) => { if (c === 'y') throw new Error('down'); return ok; });
    expect(result.results).toHaveLength(1);
    expect(result.metadata).toMatchObject({ degraded: true, failedCollections: ['y'] });
  });
});

describe('degraded lexical retrieval', () => {
  const setup = (sparse: boolean) => {
    const manager = new QdrantManager('http://qdrant-query-identity-test.invalid');
    const query = vi.fn(async () => ({ points: [{ id: 's1', score: 3, payload: {} }] }));
    const getCollection = vi.fn(async () => ({
      config: { params: {
        vectors: { content: { size: 768, distance: 'Cosine' } },
        sparse_vectors: sparse ? { bm42: {}, sparse: {}, text: {}, bm25: {} } : {},
      } },
    }));
    manager.client = { query, getCollection } as any;
    return { manager, query };
  };

  it('querySparse returns the declared result shape', async () => {
    const { manager } = setup(true);
    const result = await manager.querySparse({ collection: 'c', sparseVector: { indices: [1], values: [0.5] } });
    expect(result.results).toEqual([{ id: 's1', score: 3, payload: {} }]);
    expect(result.metadata.searchType).toBe('sparse');
  });

  it('runs sparse-only and says so when there is no query embedding', async () => {
    const { manager, query } = setup(true);
    const result = await manager.hybridSearch({
      collection: 'c', query: 'projection binding missing', queryEmbedding: [],
      skipCache: true, suppressObservability: true,
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect((query.mock.calls[0] as any[])[1].query).toHaveProperty('indices');
    expect(result.metadata).toMatchObject({ degraded: true, degradedReason: 'DENSE_QUERY_VECTOR_MISSING' });
  });

  it('refuses when there is neither an embedding nor a sparse index', async () => {
    const { manager, query } = setup(false);
    await expect(manager.hybridSearch({
      collection: 'c', query: 'projection binding missing', queryEmbedding: [],
      skipCache: true, suppressObservability: true,
    })).rejects.toThrow('QDRANT_DENSE_QUERY_VECTOR_MISSING');
    expect(query).not.toHaveBeenCalled();
  });
});
