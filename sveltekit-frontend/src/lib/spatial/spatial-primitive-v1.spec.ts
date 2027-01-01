import { describe, expect, it } from 'vitest';
import {
	buildSpatialPrimitiveV1,
	decodeSpatialArtifactV1,
	parameterRevisionV1,
	type SpatialPrimitiveInputV1
} from './spatial-primitive-v1.js';

const h = (c: string) => `sha256:${c.repeat(64)}`;
const input: SpatialPrimitiveInputV1 = {
	evidenceId: '00000000-0000-4000-8000-000000000001',
	sourceRevision: h('a'),
	modelId: 'fixture',
	modelRevision: 'fixture-1',
	depthSha256: h('b'),
	imageWidth: 400,
	imageHeight: 200,
	parameters: { cols: 16, rows: 8, reliefScale: 0.5, frameSize: 4 }
};
const depth = Float32Array.from({ length: 17 * 9 }, (_, i) => (i % 17) / 16);

describe('spatial primitive v1', () => {
	it('builds an indexed mesh whose BVH and BSP cover the decoded triangles', () => {
		const { descriptor, checks, artifact } = buildSpatialPrimitiveV1(input, depth);
		expect(descriptor.vertexCount).toBe(153);
		expect(descriptor.triangleCount).toBe(256);
		expect(artifact.byteLength).toBe(8 + 153 * 4 + 256 * 6);
		expect(checks.rayHits).toBeGreaterThan(0);
		expect(checks.rayMismatches).toBe(0);
		expect(checks.bspItemsUnique).toBe(256);
		// Half a 10-bit step on the widest axis (4 units).
		expect(checks.maxQuantizationError).toBeLessThanOrEqual(4 / 1023 / 2 + 1e-6);
		expect(descriptor.geometryClass).toBe('ESTIMATED_RELATIVE');
	});

	it('is deterministic and changes revision with a parameter', () => {
		const a = buildSpatialPrimitiveV1(input, depth).descriptor;
		expect(buildSpatialPrimitiveV1(input, depth).descriptor).toEqual(a);
		expect(parameterRevisionV1({ ...input.parameters, reliefScale: 0.6 })).not.toBe(a.parameterRevision);
	});

	it('refuses missing parameters, bad depth and a damaged artifact', () => {
		expect(() =>
			buildSpatialPrimitiveV1({ ...input, parameters: { cols: 16, rows: 8, reliefScale: 0.5 } as never }, depth)
		).toThrow();
		expect(() => buildSpatialPrimitiveV1(input, depth.slice(1))).toThrow(/depth sample count/);
		expect(() => buildSpatialPrimitiveV1(input, depth.map(() => 2))).toThrow('SPATIAL_DEPTH_OUT_OF_RANGE');
		const { artifact, descriptor } = buildSpatialPrimitiveV1(input, depth);
		expect(() => decodeSpatialArtifactV1(artifact.slice(0, -1), descriptor.bounds)).toThrow(
			'SPATIAL_ARTIFACT_LENGTH_MISMATCH'
		);
	});
});
