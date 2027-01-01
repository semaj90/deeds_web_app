import { describe, expect, it } from 'vitest';
import { surfacePointToUv } from '../components/evidence/relief-surface-uv.js';
import {
	boxToTriangleBitsV1,
	hasTriangleV1,
	pixelToUvV1,
	promptToTrianglesV1,
	triangleIdAtUvV1
} from './mesh-coordinate-map-v1.js';
import { buildSpatialPrimitiveV1, decodeSpatialArtifactV1 } from './spatial-primitive-v1.js';

const grid = { cols: 16, rows: 12 };
const zero = `sha256:${'0'.repeat(64)}`;
const built = buildSpatialPrimitiveV1(
	{
		evidenceId: '00000000-0000-4000-8000-000000000001', sourceRevision: zero, modelId: 'synthetic', modelRevision: 'fixture',
		depthSha256: zero, imageWidth: 640, imageHeight: 480, parameters: { ...grid, reliefScale: 0.6, frameSize: 4 }
	},
	Float32Array.from({ length: 17 * 13 }, (_, i) => (i % 7) / 7)
);
const mesh = decodeSpatialArtifactV1(built.artifact, built.descriptor.bounds);
const size = { width: 4, height: 3 };

describe('mesh coordinate map', () => {
	it('names the stored triangle that covers each sampled pixel', () => {
		for (let px = 3; px < 640; px += 17) {
			for (let py = 5; py < 480; py += 13) {
				const { u, v } = pixelToUvV1(px, py, 640, 480)!;
				const id = triangleIdAtUvV1(grid, u, v)!;
				const [a, b, c] = [0, 1, 2].map((k) => {
					const at = mesh.indices[id * 3 + k]! * 3;
					return surfacePointToUv(
						Math.max(-2, Math.min(2, mesh.positions[at]!)),
						Math.max(-1.5, Math.min(1.5, mesh.positions[at + 1]!)),
						size
					)!;
				});
				const side = (p: { u: number; v: number }, q: { u: number; v: number }) => (q.u - p.u) * (v - p.v) - (q.v - p.v) * (u - p.u);
				const signs = [side(a!, b!), side(b!, c!), side(c!, a!)];
				// Stored vertices are 10-bit quantized, hence the tolerance.
				expect(signs.every((s) => s >= -1e-3) || signs.every((s) => s <= 1e-3), `pixel ${px},${py}`).toBe(true);
			}
		}
	});

	it('rejects coordinates outside the image instead of clamping them', () => {
		expect(pixelToUvV1(-1, 0, 640, 480)).toBeNull();
		expect(triangleIdAtUvV1(grid, 1.01, 0)).toBeNull();
		expect(() => boxToTriangleBitsV1(grid, { u0: 0.5, v0: 0, u1: 0.5, v1: 1 })).toThrow('MESH_MAP_INVALID_BOX');
	});

	it('selects the triangles of a region named in the prompt', () => {
		const regions = [
			{ label: 'traffic light', box: { u0: 0, v0: 0, u1: 0.25, v1: 0.25 } },
			{ label: 'car', box: { u0: 0.5, v0: 0.5, u1: 1, v1: 1 } }
		];
		const hit = promptToTrianglesV1(grid, 'Show me the car.', regions);
		expect(hit.status).toBe('RESOLVED');
		expect(hit.labels).toEqual(['car']);
		expect(hasTriangleV1(hit.bits, triangleIdAtUvV1(grid, 0.9, 0.9)!)).toBe(true);
		expect(hasTriangleV1(hit.bits, triangleIdAtUvV1(grid, 0.1, 0.1)!)).toBe(false);
		expect(promptToTrianglesV1(grid, 'where is the traffic light', regions).labels).toEqual(['traffic light']);
		// "carpet" must not match "car".
		expect(promptToTrianglesV1(grid, 'a carpet', regions).status).toBe('UNRESOLVED');
	});
});
