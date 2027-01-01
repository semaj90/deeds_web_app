/**
 * Exact CPU reference for triangle coverage: pixel-centre sampling, top-left fill rule, 1/256 subpixel
 * snapping (the D3D/WebGPU rules) and a "less" depth test. It is a test oracle, not a renderer.
 * Vertices are in pixel coordinates (x right, y down) with depth in 0..1.
 */
export type RasterVertexV1 = readonly [x: number, y: number, z: number];
export type RasterTriangleV1 = readonly [RasterVertexV1, RasterVertexV1, RasterVertexV1];

const SUB = 256;

export function rasterizeReferenceV1(width: number, height: number, triangles: readonly RasterTriangleV1[]) {
	if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096)) throw new Error('RASTER_SIZE_OUT_OF_RANGE');
	/** Index of the visible triangle per pixel, or -1 for background. */
	const ids = new Int32Array(width * height).fill(-1);
	const depth = new Float32Array(width * height).fill(1);

	triangles.forEach((triangle, id) => {
		if (!triangle.flat().every(Number.isFinite)) throw new Error('RASTER_VERTEX_NOT_FINITE');
		if (triangle.some(([x, y]) => Math.abs(x) > 8192 || Math.abs(y) > 8192)) throw new Error('RASTER_VERTEX_OUT_OF_RANGE');
		let [a, b, c] = triangle.map(([x, y, z]) => ({ x: Math.round(x * SUB), y: Math.round(y * SUB), z }));
		const edge = (p: { x: number; y: number }, q: { x: number; y: number }, x: number, y: number) =>
			(q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
		let area = edge(a!, b!, c!.x, c!.y);
		if (area === 0) return;
		if (area < 0) { [b, c] = [c, b]; area = -area; }
		const edges = [[b!, c!], [c!, a!], [a!, b!]] as const;
		// A pixel exactly on an edge belongs to the triangle only if that edge is a top or a left edge.
		const owns = edges.map(([p, q]) => (q.y === p.y && q.x > p.x) || q.y < p.y);

		const xs = [a!.x, b!.x, c!.x], ys = [a!.y, b!.y, c!.y];
		const x0 = Math.max(0, Math.floor(Math.min(...xs) / SUB)), x1 = Math.min(width - 1, Math.floor(Math.max(...xs) / SUB));
		const y0 = Math.max(0, Math.floor(Math.min(...ys) / SUB)), y1 = Math.min(height - 1, Math.floor(Math.max(...ys) / SUB));
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
			const w = edges.map(([p, q]) => edge(p, q, x * SUB + SUB / 2, y * SUB + SUB / 2));
			if (!w.every((value, i) => value > 0 || (value === 0 && owns[i]))) continue;
			const z = (w[0]! * a!.z + w[1]! * b!.z + w[2]! * c!.z) / area;
			const index = y * width + x;
			if (z >= 0 && z < depth[index]!) { depth[index] = z; ids[index] = id; }
		}
	});
	return { width, height, ids, depth };
}
