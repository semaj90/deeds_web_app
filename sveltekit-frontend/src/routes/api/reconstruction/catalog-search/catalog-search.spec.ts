// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({
	pool: { query: (...args: unknown[]) => queryMock(...args) },
	withCanonicalReadOnlyQueryBudget: async (_ms: number, op: () => Promise<unknown>) => op()
}));

import { GET } from './+server.js';

describe('/api/reconstruction/catalog-search', () => {
	it('merges all catalog sources when q is empty', async () => {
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
		expect(body.countsByKind.environment).toBe(10);
		expect(body.countsByKind.parametric_primitive).toBe(10);
		expect(body.countsByKind.blueprint).toBe(3);
		expect(body.countsByKind.authoring_primitive).toBe(10);
		expect(body.countsByKind.shader).toBeGreaterThanOrEqual(10);
		expect(body.countsByKind.texture).toBe(13);
		expect(body.hits).toHaveLength(50);
	});

	it('ranks exact matches across parametric primitives, shaders, and authoring primitives using scoreMatch', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?q=icosphere');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		const body = (await res.json()) as { ok: boolean; hits: Array<{ id: string; kind: string }> };
		expect(body.ok).toBe(true);
		expect(body.hits[0]?.id).toBe('primitive-recipe:icosphere_low');

		const boxUrl = new URL('http://localhost/api/reconstruction/catalog-search?q=box');
		const boxRes = await GET({ url: boxUrl } as Parameters<typeof GET>[0]);
		const boxBody = (await boxRes.json()) as { hits: Array<{ id: string; score: number }> };
		const boxHit = boxBody.hits.find((h) => h.id === 'primitive:box');
		expect(boxHit).toBeDefined();
		expect(boxHit!.score).toBeGreaterThan(4);

		const shaderUrl = new URL('http://localhost/api/reconstruction/catalog-search?q=retro-n64');
		const shaderRes = await GET({ url: shaderUrl } as Parameters<typeof GET>[0]);
		const shaderBody = (await shaderRes.json()) as { ok: boolean; hits: Array<{ id: string }> };
		expect(shaderBody.hits.some((h) => h.id === 'shader:retro-n64')).toBe(true);
	});

	it('narrows hits by ?kind= without changing countsByKind', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?kind=blueprint');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		const body = (await res.json()) as { total: number; countsByKind: Record<string, number>; hits: Array<{ kind: string }> };
		expect(body.total).toBe(3);
		expect(body.hits.map((h) => h.kind)).toEqual(['blueprint', 'blueprint', 'blueprint']);
		expect(body.countsByKind.environment).toBe(10);
	});

	it('finds the ocean LOD recipe under textures', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?q=ocean+lod&kind=texture');
		const response = await GET({ url } as Parameters<typeof GET>[0]);
		const body = await response.json();
		expect(body.ok).toBe(true);
		expect(body.total).toBe(4);
		expect(body.hits.map((h: { id: string }) => h.id)).toEqual([
			'texture:ocean_foam',
			'texture:ocean_mirror',
			'texture:ocean_sparkle',
			'texture:ocean_swell'
		]);
	});

	it('finds the ocean LOD recipe under textures', async () => {
		const url = new URL('http://localhost/api/reconstruction/catalog-search?q=ocean+lod&kind=texture');
		const response = await GET({ url } as Parameters<typeof GET>[0]);
		expect(await response.json()).toMatchObject({
			ok: true,
			total: 1,
			hits: [{
				id: 'texture:ocean_swell',
				kind: 'texture',
				source: 'procedural-material-bank-v1',
				meta: { format: 'CI4', lodSizes: [128, 64, 32, 16], paletteBytes: 64 }
			}]
		});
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

	it('returns HTTP 200 with stable empty JSON shape on internal PG failure', async () => {
		queryMock.mockRejectedValueOnce(new Error('PG_DOWN_SIMULATED'));
		const url = new URL('http://localhost/api/reconstruction/catalog-search?source=pg&q=arch');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean; total: number; countsByKind: Record<string, number>; hits: unknown[]; error: string };
		expect(body).toMatchObject({ ok: false, source: 'pg', total: 0, countsByKind: {}, hits: [] });
		expect(body.error).toContain('PG_DOWN_SIMULATED');
	});
});
