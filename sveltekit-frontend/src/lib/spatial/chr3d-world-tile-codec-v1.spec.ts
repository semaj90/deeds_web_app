import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	applySparseEvidenceOverridesV1,
	BUILDING_DESCRIPTOR_BYTES_V1,
	estimateWorldPacketBudgetV1,
	packBuildingDescriptor32bV1,
	packSpatialMatrixV1,
	packXyz10V1,
	unpackBuildingDescriptor32bV1,
	unpackSpatialMatrixV1,
	unpackXyz10V1,
	validateMetatileDagV1,
	wgslReadTile4U32LeV1,
	WORLD_PACKET_MAX_BYTES_V1,
	WORLD_PACKET_TARGET_BYTES_V1,
	type BitsPerCellV1,
} from './chr3d-world-tile-codec-v1.js';

const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('chr3d-world-tile-codec-v1 (TS ↔ Python ↔ WGSL parity)', () => {
	it.each<BitsPerCellV1>([1, 2, 4, 8, 16])('round-trips %i-bit packed matrices', (bits) => {
		const maxVal = (1 << bits) - 1;
		const cells = Array.from({ length: 15 }, (_, i) => i % (maxVal + 1));
		const packed = packSpatialMatrixV1(cells, { width: 5, height: 3, bitsPerCell: bits });
		expect(packed.byteLength).toBe(Math.floor((15 * bits + 7) / 8));
		expect(unpackSpatialMatrixV1(packed, { width: 5, height: 3, bitsPerCell: bits })).toEqual(cells);
	});

	it('rejects overflow values and nonzero tail bits', () => {
		expect(() => packSpatialMatrixV1([0, 16], { width: 2, height: 1, bitsPerCell: 4 })).toThrow(
			/CELL_VALUE_OUT_OF_RANGE/,
		);
		const bad = new Uint8Array([0x0f | 0x80]); // 4-bit 1-cell has high nibble set
		expect(() => unpackSpatialMatrixV1(bad, { width: 1, height: 1, bitsPerCell: 4 })).toThrow(
			/NONZERO_TAIL_BITS_IN_PACKED_MATRIX/,
		);
	});

	it('matches WGSL read_tile4 u32 LE layout on odd-length 4-bit matrices', () => {
		const cells = [0, 6, 15, 3, 9, 12, 1, 14, 5, 10, 7];
		const packed = packSpatialMatrixV1(cells, { width: 11, height: 1, bitsPerCell: 4 });
		for (let i = 0; i < cells.length; i++) {
			expect(wgslReadTile4U32LeV1(packed, i)).toBe(cells[i]);
		}
	});

	it('validates hierarchical metatile DAG and rejects cycles and unknown children', () => {
		const ok = new Map<number, number[]>([
			[100, [1, 2, 1, 3]],
			[200, [100, 100, 4]],
		]);
		expect(validateMetatileDagV1(ok, new Set([1, 2, 3, 4]))).toMatchObject({
			acyclic: true,
			maxHierarchyDepth: 2,
			canonicalAuthority: false,
		});
		const cycle = new Map<number, number[]>([
			[10, [20]],
			[20, [10]],
		]);
		expect(() => validateMetatileDagV1(cycle, new Set())).toThrow(/METATILE_CYCLE_DETECTED/);
		const missing = new Map<number, number[]>([[10, [999]]]);
		expect(() => validateMetatileDagV1(missing, new Set([1]))).toThrow(/METATILE_UNKNOWN_CHILD_TILE/);
	});

	it('enforces provenance on sparse evidence overrides', () => {
		const base = [0, 1, 2, 3];
		expect(() =>
			applySparseEvidenceOverridesV1(
				base,
				[{ x: 1, y: 0, tileId: 7, sourceRef: '', sourceRevision: 'sha256:abc' }],
				{ width: 2, height: 2, bitsPerCell: 4 },
			),
		).toThrow(/OVERRIDE_MISSING_SOURCE_PROVENANCE/);
		const res = applySparseEvidenceOverridesV1(
			base,
			[{ x: 1, y: 0, tileId: 7, sourceRef: 'evidence/doc.pdf', sourceRevision: 'sha256:abc' }],
			{ width: 2, height: 2, bitsPerCell: 4 },
		);
		expect(res.overridesApplied).toBe(1);
		expect(res.canonicalAuthority).toBe(false);
		expect(res.writesPerformed).toBe(false);
		expect(unpackSpatialMatrixV1(res.packedBlob, { width: 2, height: 2, bitsPerCell: 4 })).toEqual([0, 7, 2, 3]);
	});

	it('matches Python chr3d_world_tile_codec_v1.py byte-for-byte across all bit widths', () => {
		const repoRoot = path.resolve(process.cwd(), '..');
		const cases: Array<{ width: number; height: number; bits: BitsPerCellV1; cells: number[] }> = [
			{ width: 5, height: 3, bits: 1, cells: [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 0, 0, 1, 1] },
			{ width: 5, height: 3, bits: 2, cells: [0, 1, 2, 3, 2, 1, 0, 3, 3, 1, 2, 0, 1, 2, 3] },
			{ width: 5, height: 3, bits: 4, cells: [0, 6, 15, 3, 9, 12, 1, 14, 5, 10, 7, 2, 8, 13, 4] },
			{ width: 3, height: 2, bits: 8, cells: [0, 12, 127, 128, 200, 255] },
			{ width: 3, height: 2, bits: 16, cells: [0, 1, 256, 4096, 32768, 65535] },
		];
		const pyOut = execFileSync(
			'py',
			[
				'-3.13',
				'-c',
				[
					'import json, sys',
					'sys.path.insert(0, "python")',
					'from atlas_compute.chr3d_world_tile_codec_v1 import pack_spatial_matrix_v1, wgsl_read_tile4_u32_le_v1',
					'cases = json.loads(sys.stdin.read())',
					'out = []',
					'for c in cases:',
					'    b, _ = pack_spatial_matrix_v1(c["cells"], width=c["width"], height=c["height"], bits_per_cell=c["bits"])',
					'    wgsl = [wgsl_read_tile4_u32_le_v1(b, i) for i in range(len(c["cells"]))] if c["bits"] == 4 else None',
					'    out.append({"hex": b.hex(), "wgsl": wgsl})',
					'print(json.dumps(out))',
				].join('\n'),
			],
			{ cwd: repoRoot, input: JSON.stringify(cases), encoding: 'utf8' },
		);
		const parsed = JSON.parse(pyOut) as Array<{ hex: string; wgsl: number[] | null }>;
		cases.forEach((c, idx) => {
			const packed = packSpatialMatrixV1(c.cells, { width: c.width, height: c.height, bitsPerCell: c.bits });
			expect(toHex(packed)).toBe(parsed[idx].hex);
			if (c.bits === 4) {
				expect(c.cells.map((_, i) => wgslReadTile4U32LeV1(packed, i))).toEqual(parsed[idx].wgsl);
			}
		});
	});

	it('estimates 1 MiB world packet budget deterministically', () => {
		const b = estimateWorldPacketBudgetV1({ gridSize: 256, bitsPerCell: 4, layerCount: 4 });
		expect(b.matrixBytes).toBe(131072);
		expect(b.within1MiB).toBe(true);
		expect(WORLD_PACKET_TARGET_BYTES_V1).toBe(1_000_000);
		expect(WORLD_PACKET_MAX_BYTES_V1).toBe(1_048_576);
	});

	it('packs XYZ10 and 32-byte building descriptor with exact Python byte parity', () => {
		const word = packXyz10V1(1023, 512, 7, 3);
		expect(word.toString(16)).toBe('c07803ff');
		expect(unpackXyz10V1(word)).toEqual([1023, 512, 7, 3]);
		expect(() => packXyz10V1(1024, 0, 0, 0)).toThrow(/XYZ10_OUT_OF_RANGE/);

		const rec = {
			buildingId: 42, tileX: -3, tileY: 7, localXMm: 12500, localZMm: 48900,
			heightCm: 1850, floors: 6, roofArchetype: 2, facadeDictId: 312,
			paletteId: 5, sourceClass: 0 as const, yawQ16: 16384, roomTemplateId: 12,
			seed: 829145, flags: 1,
		};
		const b = packBuildingDescriptor32bV1(rec);
		expect(b.byteLength).toBe(BUILDING_DESCRIPTOR_BYTES_V1);
		expect(toHex(b)).toBe('2a000000fdff0700d43004bf3a0706023801050000400c00d9a60c0001000000');
		expect(unpackBuildingDescriptor32bV1(b)).toEqual(rec);
	});
});
