import { describe, expect, it } from 'vitest';
import {
	buildRetroWorldFixture128V1,
	castDdaRayV1,
	estimateRetroWorldBudgetV1,
	makeMode7CameraMatrixV1,
	mode7TransformPointV1,
	traverseBspNearToFarV1,
} from './retro-world-fixture-v1.js';

describe('retro-world-fixture-v1', () => {
	it('builds a deterministic 128x128 tile map with 4 BSP sectors within the 1 MiB CHR3D budget', () => {
		const fixture = buildRetroWorldFixture128V1();
		expect(fixture.tileSide).toBe(128);
		expect(fixture.tiles.length).toBe(16_384);
		expect(fixture.bspNodes.length).toBe(3);

		const budget = estimateRetroWorldBudgetV1(fixture);
		expect(budget.tileBankBytes).toBe(8_192);
		expect(budget.tileMapBytes).toBe(32_768);
		expect(budget.bspNodeBytes).toBe(48);
		expect(budget.withinHardLimit).toBe(true);
		expect(budget.withinSoftTarget).toBe(true);
	});

	it('traverses BSP sectors strictly near-to-far for each quadrant', () => {
		const { bspNodes } = buildRetroWorldFixture128V1();
		expect(traverseBspNearToFarV1(bspNodes, 10, 10)).toEqual([0, 1, 2, 3]);
		expect(traverseBspNearToFarV1(bspNodes, 100, 10)).toEqual([1, 0, 3, 2]);
		expect(traverseBspNearToFarV1(bspNodes, 10, 100)).toEqual([2, 3, 0, 1]);
		expect(traverseBspNearToFarV1(bspNodes, 100, 100)).toEqual([3, 2, 1, 0]);
		expect(() => traverseBspNearToFarV1(bspNodes, Number.NaN, 10)).toThrow('BSP_CAMERA_NON_FINITE');
	});

	it('applies Mode 7 affine rotation/scale and guards non-finite inputs', () => {
		const m = makeMode7CameraMatrixV1(0, 2, 10, 20);
		expect(mode7TransformPointV1(m, 3, 4)).toEqual([16, 28]);
		expect(() => mode7TransformPointV1(m, Number.POSITIVE_INFINITY, 0)).toThrow('MODE7_NON_FINITE_INPUT');
		expect(() => makeMode7CameraMatrixV1(0, 0, 0, 0)).toThrow('MODE7_INVALID_SCALE');
	});

	it('hits outer and divider walls deterministically via DDA raycasting', () => {
		const fixture = buildRetroWorldFixture128V1();
		// From sector 0 center shooting east hits divider wall at x=64
		const dividerHit = castDdaRayV1(fixture, 10.5, 10.5, 1, 0);
		expect(dividerHit.hit).toBe(true);
		expect(dividerHit.cellX).toBe(64);
		expect(dividerHit.tileId).toBe(101);
		expect(dividerHit.side).toBe('x');

		// Shooting east through the doorway portal (z=32) reaches outer wall x=127
		const portalHit = castDdaRayV1(fixture, 10.5, 32.5, 1, 0);
		expect(portalHit.hit).toBe(true);
		expect(portalHit.cellX).toBe(127);
		expect(portalHit.tileId).toBe(100);
	});
});
