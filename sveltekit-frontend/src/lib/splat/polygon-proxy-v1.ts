/**
 * MAP-03: polygon and proxy helpers on top of the existing owners.
 * Validation and triangulation: polygon-prism-validation-v1. Extrusion: the 'polygon-prism'
 * recipe of scene-primitive-registry-v1 (rendered with THREE.ExtrudeGeometry). Nothing here adds
 * a second triangulator, scene writer or identity scheme.
 *
 * Pure module. No Web Worker: none is justified until triangulation or packing is profiled.
 */
import { estimatePolygonPrismTrianglesV1, triangulateSimplePolygonV1, type PolygonPointV1 } from './polygon-prism-validation-v1.js';
import type { ScenePrimitiveGeometryV1 } from './scene-primitive-registry-v1.js';

export type PolygonMeasuresV1 = {
	/** Positive for counter-clockwise rings. */
	signedArea: number;
	centroid: [number, number];
	bounds: [number, number, number, number];
};

/** Area, area-weighted centroid and bounds of a validated simple ring. */
export function polygonMeasuresV1(points: readonly PolygonPointV1[]): PolygonMeasuresV1 {
	triangulateSimplePolygonV1(points);
	// Relative to the first vertex, so large offsets do not lose precision.
	const [ox, oy] = points[0]!;
	let twiceArea = 0;
	let cx = 0;
	let cy = 0;
	const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!;
		const b = points[(i + 1) % points.length]!;
		const cross = (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
		twiceArea += cross;
		cx += (a[0] - ox + b[0] - ox) * cross;
		cy += (a[1] - oy + b[1] - oy) * cross;
		bounds[0] = Math.min(bounds[0], a[0]);
		bounds[1] = Math.min(bounds[1], a[1]);
		bounds[2] = Math.max(bounds[2], a[0]);
		bounds[3] = Math.max(bounds[3], a[1]);
	}
	return { signedArea: twiceArea / 2, centroid: [ox + cx / (3 * twiceArea), oy + cy / (3 * twiceArea)], bounds };
}

/** Flat xy positions plus CCW indices in their own buffers, ready to transfer to a worker. */
export function packPolygonTrianglesV1(points: readonly PolygonPointV1[]): { positions: Float32Array; indices: Uint16Array } {
	const indices = triangulateSimplePolygonV1(points);
	const positions = new Float32Array(points.length * 2);
	for (let i = 0; i < points.length; i++) positions.set(points[i]!, i * 2);
	return { positions, indices };
}

export type PrismProxyResultV1 =
	| {
		status: 'BUILT';
		recipe: Extract<ScenePrimitiveGeometryV1, { kind: 'polygon-prism' }>;
		/** Add to the recentred recipe points to return to input coordinates. */
		origin: [number, number];
		triangles: number;
		illustrative: true;
	}
	| { status: 'OVER_TRIANGLE_BUDGET'; triangles: number; maxTriangles: number };

/**
 * Turn a footprint in local metres into a prism recipe: CCW, lowest (x, y) vertex first and
 * centred on the area centroid, at millimetre precision. Over budget is rejected and reported,
 * never silently simplified.
 */
export function buildPrismProxyV1(
	footprint: readonly PolygonPointV1[],
	options: { depthM: number; maxTriangles: number }
): PrismProxyResultV1 {
	const { depthM, maxTriangles } = options;
	if (!Number.isFinite(depthM) || depthM <= 0 || depthM > 1_000) throw new RangeError('PRISM_PROXY_DEPTH_INVALID');
	if (!Number.isInteger(maxTriangles) || maxTriangles < 1) throw new RangeError('PRISM_PROXY_BUDGET_INVALID');
	const { signedArea, centroid } = polygonMeasuresV1(footprint);
	const triangles = estimatePolygonPrismTrianglesV1(footprint.length);
	if (triangles > maxTriangles) return { status: 'OVER_TRIANGLE_BUDGET', triangles, maxTriangles };

	const mm = (value: number) => Math.round(value * 1_000) / 1_000 + 0;
	const ccw = signedArea < 0 ? [...footprint].reverse() : [...footprint];
	let start = 0;
	for (let i = 1; i < ccw.length; i++) {
		if (ccw[i]![0] < ccw[start]![0] || (ccw[i]![0] === ccw[start]![0] && ccw[i]![1] < ccw[start]![1])) start = i;
	}
	const origin: [number, number] = [mm(centroid[0]), mm(centroid[1])];
	const points = [...ccw.slice(start), ...ccw.slice(0, start)]
		.map(([x, y]) => [mm(x - origin[0]), mm(y - origin[1])] as [number, number]);
	triangulateSimplePolygonV1(points); // rounding must not have collapsed the ring
	return { status: 'BUILT', recipe: { kind: 'polygon-prism', points, depth: depthM }, origin, triangles, illustrative: true };
}
