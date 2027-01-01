/**
 * Coordinates -> mesh -> retrieval for one spatial primitive (atlas.spatial-primitive.v1).
 *
 * Frames, in the only order a value may move through them:
 *   image_pixel        (px, py), origin top-left, y down
 *   image_uv           (u, v) = pixel / image size, 0..1
 *   image_relief_local x = (u - 0.5) * width, y = (0.5 - v) * height, z = relative depth (+z toward the viewer)
 * There is no step from image_relief_local to scene metres (GLTF_Y_UP_METERS) or ENU without a reviewed
 * calibration (see splat/scene-coordinate-frame-v1.ts), so none is offered here. The UV <-> surface math is
 * owned by components/evidence/relief-surface-uv.ts.
 *
 * A region is stored as one bit per triangle, LSB0, at full mesh resolution (no mip levels).
 * A prompt selects regions by exact label words only; no match is reported as UNRESOLVED. Pure module.
 */

export interface MeshGridV1 {
	cols: number;
	rows: number;
}
/** A detector or segmenter output in image_uv. `label` is the model's own class name. */
export interface LabelledRegionV1 {
	label: string;
	box: { u0: number; v0: number; u1: number; v1: number };
}

const unit = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1;

export const pixelToUvV1 = (px: number, py: number, imageWidth: number, imageHeight: number) =>
	px >= 0 && py >= 0 && px <= imageWidth && py <= imageHeight ? { u: px / imageWidth, v: py / imageHeight } : null;

/** Same cell split and triangle order as THREE.PlaneGeometry: (a,b,d) then (b,c,d). */
export function triangleIdAtUvV1({ cols, rows }: MeshGridV1, u: number, v: number): number | null {
	if (!unit(u) || !unit(v)) return null;
	const ix = Math.min(Math.floor(u * cols), cols - 1);
	const iy = Math.min(Math.floor(v * rows), rows - 1);
	return 2 * (iy * cols + ix) + (u * cols - ix + (v * rows - iy) > 1 ? 1 : 0);
}

export const triangleBitsetV1 = ({ cols, rows }: MeshGridV1) => new Uint8Array(Math.ceil((cols * rows * 2) / 8));

/** Both triangles of every grid cell the box touches (conservative: never smaller than the box). */
export function boxToTriangleBitsV1(grid: MeshGridV1, box: LabelledRegionV1['box']): Uint8Array {
	const { u0, v0, u1, v1 } = box;
	if (![u0, v0, u1, v1].every(unit) || u1 <= u0 || v1 <= v0) throw new RangeError('MESH_MAP_INVALID_BOX');
	const bits = triangleBitsetV1(grid);
	for (let iy = Math.floor(v0 * grid.rows); iy < Math.ceil(v1 * grid.rows); iy++) {
		for (let ix = Math.floor(u0 * grid.cols); ix < Math.ceil(u1 * grid.cols); ix++) {
			const first = 2 * (iy * grid.cols + ix);
			for (const id of [first, first + 1]) bits[id >> 3]! |= 1 << (id & 7);
		}
	}
	return bits;
}

export const hasTriangleV1 = (bits: Uint8Array, id: number) => ((bits[id >> 3] ?? 0) & (1 << (id & 7))) !== 0;

const words = (text: string) => ` ${text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `;

export function promptToTrianglesV1(grid: MeshGridV1, prompt: string, regions: readonly LabelledRegionV1[]) {
	const asked = words(prompt);
	const matched = regions.filter((r) => words(r.label).trim() !== '' && asked.includes(words(r.label)));
	const bits = triangleBitsetV1(grid);
	for (const region of matched) boxToTriangleBitsV1(grid, region.box).forEach((byte, i) => (bits[i]! |= byte));
	return {
		status: matched.length ? ('RESOLVED' as const) : ('UNRESOLVED' as const),
		labels: [...new Set(matched.map((r) => r.label))],
		bits
	};
}
