// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	LEGACY_CHR_BANK_RGBA_BYTES_V1,
	SHARED_WINDOW_TEXTURE_BYTES_V1,
	SHARED_WINDOW_TILE_SIZE_V1,
	acquireSharedWindowTextureV1,
	buildBuildingWindowInstancesV1,
	generateBlueGlassWindowRgbaV1,
	getSharedWindowTextureStatsV1
} from './shared-window-asset-v1.js';

describe('shared-window-asset-v1', () => {
	it('generates a deterministic 4,096 B blue-glass buffer (96.9% smaller than 256×128 CHR RGBA)', () => {
		const bufA = generateBlueGlassWindowRgbaV1();
		const bufB = generateBlueGlassWindowRgbaV1();
		expect(bufA.byteLength).toBe(SHARED_WINDOW_TEXTURE_BYTES_V1);
		expect(SHARED_WINDOW_TEXTURE_BYTES_V1).toBe(4096);
		expect(bufA).toEqual(bufB);
		// Bright diagonal sheen band near center (x=y=15) vs darker corner (31,31)
		const mid = (15 * SHARED_WINDOW_TILE_SIZE_V1 + 15) * 4;
		const corner = (31 * SHARED_WINDOW_TILE_SIZE_V1 + 31) * 4;
		expect(bufA[mid]!).toBeGreaterThan(bufA[corner]!);
		expect(bufA[mid + 3]!).toBeGreaterThan(180);
		expect(getSharedWindowTextureStatsV1().savingsPctVsLegacyChr).toBe(
			Number(((1 - 4096 / LEGACY_CHR_BANK_RGBA_BYTES_V1) * 100).toFixed(1))
		);
	});

	it('ref-counts one singleton THREE.DataTexture shared between vehicles and buildings', () => {
		const car = acquireSharedWindowTextureV1();
		const building = acquireSharedWindowTextureV1();
		expect(car.texture).toBe(building.texture);
		expect(car.byteLength).toBe(4096);
		expect(getSharedWindowTextureStatsV1()).toMatchObject({ live: true, refCount: 2, bytes: 4096 });

		// Idempotent release keeps texture alive until the last consumer releases
		car.release();
		car.release();
		expect(getSharedWindowTextureStatsV1()).toMatchObject({ live: true, refCount: 1, bytes: 4096 });

		building.release();
		expect(getSharedWindowTextureStatsV1()).toMatchObject({ live: false, refCount: 0, bytes: 0 });
	});

	it('places bounded instanced window panes on all 4 vertical faces outside each building box', () => {
		const instances = buildBuildingWindowInstancesV1(
			[{ x: 10, z: -20, width: 8, depth: 6, height: 18, floors: 12 }],
			{ maxRowsPerBuilding: 4, colsPerFace: 2, faceOffsetM: 0.05 }
		);
		expect(instances).toHaveLength(4 * 4 * 2); // 4 faces × 4 capped rows × 2 cols
		for (const inst of instances) {
			expect(inst.y).toBeGreaterThan(0);
			expect(inst.y).toBeLessThan(18);
			const onXFace = Math.abs(Math.abs(inst.x - 10) - 4.05) < 1e-6;
			const onZFace = Math.abs(Math.abs(inst.z + 20) - 3.05) < 1e-6;
			expect(onXFace || onZFace).toBe(true);
			const outwardX = onXFace ? Math.sign(inst.x - 10) : 0;
			const outwardZ = onZFace ? Math.sign(inst.z + 20) : 0;
			expect(Math.sin(inst.rotY) * outwardX + Math.cos(inst.rotY) * outwardZ).toBeCloseTo(1);
		}
	});
});
