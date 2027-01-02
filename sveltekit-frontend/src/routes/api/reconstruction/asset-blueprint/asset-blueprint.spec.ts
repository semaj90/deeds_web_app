// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({
	pool: { query: (...args: unknown[]) => queryMock(...args) },
	withCanonicalReadOnlyQueryBudget: async (_ms: number, op: () => Promise<unknown>) => op()
}));

import { GET, POST } from './+server.js';
import { STARTER_ASSET_BLUEPRINTS_V1 } from '$lib/reconstruction/procedural-asset-factory-v1.js';

describe('/api/reconstruction/asset-blueprint', () => {
	it('GET returns the 6 parametric primitives and 3 starter blueprints', async () => {
		const res = await GET({} as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			ok: boolean;
			primitives: Array<{ slug: string }>;
			starters: Array<{ name: string; estimatedTris: number; triBudget: number }>;
		};
		expect(body.ok).toBe(true);
		expect(body.primitives).toHaveLength(10);
		expect(body.starters.map((s) => s.name)).toEqual(['oak_tree_ultra_low', 'sedan_140t', 'fox_low_poly']);
		for (const s of body.starters) expect(s.estimatedTris).toBeLessThanOrEqual(s.triBudget);
	});

	it('GET ?source=pg executes parameterized read-only query with domain, worldEnvId, and maxTris filters', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [{ slug: 'wheel_disc', baseShape: 'wheel', uvStrategy: 'planar_view' }] })
			.mockResolvedValueOnce({
				rows: [{ name: 'sedan_140t', domain: 'car', worldEnvId: 'gas_station', triBudget: 140, estimatedTris: 136, focalTris: 58, blueprintHash: 'a'.repeat(64) }]
			});
		const url = new URL('http://localhost/api/reconstruction/asset-blueprint?source=pg&worldEnvId=gas_station&domain=car&maxTris=140');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			ok: boolean;
			source: string;
			starters: Array<{ name: string; focalShare: number }>;
		};
		expect(body.ok).toBe(true);
		expect(body.source).toBe('pg');
		expect(body.starters).toHaveLength(1);
		expect(body.starters[0]!.name).toBe('sedan_140t');
		expect(body.starters[0]!.focalShare).toBeCloseTo(58 / 136, 3);
		expect(queryMock).toHaveBeenNthCalledWith(
			2,
			expect.stringContaining('world_env_id = $1 AND domain = $2 AND tri_budget <= $3'),
			['gas_station', 'car', 140]
		);
	});

	it('GET rejects invalid query parameters with 400 and stable JSON shape', async () => {
		const url = new URL('http://localhost/api/reconstruction/asset-blueprint?source=pg&domain=invalid');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { ok: boolean; primitives: unknown[]; starters: unknown[]; source: string };
		expect(body).toMatchObject({ ok: false, source: 'static', primitives: [], starters: [] });
	});

	it('POST compiles starter blueprints and emits LLM prompt + Blender 5 bpy script', async () => {
		const req = new Request('http://localhost/api/reconstruction/asset-blueprint', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ starterName: 'sedan_140t', targetRuntime: 'blender_bpy' })
		});
		const res = await POST({ request: req } as Parameters<typeof POST>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			ok: boolean;
			compiled: { estimatedTris: number; focalShare: number; bsp: { tier: string } };
			prompt: string;
			blenderBpy: string;
			threeJsSnippet: string;
		};
		expect(body.ok).toBe(true);
		expect(body.compiled.estimatedTris).toBe(136);
		expect(body.compiled.bsp.tier).toBe('L1D_FIT');
		expect(body.prompt).toContain('assert total_tris <= 140');
		expect(body.blenderBpy).not.toContain('mat.use_nodes = True');
		expect(body.threeJsSnippet).toContain('ASSET_TRI_BUDGET = 140');
	});

	it('POST carries validated authoring metadata into Blender GLB extras', async () => {
		const blueprint = STARTER_ASSET_BLUEPRINTS_V1.sedan_140t;
		const req = new Request('http://localhost/api/reconstruction/asset-blueprint', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				starterName: 'sedan_140t',
				authoring: {
					schema: 'atlas.scene-asset-authoring.v1',
					paletteId: 'street-day',
					parts: blueprint.parts.map((part) => ({
						partId: part.partId,
						taxonomyId: 'pa:object.vehicle.car',
						primitiveId: part.primitiveSlug,
						parameters: part.boundsSize,
						colorHex: (part.colorHex ?? '#d8d3c6').toLowerCase(),
						materialId: null,
						shaderId: null
					}))
				}
			})
		});
		const res = await POST({ request: req } as Parameters<typeof POST>[0]);
		expect(res.status).toBe(200);
		const body = await res.json() as { ok: boolean; blenderBpy: string };
		expect(body.ok).toBe(true);
		expect(body.blenderBpy).toContain('atlas_scene_asset_authoring_v1');
		expect(body.blenderBpy).toContain('atlas_scene_asset_part_v1');
	});

	it('POST fails closed with 400 on over-budget blueprints', async () => {
		const req = new Request('http://localhost/api/reconstruction/asset-blueprint', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				blueprint: {
					name: 'too_heavy_box',
					domain: 'prop',
					triBudget: 4,
					parts: [{ partId: 'b1', label: 'Box', primitiveSlug: 'deformed_box' }]
				}
			})
		});
		const res = await POST({ request: req } as Parameters<typeof POST>[0]);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { ok: boolean; error: string; compiled: null };
		expect(body.ok).toBe(false);
		expect(body.compiled).toBeNull();
		expect(body.error).toMatch(/ASSET_TRI_BUDGET_EXCEEDED/);
	});
});
