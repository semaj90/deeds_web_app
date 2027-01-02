/**
 * Deterministic 2D/XZ Doom-style Binary Space Partitioning (BSP) tree with 64-byte-stride node packing.
 *
 * Authority & scope boundaries:
 *   - Pure TypeScript, zero renderer/DB/network side effects.
 *   - Provides viewer-relative `front-to-back` (and `back-to-front`) draw/region ordering for scene
 *     blockouts and convex spatial cells. Keeps `mbvh4` for ray-triangle/box picking, PG18 for
 *     canonical data/retrieval, and native C++ `AlignedSlabArena` for physical 64-byte base alignment.
 *   - JS `ArrayBuffer` guarantees 64-byte *stride* per node (1 Intel i7-11700F cache line / 1 AVX-512
 *     register width), NOT OS physical base-address alignment.
 *   - `massKg` is optional descriptive metadata only — not a rigid-body physics solver.
 */
import { CACHE_BUDGET_BYTES_V1, align256, align64 } from '$lib/splat/nes-lod-budget-v1.js';

export const BSP_TREE_REVISION_V1 = 'atlas.bsp-tree-xz/v1' as const;
/** One Rocket Lake cache line / one 512-bit AVX-512 register width. */
export const BSP_NODE_STRIDE_BYTES_V1 = CACHE_BUDGET_BYTES_V1.CPU_CACHE_LINE_BYTES; // 64
export const BSP_FLAG_LEAF_V1 = 1 << 0;
export const BSP_FLAG_HAS_ILLUSTRATIVE_V1 = 1 << 1;

export type BspCacheTierV1 = 'L1D_FIT' | 'L2_FIT' | 'L3_FIT' | 'DRAM';

export interface BspItemInputV1 {
	readonly id: string;
	readonly minX: number;
	readonly minZ: number;
	readonly maxX: number;
	readonly maxZ: number;
	readonly illustrative?: boolean;
	/** Optional descriptive metadata only (not simulated). */
	readonly massKg?: number;
}

export interface BspNodeV1 {
	readonly index: number;
	readonly normalX: number;
	readonly normalZ: number;
	/** Plane equation: dot((normalX, normalZ), (x, z)) - splitOffset >= 0 -> front child. */
	readonly splitOffset: number;
	readonly minX: number;
	readonly minZ: number;
	readonly maxX: number;
	readonly maxZ: number;
	readonly frontChild: number;
	readonly backChild: number;
	readonly itemStart: number;
	readonly itemCount: number;
	readonly flags: number;
	readonly totalMassKg: number;
}

export interface BspTreeV1 {
	readonly revision: typeof BSP_TREE_REVISION_V1;
	readonly nodes: readonly BspNodeV1[];
	/** Leaf-ordered item indices into `items`. */
	readonly itemOrder: readonly number[];
	readonly items: readonly BspItemInputV1[];
	readonly maxDepthReached: number;
	readonly packedBytes: number;
	readonly cacheTier: BspCacheTierV1;
}

export interface BspCacheBudgetReportV1 {
	readonly nodeCount: number;
	readonly nodeStrideBytes: number;
	readonly packedBytes: number;
	readonly aligned64Bytes: number;
	readonly webgpuRowPitchBytes: number;
	readonly tier: BspCacheTierV1;
	readonly baseAddressAlignmentGuaranteed: false;
	readonly strideAlignmentBytes: 64;
}

export function classifyBspCacheTierV1(byteLength: number): BspCacheTierV1 {
	if (!Number.isFinite(byteLength) || byteLength < 0) {
		throw new RangeError('BSP_BYTE_LENGTH_INVALID');
	}
	if (byteLength <= CACHE_BUDGET_BYTES_V1.L1D_SAFE_BYTES) return 'L1D_FIT';
	if (byteLength <= CACHE_BUDGET_BYTES_V1.L2_WORKER_SAFE_BYTES) return 'L2_FIT';
	if (byteLength <= CACHE_BUDGET_BYTES_V1.L3_SHARED_SAFE_BYTES) return 'L3_FIT';
	return 'DRAM';
}

export function inspectBspCacheBudgetV1(tree: Pick<BspTreeV1, 'nodes'>): BspCacheBudgetReportV1 {
	const nodeCount = tree.nodes.length;
	const packedBytes = nodeCount * BSP_NODE_STRIDE_BYTES_V1;
	return Object.freeze({
		nodeCount,
		nodeStrideBytes: BSP_NODE_STRIDE_BYTES_V1,
		packedBytes,
		aligned64Bytes: align64(packedBytes),
		webgpuRowPitchBytes: align256(Math.max(BSP_NODE_STRIDE_BYTES_V1, packedBytes)),
		tier: classifyBspCacheTierV1(packedBytes),
		baseAddressAlignmentGuaranteed: false,
		strideAlignmentBytes: 64
	});
}

function validateItem(item: BspItemInputV1): void {
	if (!item.id || !Number.isFinite(item.minX) || !Number.isFinite(item.minZ) || !Number.isFinite(item.maxX) || !Number.isFinite(item.maxZ)) {
		throw new RangeError(`BSP_ITEM_INVALID:${item.id}`);
	}
	if (item.minX > item.maxX || item.minZ > item.maxZ) {
		throw new RangeError(`BSP_ITEM_BOUNDS_INVERTED:${item.id}`);
	}
	if (item.massKg !== undefined && (!Number.isFinite(item.massKg) || item.massKg < 0)) {
		throw new RangeError(`BSP_ITEM_MASS_INVALID:${item.id}`);
	}
}

export function buildBspTreeV1(
	rawItems: readonly BspItemInputV1[],
	options: { maxLeafItems?: number; maxDepth?: number } = {}
): BspTreeV1 {
	const maxLeafItems = options.maxLeafItems ?? 1;
	const maxDepth = options.maxDepth ?? 16;
	if (!Number.isInteger(maxLeafItems) || maxLeafItems < 1) throw new RangeError('BSP_MAX_LEAF_INVALID');
	if (!Number.isInteger(maxDepth) || maxDepth < 1) throw new RangeError('BSP_MAX_DEPTH_INVALID');

	const items = rawItems.map((it) => {
		validateItem(it);
		return Object.freeze({ ...it });
	});
	const nodes: BspNodeV1[] = [];
	const itemOrder: number[] = [];
	let maxDepthReached = 0;

	const build = (indices: number[], depth: number): number => {
		if (indices.length === 0) return -1;
		if (depth > maxDepthReached) maxDepthReached = depth;

		let minX = Infinity;
		let minZ = Infinity;
		let maxX = -Infinity;
		let maxZ = -Infinity;
		let totalMassKg = 0;
		let hasIllustrative = false;
		for (const i of indices) {
			const it = items[i]!;
			if (it.minX < minX) minX = it.minX;
			if (it.minZ < minZ) minZ = it.minZ;
			if (it.maxX > maxX) maxX = it.maxX;
			if (it.maxZ > maxZ) maxZ = it.maxZ;
			totalMassKg += it.massKg ?? 0;
			if (it.illustrative) hasIllustrative = true;
		}

		const nodeIndex = nodes.length;
		// Reserve slot so parent always precedes children in array order (good cache locality).
		nodes.push({
			index: nodeIndex,
			normalX: 1,
			normalZ: 0,
			splitOffset: 0,
			minX,
			minZ,
			maxX,
			maxZ,
			frontChild: -1,
			backChild: -1,
			itemStart: 0,
			itemCount: 0,
			flags: hasIllustrative ? BSP_FLAG_HAS_ILLUSTRATIVE_V1 : 0,
			totalMassKg
		});

		const makeLeaf = () => {
			const itemStart = itemOrder.length;
			for (const i of indices) itemOrder.push(i);
			nodes[nodeIndex] = Object.freeze({
				...nodes[nodeIndex]!,
				itemStart,
				itemCount: indices.length,
				flags: BSP_FLAG_LEAF_V1 | (hasIllustrative ? BSP_FLAG_HAS_ILLUSTRATIVE_V1 : 0)
			});
			return nodeIndex;
		};

		if (indices.length <= maxLeafItems || depth >= maxDepth) {
			return makeLeaf();
		}

		const spanX = maxX - minX;
		const spanZ = maxZ - minZ;
		const splitAxis: 'x' | 'z' = spanX >= spanZ ? 'x' : 'z';
		const center = (i: number) => {
			const it = items[i]!;
			return splitAxis === 'x' ? 0.5 * (it.minX + it.maxX) : 0.5 * (it.minZ + it.maxZ);
		};

		const sorted = [...indices].sort((a, b) => center(a) - center(b) || a - b);
		const mid = Math.floor(sorted.length / 2);
		const leftCenter = center(sorted[mid - 1]!);
		const rightCenter = center(sorted[mid]!);
		// Degenerate coincident centers: emit leaf rather than recursing infinitely.
		if (Math.abs(rightCenter - leftCenter) < 1e-9 && center(sorted[0]!) === center(sorted[sorted.length - 1]!)) {
			return makeLeaf();
		}

		const splitOffset = 0.5 * (leftCenter + rightCenter);
		const backIndices = sorted.slice(0, mid);
		const frontIndices = sorted.slice(mid);
		if (backIndices.length === 0 || frontIndices.length === 0) {
			return makeLeaf();
		}

		const backChild = build(backIndices, depth + 1);
		const frontChild = build(frontIndices, depth + 1);
		nodes[nodeIndex] = Object.freeze({
			...nodes[nodeIndex]!,
			normalX: splitAxis === 'x' ? 1 : 0,
			normalZ: splitAxis === 'z' ? 1 : 0,
			splitOffset,
			frontChild,
			backChild
		});
		return nodeIndex;
	};

	if (items.length > 0) {
		build(items.map((_, i) => i), 0);
	}

	const packedBytes = nodes.length * BSP_NODE_STRIDE_BYTES_V1;
	return Object.freeze({
		revision: BSP_TREE_REVISION_V1,
		nodes: Object.freeze(nodes),
		itemOrder: Object.freeze(itemOrder),
		items: Object.freeze(items),
		maxDepthReached,
		packedBytes,
		cacheTier: classifyBspCacheTierV1(packedBytes)
	});
}

/**
 * Doom-style recursive traversal from a viewer XZ coordinate.
 * - `frontToBack`: nearest partition side first (ideal for early-Z / occlusion culling).
 * - `backToFront`: farthest partition side first (painter-order alpha compositing).
 */
export function walkBspItemIndicesV1(
	tree: Pick<BspTreeV1, 'nodes' | 'itemOrder'>,
	viewerXZ: readonly [number, number],
	order: 'frontToBack' | 'backToFront' = 'frontToBack'
): number[] {
	if (tree.nodes.length === 0) return [];
	const [vx, vz] = viewerXZ;
	if (!Number.isFinite(vx) || !Number.isFinite(vz)) {
		throw new RangeError('BSP_VIEWER_NOT_FINITE');
	}
	const out: number[] = [];
	const visit = (idx: number) => {
		if (idx < 0 || idx >= tree.nodes.length) return;
		const node = tree.nodes[idx]!;
		if ((node.flags & BSP_FLAG_LEAF_V1) !== 0) {
			for (let i = 0; i < node.itemCount; i++) {
				out.push(tree.itemOrder[node.itemStart + i]!);
			}
			return;
		}
		const side = node.normalX * vx + node.normalZ * vz - node.splitOffset;
		const nearChild = side >= 0 ? node.frontChild : node.backChild;
		const farChild = side >= 0 ? node.backChild : node.frontChild;
		if (order === 'frontToBack') {
			visit(nearChild);
			visit(farChild);
		} else {
			visit(farChild);
			visit(nearChild);
		}
	};
	visit(0);
	return out;
}

export function walkBspIdsV1(
	tree: BspTreeV1,
	viewerXZ: readonly [number, number],
	order: 'frontToBack' | 'backToFront' = 'frontToBack'
): string[] {
	return walkBspItemIndicesV1(tree, viewerXZ, order).map((i) => tree.items[i]!.id);
}

export interface BspViewCandidateV1 {
	readonly id: string;
	readonly position: readonly [number, number, number];
	readonly size: readonly [number, number, number];
}

export interface BspVisibleCandidateV1 {
	readonly id: string;
	readonly distance: number;
	/** Position in the existing front-to-back BSP traversal; it is a tie-breaker, not a distance. */
	readonly bspRank: number;
}

/** Rank already-authored scene items for view-context retrieval; frustum tests are supplied by the renderer owner. */
export function retrieveBspVisibleCandidatesV1(
	tree: BspTreeV1,
	viewerPosition: readonly [number, number, number],
	candidates: readonly BspViewCandidateV1[],
	intersectsViewFrustum: (candidate: BspViewCandidateV1) => boolean,
	maxResults = 32
): BspVisibleCandidateV1[] {
	if (!viewerPosition.every(Number.isFinite)) throw new RangeError('BSP_VIEWER_NOT_FINITE');
	if (!Number.isInteger(maxResults) || maxResults < 0 || maxResults > 4096) throw new RangeError('BSP_RESULT_LIMIT_INVALID');
	const candidateById = new Map<string, BspViewCandidateV1>();
	for (const candidate of candidates) {
		if (!candidate.id || candidateById.has(candidate.id) ||
			![...candidate.position, ...candidate.size].every(Number.isFinite) || candidate.size.some((value) => value < 0)) {
			throw new RangeError(`BSP_VIEW_CANDIDATE_INVALID:${candidate.id}`);
		}
		candidateById.set(candidate.id, candidate);
	}
	const traversalRank = new Map(walkBspIdsV1(tree, [viewerPosition[0], viewerPosition[2]], 'frontToBack').map((id, rank) => [id, rank]));
	return [...candidateById.values()]
		.filter((candidate) => traversalRank.has(candidate.id) && intersectsViewFrustum(candidate))
		.map((candidate) => ({
			id: candidate.id,
			distance: Math.hypot(
				candidate.position[0] - viewerPosition[0],
				candidate.position[1] - viewerPosition[1],
				candidate.position[2] - viewerPosition[2]
			),
			bspRank: traversalRank.get(candidate.id)!
		}))
		.sort((a, b) => a.distance - b.distance || a.bspRank - b.bspRank || a.id.localeCompare(b.id))
		.slice(0, maxResults);
}

/** Convenience adapter from center+size scene primitives (`PromptBlockoutItemV1` / Three.js boxes). */
export function buildBspFromCenteredBoxesV1(
	entries: readonly {
		readonly id: string;
		readonly position: readonly [number, number, number];
		readonly size: readonly [number, number, number];
		readonly illustrative?: boolean;
		readonly massKg?: number;
	}[]
): BspTreeV1 {
	return buildBspTreeV1(
		entries.map((entry) => ({
			id: entry.id,
			minX: entry.position[0] - Math.abs(entry.size[0]) / 2,
			maxX: entry.position[0] + Math.abs(entry.size[0]) / 2,
			minZ: entry.position[2] - Math.abs(entry.size[2]) / 2,
			maxZ: entry.position[2] + Math.abs(entry.size[2]) / 2,
			illustrative: entry.illustrative,
			massKg: entry.massKg
		}))
	);
}

/**
 * Pack BSP nodes into a contiguous 64-byte-stride little-endian ArrayBuffer (1 cache line / node).
 * Reserved tail bytes `52..63` are explicitly zeroed.
 */
export function packBspNodes64BV1(nodes: readonly BspNodeV1[]): ArrayBuffer {
	const buffer = new ArrayBuffer(nodes.length * BSP_NODE_STRIDE_BYTES_V1);
	const view = new DataView(buffer);
	for (let i = 0; i < nodes.length; i++) {
		const n = nodes[i]!;
		const off = i * BSP_NODE_STRIDE_BYTES_V1;
		view.setFloat32(off + 0, n.normalX, true);
		view.setFloat32(off + 4, n.normalZ, true);
		view.setFloat32(off + 8, n.splitOffset, true);
		view.setFloat32(off + 12, n.minX, true);
		view.setFloat32(off + 16, n.minZ, true);
		view.setFloat32(off + 20, n.maxX, true);
		view.setFloat32(off + 24, n.maxZ, true);
		view.setInt32(off + 28, n.frontChild, true);
		view.setInt32(off + 32, n.backChild, true);
		view.setInt32(off + 36, n.itemStart, true);
		view.setInt32(off + 40, n.itemCount, true);
		view.setUint32(off + 44, n.flags >>> 0, true);
		view.setFloat32(off + 48, n.totalMassKg, true);
		// bytes 52..63 remain zeroed reserved padding
	}
	return buffer;
}

/** Fail-closed decode of a 64-byte-stride BSP node buffer. */
export function unpackBspNodes64BV1(buffer: ArrayBufferLike): BspNodeV1[] {
	if (buffer.byteLength % BSP_NODE_STRIDE_BYTES_V1 !== 0) {
		throw new RangeError(`BSP_BUFFER_STRIDE_MISALIGNED:${buffer.byteLength}`);
	}
	const view = new DataView(buffer);
	const bytes = new Uint8Array(buffer);
	const count = buffer.byteLength / BSP_NODE_STRIDE_BYTES_V1;
	const out: BspNodeV1[] = [];
	for (let i = 0; i < count; i++) {
		const off = i * BSP_NODE_STRIDE_BYTES_V1;
		for (let r = 52; r < 64; r++) {
			if (bytes[off + r] !== 0) {
				throw new Error(`BSP_RESERVED_BYTES_NONZERO:node=${i},byte=${r}`);
			}
		}
		out.push(
			Object.freeze({
				index: i,
				normalX: view.getFloat32(off + 0, true),
				normalZ: view.getFloat32(off + 4, true),
				splitOffset: view.getFloat32(off + 8, true),
				minX: view.getFloat32(off + 12, true),
				minZ: view.getFloat32(off + 16, true),
				maxX: view.getFloat32(off + 20, true),
				maxZ: view.getFloat32(off + 24, true),
				frontChild: view.getInt32(off + 28, true),
				backChild: view.getInt32(off + 32, true),
				itemStart: view.getInt32(off + 36, true),
				itemCount: view.getInt32(off + 40, true),
				flags: view.getUint32(off + 44, true),
				totalMassKg: view.getFloat32(off + 48, true)
			})
		);
	}
	return out;
}
