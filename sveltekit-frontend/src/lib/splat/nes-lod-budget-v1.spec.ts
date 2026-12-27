import { describe, expect, it } from 'vitest';
import {
	CACHE_BUDGET_BYTES_V1,
	LOD_TRIANGLES_V1,
	TEXTURE_128_BYTES_V1,
	align256,
	align64,
	packNametableGridV1,
	planNesLodBudgetV1,
} from './nes-lod-budget-v1.js';

describe('nes-lod-budget-v1 (Tripo 3-tier LOD + i7 L1/L2/L3 cache budgets)', () => {
	it('matches exact 128x128 texture, CHR bank, and nametable sizing', () => {
		expect(TEXTURE_128_BYTES_V1['4bpp']).toBe(8192);
		expect(TEXTURE_128_BYTES_V1['8bpp']).toBe(16384);
		expect(TEXTURE_128_BYTES_V1.rgba8).toBe(65536);
		expect(CACHE_BUDGET_BYTES_V1.CHR_BANK_2BPP_BYTES).toBe(4096);
		expect(CACHE_BUDGET_BYTES_V1.NAMETABLE_32X32_BYTES).toBe(1024);
		expect(align64(65)).toBe(128);
		expect(align256(513)).toBe(768);
	});

	it('assigns NEAR / MID / FAR / CULLED tiers by distance', () => {
		const plan = planNesLodBudgetV1([
			{ id: 'desk', distanceMeters: 5 },
			{ id: 'wall', distanceMeters: 30 },
			{ id: 'tower', distanceMeters: 90 },
			{ id: 'horizon', distanceMeters: 250 },
		]);
		const byId = Object.fromEntries(plan.decisions.map((d) => [d.id, d]));
		expect(byId.desk.tier).toBe('NEAR');
		expect(byId.desk.triangles).toBe(LOD_TRIANGLES_V1.NEAR);
		expect(byId.wall.tier).toBe('MID');
		expect(byId.wall.triangles).toBe(LOD_TRIANGLES_V1.MID);
		expect(byId.tower.tier).toBe('FAR');
		expect(byId.tower.triangles).toBe(LOD_TRIANGLES_V1.FAR);
		expect(byId.horizon.tier).toBe('CULLED');
		expect(plan.totals.objectsVisible).toBe(3);
		expect(plan.totals.objectsCulled).toBe(1);
		expect(plan.totals.fitsL2Worker).toBe(true);
	});

	it('demotes farthest objects first to stay strictly inside the L2 worker cap', () => {
		const manyNear = Array.from({ length: 20 }, (_, i) => ({
			id: `prop-${String(i).padStart(2, '0')}`,
			distanceMeters: 2 + i * 0.5,
			textureFormat: '4bpp' as const,
		}));
		const plan = planNesLodBudgetV1(manyNear);
		expect(plan.totals.fitsL2Worker).toBe(true);
		expect(plan.totals.totalBytesAligned64).toBeLessThanOrEqual(CACHE_BUDGET_BYTES_V1.L2_WORKER_SAFE_BYTES);
		expect(plan.totals.demotedCount).toBeGreaterThan(0);
		// Closest props remain NEAR
		expect(plan.decisions[0].tier).toBe('NEAR');
		expect(plan.decisions[0].demotedForBudget).toBe(false);
		// Farthest props are demoted or culled
		expect(plan.decisions[plan.decisions.length - 1].demotedForBudget).toBe(true);
	});

	it('packs nametable tile grids into Uint8Array (<=255) or Uint16Array (>255)', () => {
		const small = packNametableGridV1(2, 2, [0, 11, 59, 255]);
		expect(small.bytesPerCell).toBe(1);
		expect(small.data).toBeInstanceOf(Uint8Array);
		expect(small.data.byteLength).toBe(4);

		const large = packNametableGridV1(2, 2, [0, 100, 300, 512]);
		expect(large.bytesPerCell).toBe(2);
		expect(large.data).toBeInstanceOf(Uint16Array);
		expect(large.data.byteLength).toBe(8);

		expect(() => packNametableGridV1(2, 2, [1, 2, 3])).toThrow(/NAMETABLE_SIZE_MISMATCH/);
	});
});
