// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sidecar = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/langextract-client.js', () => ({ langextractFetch: sidecar }));
vi.mock('$lib/server/embedding/canonical-embed.js', () => ({ tryEmbedCanonical: vi.fn() }));
vi.mock('$lib/server/security/url-validator.js', () => ({ validateExternalUrl: () => ({ valid: true }) }));
vi.mock('$lib/server/security/public-fetch.js', () => ({ fetchPublicUrl: (url: string) => fetch(url) }));

import { extractWebDocument } from './web-crawl.js';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('extractWebDocument', () => {
	const plainFetch = vi.fn(async () => new Response('<title>Plain</title><body>plain text</body>'));
	beforeEach(() => {
		sidecar.mockReset();
		plainFetch.mockClear();
		vi.stubGlobal('fetch', plainFetch);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('parses through /extract/web only, never the text-only /extract route', async () => {
		sidecar.mockResolvedValue(reply({ title: 'Parsed', text: 'real page text' }));
		await expect(extractWebDocument('https://example.com')).resolves.toMatchObject({ source: 'beautifulsoup', text: 'real page text' });
		expect(sidecar.mock.calls.map(([path]) => path)).toEqual(['/extract/web']);
		expect(plainFetch).not.toHaveBeenCalled();
	});

	it('falls back when the parser returns empty text', async () => {
		sidecar.mockResolvedValue(reply({ title: '', text: '  ' }));
		await expect(extractWebDocument('https://example.com')).resolves.toMatchObject({ source: 'fallback', title: 'Plain' });
	});

	it('falls back when the parser is unavailable', async () => {
		sidecar.mockResolvedValue(null);
		await expect(extractWebDocument('https://example.com')).resolves.toMatchObject({ source: 'fallback' });
	});
});
