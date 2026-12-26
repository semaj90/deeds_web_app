import { describe, expect, it } from 'vitest';
import { buildParentAtlasChrRom8KiB, decodeChrTile8x8 } from '$lib/atlas/chr-glyph-atlas-v1.js';
import { buildMode7FloorPixelsV1, createMode7FloorMaterialV1, mode7FloorAffineV1, mode7FloorTileAtV1 } from './mode7-floor-three-v1.js';
import { transformMode7UvV1 } from './mode7-uv-affine-v1.js';

describe('mode-7 floor (REG-OPT-13)', () => {
	it('draws the digits upright, with glyph tops away from the near edge', () => {
		const pixels = buildMode7FloorPixelsV1();
		const zero = decodeChrTile8x8(buildParentAtlasChrRom8KiB(), 48);
		const colors = [[20, 46, 67], [25, 75, 100], [61, 148, 155], [114, 202, 193]];
		for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
			const y = 31 - (8 + row * 2);
			const at = 4 * (y * 320 + 8 + column * 2);
			expect([...pixels.subarray(at, at + 3)]).toEqual(colors[zero[row * 8 + column]!]);
		}
	});

	it('turns about the centre, zooms and pans', () => {
		expect(transformMode7UvV1(0.5, 0.5, mode7FloorAffineV1({ degrees: 73, zoom: 2, panX: 3 }, 20))).toEqual([expect.closeTo(0.3), expect.closeTo(0)]);
		const [u, v] = transformMode7UvV1(1, 0.5, mode7FloorAffineV1({ degrees: 90, zoom: 1 }, 20));
		expect([u, v]).toEqual([expect.closeTo(0), expect.closeTo(1)]);
		expect(transformMode7UvV1(1, 0.5, mode7FloorAffineV1({ degrees: 0, zoom: 2 }, 20))[0]).toBeCloseTo(0.5);
		expect(() => mode7FloorAffineV1({ degrees: 0, zoom: 0 }, 20)).toThrow('MODE7_FLOOR_SCALE_INVALID');
	});

	it('names the tile under a point, on both sides of the centre', () => {
		const affine = mode7FloorAffineV1({ degrees: 0, zoom: 1 }, 20);
		expect(mode7FloorTileAtV1(0.5 + 1.5 / 20, 0.5 + 0.5 / 20, affine)).toEqual({ column: 1, row: 0, digit: 7 });
		expect(mode7FloorTileAtV1(0.5 - 0.5 / 20, 0.5 + 0.5 / 20, affine)).toEqual({ column: 9, row: 0, digit: 3 });
	});

	it('gives the texture the same matrix as tile picking', () => {
		const floor = createMode7FloorMaterialV1(20);
		const view = { degrees: 25, zoom: 1.5, panX: 2, panY: 1 };
		floor.setView(view);
		const [a, b, tx, c, d, ty] = mode7FloorAffineV1(view, 20);
		expect(floor.material.map!.matrix.elements).toEqual([a, c, 0, b, d, 0, tx, ty, 1]);
		floor.dispose();
	});
});
