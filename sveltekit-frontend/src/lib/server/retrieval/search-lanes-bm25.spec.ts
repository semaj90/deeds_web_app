// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }));

vi.mock('../db/client.js', () => ({ db: { execute: executeMock } }));

import { Bm25Lane } from './search-lanes.js';

describe('Bm25Lane PostgreSQL pg_search contract', () => {
  beforeEach(() => executeMock.mockReset());

  it('uses ParadeDB BM25, binds the query, and preserves deterministic rank order', async () => {
    executeMock.mockResolvedValue({ rows: [
      { id: 7, summary: 'best hit', source_ref: 'src/a.ts', bm25_score: 4 },
      { id: 9, summary: 'next hit', source_ref: 'src/b.ts', bm25_score: 2 },
    ] });

    const hits = await new Bm25Lane().search({ queryText: 'QdrantSearchClient', topK: 2 });
    const compiled = new PgDialect().sqlToQuery(executeMock.mock.calls[0][0]);

    expect(compiled.sql).toContain('c.content @@@ $1');
    expect(compiled.sql).toContain('paradedb.score(c.id)::double precision AS bm25_score');
    expect(compiled.sql).toContain('ORDER BY bm25_score DESC, c.id ASC');
    expect(compiled.sql).toContain('FROM codebase_chunk_index legacy_twin');
    expect(compiled.sql).not.toContain('similarity(');
    expect(compiled.sql).not.toContain(' % ');
    expect(compiled.params).toContain('QdrantSearchClient');
    expect(hits.map((hit) => hit.id)).toEqual(['7', '9']);
    expect(hits.map((hit) => hit.rank)).toEqual([0, 1]);
    expect(hits[0]?.score).toBeCloseTo(0.8);
    expect(hits[0]?.metadata).toMatchObject({
      bm25_score: 4,
      score_semantics: 'MONOTONE_BOUNDED_BM25',
    });
    expect(hits[0]?.source).toBe('bm25');
  });

  it('short-circuits empty text without querying PostgreSQL', async () => {
    const hits = await new Bm25Lane().search({ queryText: '  ', topK: 10 });
    expect(hits).toEqual([]);
    expect(executeMock).not.toHaveBeenCalled();
  });
});
