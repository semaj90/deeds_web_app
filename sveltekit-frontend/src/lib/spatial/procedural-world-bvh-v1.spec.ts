import { describe, expect, it } from 'vitest';
import {
	buildFlatBvhV1,
	generateRoomMetatileLayoutV1,
	raycastAabbBruteForceV1,
	raycastFlatBvhV1,
	ROOM_TILE_DOOR_V1,
	ROOM_TILE_WALL_V1,
	ROOM_TILE_WINDOW_V1,
	type Aabb3V1,
} from './procedural-world-bvh-v1.js';

describe('procedural-world-bvh-v1', () => {
	it('matches brute-force raycast oracle across a 200-building grid with fewer tests', () => {
		const boxes: Aabb3V1[] = [];
		let id = 0;
		for (let gz = 0; gz < 10; gz++) {
			for (let gx = 0; gx < 20; gx++) {
				boxes.push({
					id: id++,
					minX: gx * 12,
					minY: 0,
					minZ: gz * 12,
					maxX: gx * 12 + 8,
					maxY: 10 + (id % 5) * 4,
					maxZ: gz * 12 + 8,
				});
			}
		}
		const bvh = buildFlatBvhV1(boxes);
		expect(bvh.leafCount).toBe(200);

		let bvhTotalTests = 0;
		let bruteTotalTests = 0;
		for (let r = 0; r < 20; r++) {
			const ray = { ox: -5, oy: 4, oz: r * 6 + 2, dx: 1, dy: 0, dz: 0 };
			const brute = raycastAabbBruteForceV1(boxes, ray);
			const fast = raycastFlatBvhV1(bvh, ray);
			expect(fast?.id ?? -1).toBe(brute?.id ?? -1);
			if (brute && fast) {
				expect(fast.t).toBeCloseTo(brute.t, 6);
				bvhTotalTests += fast.tests;
				bruteTotalTests += brute.tests;
			}
		}
		expect(bvhTotalTests).toBeLessThan(bruteTotalTests);
	});

	it('generates a deterministic 4-bit packed room metatile with door, window, and walls', () => {
		const room = generateRoomMetatileLayoutV1({ width: 8, height: 6, doorX: 3, windowX: 4 });
		expect(room.sourceClass).toBe(0);
		expect(room.canonicalAuthority).toBe(false);
		expect(room.packedBytes).toBe(24);
		expect(room.cells[0]).toBe(ROOM_TILE_WALL_V1);
		expect(room.cells[4]).toBe(ROOM_TILE_WINDOW_V1);
		expect(room.cells[5 * 8 + 3]).toBe(ROOM_TILE_DOOR_V1);
	});
});
