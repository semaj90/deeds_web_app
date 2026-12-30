// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EG2_VERIFIED_8094_MANIFEST_SHA256 = 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996';
const mockQuery = vi.fn();
const mockFetch = vi.fn();
const eg2Executor = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js', () => ({
	EG2_VERIFIED_8094_MANIFEST_SHA256: 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
	createEmbeddingGemma2Onnx8094ExecutorV1: (input: unknown) => eg2Executor(input),
}));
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
		// Off unless a test turns it on: the test setup loads .env, which may have the switch set.
		vi.stubEnv('ATLAS_STATUTE_SEARCH_EG2', '');
		mockQuery.mockReset().mockResolvedValue({ rows: [] });
		mockFetch.mockReset();
	});
	afterEach(() => vi.unstubAllEnvs());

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

	describe('with ATLAS_STATUTE_SEARCH_EG2=1', () => {
		const embedNative768 = vi.fn();
		beforeEach(() => {
			vi.stubEnv('ATLAS_STATUTE_SEARCH_EG2', '1');
			embedNative768.mockReset().mockResolvedValue({ vector: new Float32Array(768).fill(0.1) });
			eg2Executor.mockReset().mockReturnValue({ embedNative768 });
		});
		afterEach(() => vi.unstubAllEnvs());

		it('searches the EG2 table with an EG2 query and never calls the EG1 embedder', async () => {
			const res = await search({ query: 'hearsay exception' });
			expect(await res.json()).toMatchObject({ count: 0, model: 'semantic_768_eg2_trt_rtx_v1' });
			expect(embedNative768).toHaveBeenCalledWith('task: search result | query: hearsay exception');
			expect(eg2Executor.mock.calls[0][0]).toMatchObject({ artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256 });
			expect(mockFetch).not.toHaveBeenCalled();
			expect(String(mockQuery.mock.calls[0][0])).toContain('FROM legal_chunks_eg2_embeddings');
		});

		it('falls back to text search, not to the EG1 column, when the EG2 worker fails', async () => {
			embedNative768.mockRejectedValue(new Error('EMBEDDINGGEMMA2_ONNX_8094_IDENTITY_MISMATCH'));
			const res = await search({ query: 'hearsay exception' });
			expect(await res.json()).toMatchObject({ model: 'text-search-fallback', fallbackReason: 'embedding_unavailable' });
			expect(mockFetch).not.toHaveBeenCalled();
			expect(mockQuery).toHaveBeenCalledOnce();
			expect(String(mockQuery.mock.calls[0][0])).not.toContain('<=>');
		});
	});

	it.each(['0', '1'])('hides repealed text from vector results (EG2 switch %s)', async (flag) => {
		vi.stubEnv('ATLAS_STATUTE_SEARCH_EG2', flag);
		eg2Executor.mockReset().mockReturnValue({ embedNative768: async () => ({ vector: new Float32Array(768).fill(0.1) }) });
		mockFetch.mockResolvedValue(new Response(JSON.stringify({ embedding: Array(768).fill(0.1) })));
		mockQuery.mockResolvedValue({ rows: [
			{ chunk_id: 'old', history: 'Repealed as of January 1, 2020, by its own provisions.' },
			{ chunk_id: 'current', history: null },
		] });
		const res = await search({ query: 'hearsay exception' });
		expect((await res.json()).results.map((r: { chunkId: string }) => r.chunkId)).toEqual(['current']);
		vi.unstubAllEnvs();
	});

	it('hides repealed text from the keyword fallback too', async () => {
		mockFetch.mockRejectedValue(new Error('LEGACY_EMBEDDING_RETIRED'));
		mockQuery.mockResolvedValue({ rows: [
			{ chunk_id: 'old', history: 'Repealed as of January 1, 2020, by its own provisions.' },
			{ chunk_id: 'current', history: null },
		] });
		const body = await (await search({ query: 'hearsay exception', limit: 5 })).json();
		expect(body.model).toBe('text-search-fallback');
		expect(body.results.map((r: { chunkId: string }) => r.chunkId)).toEqual(['current']);
		expect(mockQuery.mock.calls[0][1][1]).toBe(20);
	});

	it('does not touch the EG2 worker while the switch is off', async () => {
		mockFetch.mockResolvedValue(new Response(JSON.stringify({ embedding: Array(768).fill(0.1) })));
		eg2Executor.mockReset();
		await search({ query: 'hearsay exception' });
		expect(eg2Executor).not.toHaveBeenCalled();
		expect(String(mockQuery.mock.calls[0][0])).not.toContain('legal_chunks_eg2_embeddings');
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
