// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({
	pool: { query: (...args: unknown[]) => queryMock(...args) },
	withCanonicalReadOnlyQueryBudget: async (_ms: number, op: () => Promise<unknown>) => op()
}));

import { GET } from './+server.js';

describe('/api/reconstruction/catalog-search', () => {
	it('merges all 5 catalog owners when q is empty', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?limit=50');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			ok: boolean;
			total: number;
			countsByKind: Record<string, number>;
			hits: unknown[];
		};
		expect(body.ok).toBe(true);
		expect(body.countsByKind.ontology).toBeGreaterThanOrEqual(500);
		expect(body.countsByKind.environment).toBe(6);
		expect(body.countsByKind.parametric_primitive).toBe(10);
		expect(body.countsByKind.blueprint).toBe(3);
		expect(body.countsByKind.authoring_primitive).toBe(8);
		expect(body.countsByKind.shader).toBeGreaterThanOrEqual(10);
		expect(body.hits).toHaveLength(50);
	});

	it('ranks exact matches across parametric primitives, shaders, and pa:* ontology', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?q=icosphere');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		const body = (await res.json()) as { ok: boolean; hits: Array<{ id: string; kind: string }> };
		expect(body.ok).toBe(true);
		expect(body.hits[0]?.id).toBe('primitive-recipe:icosphere_low');

		const shaderUrl = new URL('http://localhost/api/reconstruction/catalog-search?q=retro-n64');
		const shaderRes = await GET({ url: shaderUrl } as Parameters<typeof GET>[0]);
		const shaderBody = (await shaderRes.json()) as { ok: boolean; hits: Array<{ id: string }> };
		expect(shaderBody.hits.some((h) => h.id === 'shader:retro-n64')).toBe(true);
	});

	it('supports ?source=pg against mocked PG18 rows', async () => {
		queryMock
			.mockResolvedValueOnce({
				rows: [{ slug: 'arch_ring', category: 'hull', baseShape: 'arch', uvStrategy: 'cylindrical_strip', description: 'Arch segment' }]
			})
			.mockResolvedValueOnce({
				rows: [{ name: 'sedan_140t', domain: 'car', worldEnvId: 'gas_station', estimatedTris: 136, triBudget: 140, tags: ['sedan'] }]
			});
		const url = new URL('http://localhost/api/reconstruction/catalog-search?source=pg&q=arch');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { hits: Array<{ id: string; source: string }> };
		expect(body.hits.some((h) => h.id === 'primitive-recipe:arch_ring' && h.source === 'pg18')).toBe(true);
	});
});
