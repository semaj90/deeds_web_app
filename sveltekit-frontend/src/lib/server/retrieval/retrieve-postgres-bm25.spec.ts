// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const { mockPgQuery, mockPgConnect, mockRelease } = vi.hoisted(() => ({
  mockPgQuery: vi.fn(),
  mockPgConnect: vi.fn(),
  mockRelease: vi.fn(),
}));

vi.mock('$lib/server/db/client.js', () => ({
  db: { dialect: { sqlToQuery: (statement: unknown) => new PgDialect().sqlToQuery(statement as never) } },
  pool: { connect: mockPgConnect },
}));

import { retrievePostgresBm25 } from './retrieve-candidates.js';

describe('SearchRuntime PostgreSQL ParadeDB BM25 lane', () => {
  beforeEach(() => {
    mockPgQuery.mockReset();
    mockPgConnect.mockReset();
    mockRelease.mockReset();
    mockPgConnect.mockResolvedValue({ query: mockPgQuery, release: mockRelease });
    mockPgQuery.mockImplementation(async (query: string) => {
      if (query.startsWith('SELECT set_config(')) return { rows: [] };
      if (query.includes('paradedb.score(id)')) {
        return { rows: [{
          id: 'chunk-7',
          source_ref: 'src/retrieval.ts',
          metadata: {
            packet_key: 'packet-7',
            symbol_version_id: 'symbol-v7',
            content_hash: 'a'.repeat(64),
            source_revision: `sha256:${'b'.repeat(64)}`,
            workspace_revision: `sha256:${'c'.repeat(64)}`,
          },
          summary: 'retrieval summary',
          content: 'retrieval source bytes',
          score: 4.25,
        }] };
      }
      return { rows: [] };
    });
  });

  it('executes true pg_search BM25 in a read-only transaction and carries source identity', async () => {
    const candidates = await retrievePostgresBm25('QdrantSearchClient');
    const sqlCall = mockPgQuery.mock.calls.find(([query]) => typeof query === 'string' && query.includes('paradedb.score(id)'));
    expect(sqlCall).toBeDefined();
    expect(sqlCall?.[0]).toContain('paradedb.score(id)::double precision AS score');
    expect(sqlCall?.[0]).toContain('content @@@ $1');
    expect(sqlCall?.[0]).toContain('ORDER BY paradedb.score(id) DESC');
    expect(sqlCall?.[0]).toContain('ORDER BY ranked.score DESC, ranked.id ASC');
    expect(sqlCall?.[1]).toContain('QdrantSearchClient');
    expect(candidates).toMatchObject([{
      score: 4.25,
      scoreSource: 'postgres_bm25',
      retrievalExecutor: 'postgres-pg_search-bm25',
      physicalChunkRowId: 'chunk-7',
      packet_key: 'packet-7',
      symbol_version_id: 'symbol-v7',
      sourceRevision: `sha256:${'b'.repeat(64)}`,
      workspaceRevision: `sha256:${'c'.repeat(64)}`,
    }]);
    expect(mockPgQuery.mock.calls.map(([query]) => query).filter((query) => typeof query === 'string'))
      .toEqual(['BEGIN READ ONLY', "SELECT set_config('statement_timeout', $1, true)", sqlCall?.[0], 'ROLLBACK']);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('does not query PostgreSQL for an empty lexical query', async () => {
    await expect(retrievePostgresBm25('  ')).resolves.toEqual([]);
    expect(mockPgConnect).not.toHaveBeenCalled();
  });
});
