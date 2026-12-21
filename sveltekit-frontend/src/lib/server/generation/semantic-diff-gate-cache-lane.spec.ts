// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('$lib/server/redis.js', () => ({
  getRedis: () => ({
    setex: async (k: string, _t: number, v: string) => void store.set(k, v),
    get: async (k: string) => store.get(k) ?? null,
  }),
}));
vi.mock('$lib/server/ollama.js', () => ({ embedOrChatFetch: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('$lib/server/db/schema-postgres.js', () => ({ atlas_semantic_diffs: {} }));

const vec = (n: number) => Array.from({ length: 768 }, () => n);

describe('summary embedding cache lanes', () => {
  it('keeps EG1 on the legacy key and namespaces EG2', async () => {
    const m = await import('./semantic-diff-gate.js');
    expect(m.summaryEmbeddingCacheKey('h')).toBe('semantic:embedding:h');
    expect(m.summaryEmbeddingCacheKey('h', 'eg2')).toBe('semantic:embedding:eg2:h');
  });

  it('never returns an EG1 vector for an EG2 lookup', async () => {
    const m = await import('./semantic-diff-gate.js');
    await m.cacheSummaryEmbedding('same', vec(1));
    expect(await m.getCachedSummaryEmbedding('same')).toEqual(vec(1));
    expect(await m.getCachedSummaryEmbedding('same', 'eg2')).toBeNull();
    await m.cacheSummaryEmbedding('same', vec(2), 'eg2');
    expect(await m.getCachedSummaryEmbedding('same', 'eg2')).toEqual(vec(2));
    expect(await m.getCachedSummaryEmbedding('same')).toEqual(vec(1));
  });

  it('rejects non-768 vectors on write', async () => {
    const m = await import('./semantic-diff-gate.js');
    await m.cacheSummaryEmbedding('short', [1, 2, 3]);
    expect(await m.getCachedSummaryEmbedding('short')).toBeNull();
  });
});
