import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = vi.fn();
vi.mock('$lib/server/db/client', () => ({
	pool: { query: (...args: unknown[]) => mockQuery(...args) },
}));
vi.mock('$lib/server/grpc/embedding-client.js', () => ({
	generateSingleEmbedding: vi.fn().mockResolvedValue(null),
}));
vi.mock('$lib/server/analytics/search-analytics.js', () => ({
	recordSearchQuery: vi.fn(),
}));
vi.mock('$lib/server/env.server.js', () => ({
	ENV: { GO_SEARCH_URL: '' },
}));

describe('/api/library/search ParadeDB BM25 wiring', () => {
	beforeEach(() => {
		mockQuery.mockReset();
	});

	it('buildLegalChunkBm25Query strips operators/quotes and deduplicates terms', async () => {
		const { buildLegalChunkBm25Query } = await import('./+server.js');
		expect(buildLegalChunkBm25Query('hearsay exception!')).toBe('chunk_text:hearsay AND chunk_text:exception');
		expect(buildLegalChunkBm25Query('hearsay "OR" hearsay; --')).toBe('chunk_text:hearsay AND chunk_text:or');
		expect(buildLegalChunkBm25Query('!!!')).toBeNull();
	});

	it('returns 401 with stable empty shape when unauthenticated', async () => {
		const { GET } = await import('./+server.js');
		const res = await GET({
			url: new URL('http://localhost/api/library/search?q=hearsay'),
			locals: {},
		} as never);
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			hits: [],
			results: [],
			total: 0,
			meta: { retrievalMethod: 'not_run', reason: 'unauthorized' },
		});
	});

	it('uses idx_legal_chunks_pgsearch_bm25 on lexical-only queries', async () => {
		mockQuery.mockResolvedValueOnce({
			rowCount: 1,
			rows: [{
				chunk_id: '9d7f6905-1a0d-46ef-9e37-164c7601430f',
				node_id: '11111111-1111-4111-8111-111111111111',
				document_id: '22222222-2222-4222-8222-222222222222',
				title: 'Cal. Evid. Code',
				heading: 'Hearsay',
				citation_label: 'Evid. Code § 1200',
				node_path: 'evid/1200',
				node_type: 'section',
				corpus_type: 'statute',
				source_type: 'official',
				is_official: true,
				official_url: null,
				page_start: 1,
				page_end: 1,
				snippet: 'Hearsay evidence is evidence of a statement...',
				jcode: 'CA',
				jname: 'California',
				score: 21.2,
				match_type: 'bm25',
			}],
		});
		const { GET } = await import('./+server.js');
		const res = await GET({
			url: new URL('http://localhost/api/library/search?q=hearsay+exception'),
			locals: { user: { id: '1' } },
		} as never);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.lexicalMethod).toBe('paradedb_bm25');
		expect(body.meta.retrievalMethod).toBe('paradedb_bm25_legal_chunks');
		expect(body.total).toBe(1);
		expect(String(mockQuery.mock.calls[0]?.[0])).toContain('paradedb.parse($1)');
		expect(mockQuery.mock.calls[0]?.[1]?.[0]).toBe('chunk_text:hearsay AND chunk_text:exception');
	});

	it('falls back cleanly to Postgres FTS if BM25 throws', async () => {
		mockQuery.mockRejectedValueOnce(new Error('operator does not exist: uuid @@@ tsquery'));
		mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
		const { GET } = await import('./+server.js');
		const res = await GET({
			url: new URL('http://localhost/api/library/search?q=hearsay+exception'),
			locals: { user: { id: '1' } },
		} as never);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.lexicalMethod).toBe('postgres_fts_ts_rank');
		expect(body.meta.retrievalMethod).toBe('postgres_fts_ts_rank');
	});
});
