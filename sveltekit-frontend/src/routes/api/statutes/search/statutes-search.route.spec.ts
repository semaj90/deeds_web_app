// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = vi.fn();
const mockFetch = vi.fn();
vi.mock('$lib/server/db/client', () => ({ pool: { query: (...args: unknown[]) => mockQuery(...args) } }));
vi.mock('$lib/server/ollama.js', () => ({ embedOrChatFetch: (...args: unknown[]) => mockFetch(...args) }));
vi.mock('$lib/server/analytics/search-analytics.js', () => ({ recordSearchQuery: vi.fn() }));

async function search(body: unknown, user: { id: string } | null = { id: '1' }) {
	const { POST } = await import('./+server.js');
	return POST({
		request: new Request('http://localhost/api/statutes/search', { method: 'POST', body: JSON.stringify(body) }),
		locals: { user },
	} as never);
}

describe('POST /api/statutes/search', () => {
	beforeEach(() => {
		mockQuery.mockReset().mockResolvedValue({ rows: [] });
		mockFetch.mockReset();
	});

	it('uses text search when the query embedding is unavailable', async () => {
		mockFetch.mockRejectedValue(new Error('LEGACY_EMBEDDING_RETIRED'));
		const res = await search({ query: 'hearsay exception' });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ results: [], count: 0, model: 'text-search-fallback', fallbackReason: 'embedding_unavailable' });
		expect(mockQuery).toHaveBeenCalledOnce();
		expect(String(mockQuery.mock.calls[0][0])).not.toContain('<=>');
	});

	it('uses the vector query when the recipe embedding is available', async () => {
		mockFetch.mockResolvedValue(new Response(JSON.stringify({ embedding: Array(768).fill(0.1) })));
		const res = await search({ query: 'hearsay exception' });
		expect(await res.json()).toMatchObject({ count: 0, model: 'embeddinggemma:latest' });
		expect(String(mockQuery.mock.calls[0][0])).toContain('<=>');
	});

	it('returns 503 with the result keys when text search fails too', async () => {
		mockFetch.mockRejectedValue(new Error('offline'));
		mockQuery.mockRejectedValue(new Error('db down'));
		const res = await search({ query: 'hearsay' });
		expect(res.status).toBe(503);
		expect(await res.json()).toMatchObject({ results: [], count: 0 });
	});

	it('rejects unauthenticated and empty requests before any search', async () => {
		expect((await search({ query: 'hearsay' }, null)).status).toBe(401);
		expect((await search({ query: ' ' })).status).toBe(400);
		expect(mockQuery).not.toHaveBeenCalled();
	});
});
