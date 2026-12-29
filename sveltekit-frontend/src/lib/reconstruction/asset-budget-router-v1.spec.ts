// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	byteOffsetToTileCellV1,
	classifyAssetBudgetV1,
	packTileIndexGridV1,
	tileCellToByteRangeV1
} from './asset-budget-router-v1.js';

describe('asset-budget-router-v1', () => {
	it('routes prompts with Naive Bayes to the right asset class, LOD budgets, and decimation ratios', () => {
		const sedan = classifyAssetBudgetV1({ prompt: 'red parked sedan car with blue windshield', rawTris: 12000 });
		expect(sedan.assetClass).toBe('vehicle');
		expect(sedan.probability).toBeGreaterThan(0.5);
		expect(sedan.strategy).toBe('blender_retopo_lod');
		expect(sedan.decimateRatioNear).toBeCloseTo(600 / 12000, 4);
		expect(sedan.decimateRatioMid).toBeCloseTo(220 / 12000, 4);
		expect(sedan.decimateRatioFar).toBeCloseTo(120 / 12000, 4);

		const oak = classifyAssetBudgetV1({ prompt: 'oak tree foliage canopy alpha leaf' });
		expect(oak.assetClass).toBe('foliage');
		expect(oak.alphaCutout).toBe(true);
		expect(oak.texturePx).toBe(32);
		expect(oak.strategy).toBe('parametric_factory');

		const hero = classifyAssetBudgetV1({ prompt: 'detective character figure with helmet', rawTris: 40000 });
		expect(hero.assetClass).toBe('character');
		expect(hero.lodNearTris).toBe(1100);
		expect(hero.lodMidTris).toBe(400);
		expect(hero.lodFarTris).toBe(136);

		const room = classifyAssetBudgetV1({ prompt: 'bedroom cutaway with bed and staircase' });
		expect(room.assetClass).toBe('room_interior');

		const rain = classifyAssetBudgetV1({ prompt: 'rain wet puddle ocean wave shader wgsl' });
		expect(rain.assetClass).toBe('fx_surface');
		expect(rain.renderer).toBe('webgpu');
		expect(rain.strategy).toBe('shader_fx');

		const probSum = Object.values(sedan.scores).reduce((a, b) => a + b, 0);
		expect(probSum).toBeCloseTo(1.0, 2);
	});

	it('maps (row, col) <-> byteOffset <-> NES-style hex tile grid cleanly and fails closed on bad cells', () => {
		const atlas = { gridRows: 4, gridCols: 4, strideBytes: 4096 };
		expect(tileCellToByteRangeV1(atlas, 0, 0)).toEqual({
			tileIndex: 0,
			hexIndex: '00',
			byteOffset: 0,
			byteLength: 4096
		});
		expect(tileCellToByteRangeV1(atlas, 0, 3)).toEqual({
			tileIndex: 3,
			hexIndex: '03',
			byteOffset: 12288,
			byteLength: 4096
		});
		expect(tileCellToByteRangeV1(atlas, 2, 1)).toEqual({
			tileIndex: 9,
			hexIndex: '09',
			byteOffset: 36864,
			byteLength: 4096
		});
		expect(byteOffsetToTileCellV1(atlas, 36864)).toEqual({
			row: 2,
			col: 1,
			tileIndex: 9,
			hexIndex: '09'
		});

		expect(() => tileCellToByteRangeV1(atlas, 4, 0)).toThrow(/ATLAS_CELL_OUT_OF_RANGE/);
		expect(() => byteOffsetToTileCellV1(atlas, 100)).toThrow(/ATLAS_BYTE_OFFSET_UNALIGNED/);
		expect(() => byteOffsetToTileCellV1(atlas, 65536)).toThrow(/ATLAS_BYTE_OFFSET_OUT_OF_RANGE/);

		const grid = packTileIndexGridV1(atlas, [
			{ atlasRow: 0, atlasCol: 0 },
			{ atlasRow: 0, atlasCol: 1 },
			{ atlasRow: 0, atlasCol: 2 },
			{ atlasRow: 0, atlasCol: 3 }
		]);
		expect(grid[0]).toEqual(['00', '01', '02', '03']);
		expect(grid[1]).toEqual(['--', '--', '--', '--']);
	});
});
