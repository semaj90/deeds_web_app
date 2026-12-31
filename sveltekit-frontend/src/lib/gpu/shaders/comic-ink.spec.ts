// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client.js', () => ({ pool: {}, withCanonicalReadOnlyQueryBudget: vi.fn() }));

import { resolveCatalogWgslFileV1 } from '$lib/reconstruction/catalog-search-view-v1.js';
import { GET } from '../../../routes/api/reconstruction/catalog-search/+server.js';

describe('comic ink shader catalog entry', () => {
	it('is found by the reconstruction catalog search', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?q=comic+ink&kind=shader');
		const body = await (await GET({ url } as Parameters<typeof GET>[0])).json();
		expect(body.hits[0]).toMatchObject({ id: 'shader:comic-ink', kind: 'shader' });
	});

	it('serves the GLSL source with its licence notice', () => {
		const file = resolveCatalogWgslFileV1('shader:comic-ink');
		expect(file?.language).toBe('glsl');
		expect(file?.source).toContain('Copyright (c) 2026 PureMetal Labs');
	});
});
