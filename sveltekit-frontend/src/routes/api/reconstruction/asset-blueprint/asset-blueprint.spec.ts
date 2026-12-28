// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET, POST } from './+server.js';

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
		expect(body.primitives).toHaveLength(6);
		expect(body.starters.map((s) => s.name)).toEqual(['oak_tree_ultra_low', 'sedan_140t', 'fox_low_poly']);
		for (const s of body.starters) expect(s.estimatedTris).toBeLessThanOrEqual(s.triBudget);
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
