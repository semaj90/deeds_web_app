import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  scores: null as Map<string, number> | null,
  fail: false,
}));

vi.mock('$lib/server/graph/couchdb-pagerank.js', () => ({
  getCachedPageRankScores: vi.fn(async () => {
    if (state.fail) throw new Error('REDIS_DOWN');
    return state.scores;
  }),
}));

import { checkAuthorityGraphHealth, getPageRankScore } from './authority-ranking-bridge.js';

describe('authority-ranking-bridge (getCachedPageRankScores owner)', () => {
  beforeEach(() => {
    state.scores = null;
    state.fail = false;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('returns the clamped cached PageRank score when present', async () => {
    state.scores = new Map([
      ['tool:search', 0.82],
      ['tool:over', 1.4],
      ['tool:under', -0.2],
    ]);
    await expect(getPageRankScore('tool:search')).resolves.toBe(0.82);
    await expect(getPageRankScore('tool:over')).resolves.toBe(1);
    await expect(getPageRankScore('tool:under')).resolves.toBe(0);
  });

  it('falls back to neutral 0.5 on cache miss, empty cache, non-finite value, or error', async () => {
    await expect(getPageRankScore('tool:missing')).resolves.toBe(0.5);
    state.scores = new Map([['tool:nan', Number.NaN]]);
    await expect(getPageRankScore('tool:nan')).resolves.toBe(0.5);
    state.fail = true;
    await expect(getPageRankScore('tool:search')).resolves.toBe(0.5);
  });

  it('reports real Redis cache size in checkAuthorityGraphHealth', async () => {
    await expect(checkAuthorityGraphHealth()).resolves.toMatchObject({
      isHealthy: false,
      pageRankCacheHits: 0,
      projectionsActive: false,
    });
    state.scores = new Map([['a.ts', 0.7], ['b.ts', 0.3]]);
    await expect(checkAuthorityGraphHealth()).resolves.toMatchObject({
      isHealthy: true,
      pageRankCacheHits: 2,
      projectionsActive: false,
    });
  });
});
