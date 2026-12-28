/**
 * Pure UV <-> displaced-surface mapping for the evidence depth relief (no DOM, no Three.js renderer).
 *
 * Mirrors DepthReliefViewer.svelte, which builds one THREE.PlaneGeometry(width, height, cols, rows) per LOD:
 *  - plane x = (u - 0.5) * width, plane y = (0.5 - v) * height; v = 0 is the TOP edge (PlaneGeometry row 0).
 *  - displacement per vertex: z = (depth - 0.5) * direction * relief, with direction = invertDepth ? -1 : 1
 *    (viewer: `z[i] = ((sum / n) - 0.5) * direction` then `positions.setZ(i, z[i] * relief)`).
 *  - the rendered surface is two triangles per cell, split like PlaneGeometry: (a,b,d) and (b,c,d), with
 *    a = top-left, b = bottom-left, c = bottom-right, d = top-right. Interpolation here follows that split, so a
 *    point returned for a UV is on the triangle the viewer raycasts against (bilinear would differ inside a cell).
 *
 * Depth grid contract: `depth` holds (cols+1)*(rows+1) normalized samples in 0..1, row-major, in PLANE ROW ORDER
 * (row 0 = v 0 = plane top). The stored depth image is upright (row 0 = top, same as the photo), and the viewer
 * samples image row = grid row with no flip (`depthImageRowForGridRow`). Annotation v maps to grid row with
 * `annotationGridY`. Callers must pass the same per-vertex array the viewer displaces.
 * Assumptions not checked here: the viewer's edge-aware smoothing and its discontinuity culling are caller-side;
 * this module does not know which triangles were culled.
 */

export interface ReliefSurfaceSpec {
	/** Plane width in scene units (viewer: 2). */
	width: number;
	/** Plane height in scene units (viewer: width / imageAspect). */
	height: number;
	/** Displacement amplitude (viewer prop `relief`, default 0.85). */
	relief: number;
	/** Viewer prop `invertDepth`; flips the displacement sign. */
	invertDepth: boolean;
}

export interface ReliefDepthGrid {
	cols: number;
	rows: number;
	/** Normalized depth 0..1, length (cols+1)*(rows+1), row-major, row 0 = plane top. */
	depth: ArrayLike<number>;
}

export interface SurfacePoint {
	x: number;
	y: number;
	z: number;
}

export interface UvPoint {
	u: number;
	v: number;
}

/**
 * Depth-image row sampled for a mesh grid row. Image row 0 is the top (canvas/PIL/numpy order) and PlaneGeometry
 * row 0 is the top (+y), so the mapping is the identity. Throws RangeError outside [0, gridH).
 */
export function depthImageRowForGridRow(gridRow: number, gridH: number): number {
	if (!Number.isInteger(gridRow) || !Number.isInteger(gridH) || gridH < 1 || gridRow < 0 || gridRow >= gridH) {
		throw new RangeError('gridRow must be an integer in [0, gridH)');
	}
	return gridRow;
}

/**
 * Fractional grid row for an annotation v (0 = top edge, 1 = bottom edge). Uses the same row order as
 * `depthImageRowForGridRow`, so an overlay reads the vertex the mesh draws at that image position.
 */
export function annotationGridY(annotationV: number, gridH: number): number {
	if (!inUnit(annotationV) || !(gridH >= 1)) throw new RangeError('annotation v must be in [0, 1] and gridH >= 1');
	return annotationV * (gridH - 1);
}

/** Sign applied to the displacement, as in the viewer: `invertDepth ? -1 : 1`. */
export function reliefDirection(invertDepth: boolean): 1 | -1 {
	return invertDepth ? -1 : 1;
}

/** Height for one normalized depth sample, matching the viewer's `z[i] * relief`. */
export function reliefHeight(depth01: number, spec: Pick<ReliefSurfaceSpec, 'relief' | 'invertDepth'>): number {
	return (depth01 - 0.5) * reliefDirection(spec.invertDepth) * spec.relief;
}

function assertGrid(grid: ReliefDepthGrid): void {
	const { cols, rows, depth } = grid;
	if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
		throw new RangeError('cols and rows must be integers >= 1');
	}
	if (depth.length !== (cols + 1) * (rows + 1)) {
		throw new RangeError('depth sample count must equal (cols+1)*(rows+1)');
	}
}

/**
 * Normalized depth at (u, v) on the triangulated grid (PlaneGeometry split). Returns null when u or v is not a
 * finite number in [0, 1] (no clamping: an out-of-range UV is a rejected anchor, not a nearby point).
 */
export function sampleReliefDepth(grid: ReliefDepthGrid, u: number, v: number): number | null {
	assertGrid(grid);
	if (!inUnit(u) || !inUnit(v)) return null;
	const { cols, rows, depth } = grid;
	const stride = cols + 1;
	const fx = u * cols;
	const fy = v * rows;
	const ix = Math.min(Math.floor(fx), cols - 1);
	const iy = Math.min(Math.floor(fy), rows - 1);
	const lx = fx - ix;
	const ly = fy - iy;
	const a = depth[iy * stride + ix]; // top-left
	const b = depth[(iy + 1) * stride + ix]; // bottom-left
	const c = depth[(iy + 1) * stride + ix + 1]; // bottom-right
	const d = depth[iy * stride + ix + 1]; // top-right
	if (lx + ly <= 1) {
		// triangle (a, b, d)
		return a * (1 - lx - ly) + b * ly + d * lx;
	}
	// triangle (b, c, d)
	return b * (1 - lx) + c * (lx + ly - 1) + d * (1 - ly);
}

/**
 * Surface point for a normalized image UV (u left to right, v top to bottom, both in [0, 1]).
 * Returns null for out-of-range or non-finite input, or when the grid shape is invalid throws RangeError.
 */
export function uvToSurfacePoint(uv: UvPoint, spec: ReliefSurfaceSpec, grid: ReliefDepthGrid): SurfacePoint | null {
	const depth = sampleReliefDepth(grid, uv.u, uv.v);
	if (depth === null) return null;
	return {
		x: (uv.u - 0.5) * spec.width,
		y: (0.5 - uv.v) * spec.height,
		z: reliefHeight(depth, spec)
	};
}

/**
 * Inverse of the planar mapping: a picked plane point (x, y) to normalized (u, v). The z of a picked point is
 * not needed. Returns null when the point lies outside the plane or is not finite.
 */
export function surfacePointToUv(x: number, y: number, spec: Pick<ReliefSurfaceSpec, 'width' | 'height'>): UvPoint | null {
	if (!(spec.width > 0) || !(spec.height > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
	const u = x / spec.width + 0.5;
	const v = 0.5 - y / spec.height;
	if (!inUnit(u) || !inUnit(v)) return null;
	return { u, v };
}

function inUnit(value: number): boolean {
	return Number.isFinite(value) && value >= 0 && value <= 1;
}
