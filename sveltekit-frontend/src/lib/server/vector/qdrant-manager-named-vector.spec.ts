// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { QdrantManager, toQdrantQueryRequest } from './qdrant-manager.js';
import { traceVectorSearch } from '../observability/langfuse.js';

vi.mock('../observability/langfuse.js', () => ({
  traceVectorSearch: vi.fn(async (_collection: string, _metadata: unknown, callback: () => Promise<unknown>) => callback()),
}));

describe('QdrantManager hybridSearch named-vector resolution', () => {
  it('uses the configured summary vector instead of the global content default', async () => {
    const manager = new QdrantManager('http://qdrant-named-vector-test.invalid');
    const query = vi.fn(async () => ({
      points: [{ id: 'summary-1', score: 0.91, payload: { summary: 'test summary' } }],
    }));
    const getCollection = vi.fn(async () => ({
      config: {
        params: {
          vectors: { summary: { size: 768, distance: 'Cosine' } },
          sparse_vectors: {},
        },
      },
    }));

    manager.client = { query, getCollection } as any;

    const result = await manager.hybridSearch({
      collection: 'summary_lenses_768',
      query: 'summary vector contract',
      queryEmbedding: new Array(768).fill(0.01),
      limit: 1,
      skipCache: true,
      suppressObservability: true,
    });
    await manager.hybridSearch({
      collection: 'summary_lenses_768',
      query: 'summary vector contract',
      queryEmbedding: new Array(768).fill(0.01),
      limit: 1,
      skipCache: true,
      suppressObservability: true,
    });

    expect(result.results).toHaveLength(1);
    expect(getCollection.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(query).toHaveBeenCalledTimes(2);
    expect(traceVectorSearch).toHaveBeenCalledWith(
      'summary_lenses_768',
      expect.any(Object),
      expect.any(Function),
      { persist: false },
    );
    expect(query).toHaveBeenCalledWith(
      'summary_lenses_768',
      expect.objectContaining({
        using: 'summary',
        query: new Array(768).fill(0.01),
      }),
    );
    expect(query.mock.calls[0]?.[1]).not.toEqual(expect.objectContaining({ using: 'content' }));
  });
});

describe('QdrantManager dense query vector guard', () => {
  it.each([
    ['missing', undefined],
    ['empty', []],
    ['non-finite', [0.1, Number.NaN]],
  ])('refuses a %s vector before calling Qdrant', async (_label, embedding) => {
    const manager = new QdrantManager('http://qdrant-named-vector-test.invalid');
    const query = vi.fn();
    manager.client = { query } as any;

    await expect(
      manager.findRelatedEvidence('evidence-1', embedding as unknown as number[]),
    ).rejects.toThrow('QDRANT_DENSE_QUERY_VECTOR_MISSING');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('toQdrantQueryRequest', () => {
  const filter = { must: [{ key: 'lang', match: { value: 'ts' } }] };
  it.each([
    ['modern dense', { query: [0.1, 0.2], using: 'content', limit: 5 }],
    ['native BM25 text', { query: { text: 'binding missing' }, using: 'code_text' }],
    ['sparse', { query: { indices: [1, 4], values: [0.5, 0.2] }, using: 'sparse' }],
    ['RRF prefetch', { prefetch: [{ query: [0.1] }], query: { fusion: 'rrf' } }],
    ['DBSF prefetch', { prefetch: [{ query: [0.1] }], query: { fusion: 'dbsf' } }],
    ['filtered', { query: [0.1], filter, limit: 3 }],
  ])('preserves a %s request', (_label, request) => {
    expect(toQdrantQueryRequest(request)).toEqual(request);
  });

  it('converts legacy unnamed and named vectors', () => {
    expect(toQdrantQueryRequest({ vector: [0.1], limit: 2 })).toEqual({ query: [0.1], limit: 2 });
    expect(toQdrantQueryRequest({ vector: { name: 'content', vector: [0.1] }, filter }))
      .toEqual({ query: [0.1], using: 'content', filter });
  });

  it('rejects both forms at once, and neither form', () => {
    expect(() => toQdrantQueryRequest({ vector: [0.1], query: [0.2] })).toThrow('AMBIGUOUS_QDRANT_QUERY_REQUEST');
    expect(() => toQdrantQueryRequest({ limit: 10 })).toThrow('QDRANT_DENSE_QUERY_VECTOR_MISSING');
  });
});
