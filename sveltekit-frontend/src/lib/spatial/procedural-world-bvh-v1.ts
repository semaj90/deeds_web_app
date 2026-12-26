/**
 * PSW-BVH-01 / PSW-GEO-03: Zero-dependency flat AABB BVH (with brute-force parity oracle)
 * and deterministic room metatile layout generator reusing `chr3d-world-tile-codec-v1.ts`.
 *
 * Strictly read-only geometry helpers; zero external deps; zero DB writes.
 */
import { packSpatialMatrixV1, type WorldSourceClassV1 } from './chr3d-world-tile-codec-v1.js';

export interface Aabb3V1 {
	id: number;
	minX: number;
	minY: number;
	minZ: number;
	maxX: number;
	maxY: number;
	maxZ: number;
}

export interface Ray3V1 {
	ox: number;
	oy: number;
	oz: number;
	dx: number;
	dy: number;
	dz: number;
}

export interface RayHitV1 {
	id: number;
	t: number;
	tests: number;
}

interface BvhNodeV1 {
	minX: number;
	minY: number;
	minZ: number;
	maxX: number;
	maxY: number;
	maxZ: number;
	left: number; // -1 for leaf
	right: number;
	itemId: number; // >= 0 for leaf
}

export interface FlatBvhV1 {
	readonly nodes: BvhNodeV1[];
	readonly rootIndex: number;
	readonly leafCount: number;
}

function intersectRayAabb(
	r: Ray3V1,
	minX: number, minY: number, minZ: number,
	maxX: number, maxY: number, maxZ: number,
	maxT = Infinity,
): number {
	let tMin = 0;
	let tMax = maxT;
	const checkAxis = (o: number, d: number, lo: number, hi: number): boolean => {
		if (Math.abs(d) < 1e-12) return o >= lo && o <= hi;
		const inv = 1 / d;
		let t0 = (lo - o) * inv;
		let t1 = (hi - o) * inv;
		if (t0 > t1) {
			const tmp = t0;
			t0 = t1;
			t1 = tmp;
		}
		if (t0 > tMin) tMin = t0;
		if (t1 < tMax) tMax = t1;
		return tMax >= tMin;
	};
	if (!checkAxis(r.ox, r.dx, minX, maxX)) return Infinity;
	if (!checkAxis(r.oy, r.dy, minY, maxY)) return Infinity;
	if (!checkAxis(r.oz, r.dz, minZ, maxZ)) return Infinity;
	return tMin >= 0 ? tMin : Infinity;
}

/** Reference brute-force oracle for ray-vs-AABB closest hit. */
export function raycastAabbBruteForceV1(boxes: readonly Aabb3V1[], ray: Ray3V1): RayHitV1 | null {
	let bestId = -1;
	let bestT = Infinity;
	for (const b of boxes) {
		const t = intersectRayAabb(ray, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ, bestT);
		if (t < bestT || (t === bestT && b.id < bestId)) {
			bestT = t;
			bestId = b.id;
		}
	}
	return bestId >= 0 ? { id: bestId, t: bestT, tests: boxes.length } : null;
}

/** Build a deterministic median-split flat binary BVH over AABBs. */
export function buildFlatBvhV1(boxes: readonly Aabb3V1[]): FlatBvhV1 {
	const nodes: BvhNodeV1[] = [];
	const working = [...boxes];

	const buildRange = (start: number, end: number): number => {
		if (start >= end) return -1;
		let minX = Infinity, minY = Infinity, minZ = Infinity;
		let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
		for (let i = start; i < end; i++) {
			const b = working[i];
			if (b.minX < minX) minX = b.minX;
			if (b.minY < minY) minY = b.minY;
			if (b.minZ < minZ) minZ = b.minZ;
			if (b.maxX > maxX) maxX = b.maxX;
			if (b.maxY > maxY) maxY = b.maxY;
			if (b.maxZ > maxZ) maxZ = b.maxZ;
		}
		const idx = nodes.length;
		if (end - start === 1) {
			nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, itemId: working[start].id });
			return idx;
		}
		nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, itemId: -1 });
		const ex = maxX - minX, ey = maxY - minY, ez = maxZ - minZ;
		const slice = working.slice(start, end).sort((a, b) => {
			if (ex >= ey && ex >= ez) return (a.minX + a.maxX) - (b.minX + b.maxX);
			if (ey >= ez) return (a.minY + a.maxY) - (b.minY + b.maxY);
			return (a.minZ + a.maxZ) - (b.minZ + b.maxZ);
		});
		for (let i = 0; i < slice.length; i++) working[start + i] = slice[i];
		const mid = (start + end) >> 1;
		nodes[idx].left = buildRange(start, mid);
		nodes[idx].right = buildRange(mid, end);
		return idx;
	};

	const rootIndex = buildRange(0, working.length);
	return { nodes, rootIndex, leafCount: working.length };
}

/** Traverse the flat BVH for the closest hit (counts AABB tests for parity/perf reporting). */
export function raycastFlatBvhV1(bvh: FlatBvhV1, ray: Ray3V1): RayHitV1 | null {
	if (bvh.rootIndex < 0) return null;
	const stack: number[] = [bvh.rootIndex];
	let bestId = -1;
	let bestT = Infinity;
	let tests = 0;
	while (stack.length > 0) {
		const idx = stack.pop()!;
		const n = bvh.nodes[idx];
		tests++;
		const t = intersectRayAabb(ray, n.minX, n.minY, n.minZ, n.maxX, n.maxY, n.maxZ, bestT);
		if (t === Infinity) continue;
		if (n.left < 0) {
			if (t < bestT || (t === bestT && n.itemId < bestId)) {
				bestT = t;
				bestId = n.itemId;
			}
			continue;
		}
		stack.push(n.right, n.left);
	}
	return bestId >= 0 ? { id: bestId, t: bestT, tests } : null;
}

// ---------------------------------------------------------------------------
// Deterministic Room Metatile Layout Generator (PSW-GEO-03)
// ---------------------------------------------------------------------------
export const ROOM_TILE_EMPTY_V1 = 0;
export const ROOM_TILE_FLOOR_V1 = 1;
export const ROOM_TILE_WALL_V1 = 2;
export const ROOM_TILE_DOOR_V1 = 3;
export const ROOM_TILE_WINDOW_V1 = 4;
export const ROOM_TILE_FURNITURE_V1 = 5;

export function generateRoomMetatileLayoutV1(opts: {
	width: number;
	height: number;
	doorX?: number;
	windowX?: number;
	sourceClass?: WorldSourceClassV1;
}) {
	const { width, height } = opts;
	if (width < 3 || height < 3) throw new Error(`INVALID_ROOM_DIMENSIONS:${width}x${height}`);
	const doorX = Math.max(1, Math.min(width - 2, opts.doorX ?? Math.floor(width / 2)));
	const windowX = Math.max(1, Math.min(width - 2, opts.windowX ?? Math.floor(width / 2)));
	const sourceClass: WorldSourceClassV1 = opts.sourceClass ?? 0;

	const cells = new Array<number>(width * height).fill(ROOM_TILE_FLOOR_V1);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const isBorder = x === 0 || x === width - 1 || y === 0 || y === height - 1;
			if (isBorder) cells[y * width + x] = ROOM_TILE_WALL_V1;
		}
	}
	cells[(height - 1) * width + doorX] = ROOM_TILE_DOOR_V1;
	cells[windowX] = ROOM_TILE_WINDOW_V1;
	if (width >= 5 && height >= 5) {
		cells[2 * width + 2] = ROOM_TILE_FURNITURE_V1;
	}

	const packed = packSpatialMatrixV1(cells, { width, height, bitsPerCell: 4 });
	return {
		schema: 'atlas.chr3d-room-metatile.v1' as const,
		width,
		height,
		sourceClass,
		packedBytes: packed.byteLength,
		packedBlob: packed,
		cells,
		canonicalAuthority: false as const,
	};
}
