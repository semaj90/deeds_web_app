// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChunkEmbedRequestSchema, ClusterTagRequestSchema, KBSearchRequestSchema } from '../registry.js';

vi.mock('$lib/server/llm/runtime-contract.js', () => ({
	resolveLlamaInferenceTarget: vi.fn().mockRejectedValue(new Error('off')),
}));
vi.mock('$lib/server/langextract-client.js', () => ({ langextractFetch: vi.fn().mockResolvedValue(null) }));

import { crawlDocsHandler } from './crawlDocs.js';
import { langextractBatchHandler } from './langextractBatch.js';

const run_id = 'run-00000001';
const parsers = {
	kb_search: (name: string) => KBSearchRequestSchema.safeParse({ run_id, query: 'q', collections: [name] }),
	cluster_tag: (name: string) => ClusterTagRequestSchema.safeParse({ run_id, collection: name }),
	chunk_embed: (name: string) =>
		ChunkEmbedRequestSchema.safeParse({ run_id, documents: [{ id: 'd', content: 'c' }], storage: { collection: name } }),
};

describe.each(Object.entries(parsers))('%s collection names', (_tool, parse) => {
	it.each(['a/points/delete#', 'a?x=1', 'a#', '../b', '..', 'a b', 'a%2Fb', ''])('refuses %j', (name) => {
		expect(parse(name).success).toBe(false);
	});
	it.each(['codebase_chunks_768_v2', 'legal_docs', 'ace-errors.v1'])('accepts %s', (name) => {
		expect(parse(name).success).toBe(true);
	});
});

describe('tool URL fetches', () => {
	const fetchSpy = vi.fn();
	beforeEach(() => {
		fetchSpy.mockReset();
		vi.stubGlobal('fetch', fetchSpy);
	});
	afterEach(() => vi.unstubAllGlobals());

	// Literal addresses only, so no DNS lookup or network request happens.
	const internal = ['http://127.0.0.1:6333/collections', 'http://10.0.0.5/', 'http://169.254.169.254/', 'http://[::1]/'];

	it.each(internal)('crawl_docs does not request %s', async (url) => {
		const result = await crawlDocsHandler({ run_id, urls: [{ url, depth: 1, follow_links: false, priority: 5 }] });
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(result.data).toMatchObject({ pages_crawled: 0, pages_failed: 1 });
	});

	it.each(internal)('langextract_batch does not request %s', async (url) => {
		await langextractBatchHandler({
			run_id,
			docs: [{ url: 'https://example.com/', text_ref: url }],
			schema: { entities: ['library'], relations: ['imports'] },
		});
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('does not follow a redirect from a public address to an internal one', async () => {
		fetchSpy.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }));
		const result = await crawlDocsHandler({
			run_id,
			urls: [{ url: 'http://93.184.216.34/', depth: 1, follow_links: false, priority: 5 }],
		});
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(result.data).toMatchObject({ pages_failed: 1 });
	});
});
