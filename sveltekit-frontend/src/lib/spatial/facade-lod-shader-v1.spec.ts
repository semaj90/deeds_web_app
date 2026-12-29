// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	FACADE_TOURNAMENT_VARIANTS_V1,
	classifyFacadeLodV1,
	createProceduralFacadeMaterialV1,
	estimateFacadeMemoryComparisonV1
} from './facade-lod-shader-v1.js';
import {
	SHARED_WINDOW_ASSET_META_V1,
	SHARED_WINDOW_TEXTURE_BYTES_V1,
	acquireSharedWindowTextureV1,
	generateBlueGlassWindowRgbaV1,
	getSharedWindowTextureStatsV1
} from './shared-window-asset-v1.js';

describe('facade-lod-shader-v1 & context-scoped shared window asset', () => {
	it('keeps a new handle alive when a disposal listener reacquires the asset', () => {
		const context = {};
		const previous = acquireSharedWindowTextureV1(context);
		let replacement: ReturnType<typeof acquireSharedWindowTextureV1> | undefined;
		previous.texture.addEventListener('dispose', () => {
			replacement = acquireSharedWindowTextureV1(context);
		});
		previous.release();
		previous.release();
		expect(replacement?.texture).not.toBe(previous.texture);
		expect(getSharedWindowTextureStatsV1(context).refCount).toBe(1);
		replacement?.release();
	});
	it('verifies SHARED_WINDOW_ASSET_META_V1 SHA-256 and isolates ref counts per renderer context', () => {
		const rgba = generateBlueGlassWindowRgbaV1();
		const actualSha = createHash('sha256').update(rgba).digest('hex');
		expect(rgba.byteLength).toBe(SHARED_WINDOW_TEXTURE_BYTES_V1);
		expect(actualSha).toBe(SHARED_WINDOW_ASSET_META_V1.sha256);

		const ctxA = { renderer: 'webgl-context-A' };
		const ctxB = { renderer: 'webgl-context-B' };
		const a1 = acquireSharedWindowTextureV1(ctxA);
		const a2 = acquireSharedWindowTextureV1(ctxA);
		const b1 = acquireSharedWindowTextureV1(ctxB);

		// Same GPU handle inside context A, separate GPU handle in context B
		expect(a1.texture).toBe(a2.texture);
		expect(a1.texture).not.toBe(b1.texture);
		expect(getSharedWindowTextureStatsV1(ctxA)).toMatchObject({ live: true, refCount: 2, bytes: 4096 });
		expect(getSharedWindowTextureStatsV1(ctxB)).toMatchObject({ live: true, refCount: 1, bytes: 4096 });

		// Disposing context A does NOT disturb context B; idempotent release prevents underflow
		a1.release();
		a1.release();
		a2.release();
		expect(getSharedWindowTextureStatsV1(ctxA)).toMatchObject({ live: false, refCount: 0, bytes: 0 });
		expect(getSharedWindowTextureStatsV1(ctxB)).toMatchObject({ live: true, refCount: 1, bytes: 4096 });
		b1.release();
		expect(getSharedWindowTextureStatsV1(ctxB)).toMatchObject({ live: false, refCount: 0, bytes: 0 });
	});

	it('classifies hybrid facade LOD tiers with hysteresis and culls off-screen buildings', () => {
		expect(classifyFacadeLodV1(300)).toBe('LOD0');
		expect(classifyFacadeLodV1(80, { prevTier: 'CULLED' })).toBe('LOD1');
		expect(classifyFacadeLodV1(80, { hysteresisRatio: Number.NaN })).toBe('LOD1');
		expect(classifyFacadeLodV1(400)).toBe('LOD0');
		expect(classifyFacadeLodV1(285, { prevTier: 'LOD0' })).toBe('LOD0'); // hysteresis keeps LOD0
		expect(classifyFacadeLodV1(285, { prevTier: 'LOD1' })).toBe('LOD1'); // hysteresis keeps LOD1
		expect(classifyFacadeLodV1(120)).toBe('LOD1');
		expect(classifyFacadeLodV1(40)).toBe('LOD2');
		expect(classifyFacadeLodV1(8)).toBe('LOD3');
		expect(classifyFacadeLodV1(200, { inFrustum: false })).toBe('CULLED');
		expect(classifyFacadeLodV1(0)).toBe('CULLED');
	});

	it('reports exact tournament variants, procedural material flags, and honest packed memory flags', () => {
		expect(FACADE_TOURNAMENT_VARIANTS_V1.map((v) => v.id)).toEqual([
			'A_transparent_doubleside',
			'B_transparent_frontside',
			'C_opaque_frontside',
			'D_alphatest_frontside',
			'E_procedural_facade_4kb',
		'F_chr_bank_128kb',
		'hybrid'
		]);

		const mem = estimateFacadeMemoryComparisonV1(100, 3312, 0.1);
		expect(mem.fp32MatricesBytes).toBe(211968);
		expect(mem.proceduralScaleAttrBytes).toBe(0);
		expect(mem.sharedGlassTextureBytes).toBe(4096);
		expect(mem.packedGpuConsumed).toBe(false);

		const ctx = { test: 'shader' };
		const tex = acquireSharedWindowTextureV1(ctx);
		const mat = createProceduralFacadeMaterialV1(tex.texture, { toonBands: 4, toonEnabled: true });
		expect(mat.transparent).toBe(false);
		expect(mat.depthWrite).toBe(true);
		expect(mat.uniforms.uGlassTex.value).toBe(tex.texture);
		mat.dispose();
		tex.release();
	});
});
