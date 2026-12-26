import { describe, expect, it } from 'vitest';
import { buildPrismProxyV1, packPolygonTrianglesV1, polygonMeasuresV1 } from './polygon-proxy-v1';

const square = [[10, 20], [12, 20], [12, 22], [10, 22]] as const;

describe('polygon proxy helpers', () => {
	it('measures area, centroid and bounds with winding sign', () => {
		expect(polygonMeasuresV1(square)).toEqual({ signedArea: 4, centroid: [11, 21], bounds: [10, 20, 12, 22] });
		expect(polygonMeasuresV1([...square].reverse()).signedArea).toBe(-4);
	});

	it('packs typed arrays that own their buffers', () => {
		const packed = packPolygonTrianglesV1(square);
		expect(packed.positions.length).toBe(8);
		expect(packed.indices.length).toBe(6);
		expect(packed.positions.buffer).not.toBe(packed.indices.buffer);
	});

	it('builds the same recipe regardless of winding and start vertex', () => {
		const a = buildPrismProxyV1(square, { depthM: 0.5, maxTriangles: 24 });
		const b = buildPrismProxyV1([square[2], square[1], square[0], square[3]], { depthM: 0.5, maxTriangles: 24 });
		expect(a).toEqual(b);
		expect(a).toMatchObject({ status: 'BUILT', origin: [11, 21], triangles: 12, recipe: { points: [[-1, -1], [1, -1], [1, 1], [-1, 1]] } });
	});

	it('rejects over budget and malformed footprints', () => {
		expect(buildPrismProxyV1(square, { depthM: 1, maxTriangles: 8 })).toEqual({ status: 'OVER_TRIANGLE_BUDGET', triangles: 12, maxTriangles: 8 });
		expect(() => buildPrismProxyV1([[0, 0], [1, 1], [1, 0], [0, 1]], { depthM: 1, maxTriangles: 24 })).toThrow();
		expect(() => buildPrismProxyV1(square, { depthM: 0, maxTriangles: 24 })).toThrow('PRISM_PROXY_DEPTH_INVALID');
	});
});
