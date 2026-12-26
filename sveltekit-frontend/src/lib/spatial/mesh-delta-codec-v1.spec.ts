import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
	decodeCompactMeshV1,
	decodeHwmIndicesV1,
	encodeCompactMeshV1,
	encodeHwmIndicesV1,
} from './mesh-delta-codec-v1.js';
import {
	generateBoxMeshV1,
	generateCapsuleMeshV1,
	generateCylinderMeshV1,
	generatePlaneMeshV1,
	generateSphereMeshV1,
	generateStairsMeshV1,
	generateTorusMeshV1,
	generateWedgeMeshV1,
} from './procedural-world-primitives-v1.js';

describe('mesh-delta-codec-v1', () => {
	it('round-trips high-water-mark triangle indices identically', () => {
		const idx = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
		const codes = encodeHwmIndicesV1(idx);
		expect(Array.from(codes)).toEqual([0, 0, 0, 3, 1, 0, 0, 0, 0, 3, 1, 0]);
		expect(decodeHwmIndicesV1(codes)).toEqual(idx);
	});

	it('round-trips all 9 procedural primitives with exact indices, XYZ10, material/region IDs, and smaller size', () => {
		const meshes = [
			generateBoxMeshV1(2, 3, 4),
			generatePlaneMeshV1(5, 5),
			generateWedgeMeshV1(2, 2, 2),
			generateStairsMeshV1(2, 2, 3, 8),
			generateCylinderMeshV1(0.5, 0.5, 2, 12),
			generateCylinderMeshV1(0.5, 0, 2, 12),
			generateSphereMeshV1(0.5, 6, 10),
			generateCapsuleMeshV1(0.3, 1.0, 4, 10),
			generateTorusMeshV1(0.5, 0.15, 8, 16),
		];
		let rawFp32Total = 0;
		let compactTotal = 0;
		let gzipTotal = 0;
		for (const m of meshes) {
			const mat = new Uint8Array(m.vertexCount).fill(3);
			const reg = new Uint8Array(m.vertexCount).fill(1);
			const encoded = encodeCompactMeshV1(m, { materialIds: mat, regionIds: reg });
			const decoded = decodeCompactMeshV1(encoded);
			expect(decoded.vertexCount).toBe(m.vertexCount);
			expect(decoded.triangleCount).toBe(m.triangleCount);
			expect(decoded.packedXyz10).toEqual(m.packedXyz10);
			expect(decoded.indices).toEqual(m.indices);
			expect(decoded.materialIds).toEqual(mat);
			expect(decoded.regionIds).toEqual(reg);
			for (let i = 0; i < m.normals.length; i++) {
				expect(Math.abs(decoded.normals[i] - m.normals[i])).toBeLessThan(0.01);
			}
			rawFp32Total += m.positions.byteLength + m.normals.byteLength + m.indices.byteLength;
			compactTotal += encoded.byteLength;
			gzipTotal += gzipSync(encoded).byteLength;
		}
		expect(compactTotal).toBeLessThan(rawFp32Total);
		expect(gzipTotal).toBeLessThan(compactTotal);
	});
});
