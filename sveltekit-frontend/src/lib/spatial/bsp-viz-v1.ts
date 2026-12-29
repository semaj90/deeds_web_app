/**
 * Pure Doom-style XZ BSP visualization & traversal-path tracer (v1).
 *
 * Reuses `$lib/spatial/bsp-tree-v1.ts` — zero new tree engine, zero DOM/WebGL side effects.
 * Computes 2D XZ split segments, binary-tree node coordinates, active root-to-nearest-leaf
 * branch highlights, and front-to-back vs back-to-front visit order for SVG rendering.
 */
import {
	BSP_FLAG_LEAF_V1,
	buildBspTreeV1,
	inspectBspCacheBudgetV1,
	type BspCacheBudgetReportV1,
	type BspItemInputV1,
	type BspTreeV1
} from './bsp-tree-v1.js';

export const BSP_DEMO_ZONES_V1: readonly BspItemInputV1[] = Object.freeze([
	{ id: 'zone-1-sw', minX: -10, minZ: -10, maxX: -0.4, maxZ: -0.4, massKg: 120 },
	{ id: 'zone-2-se', minX: 0.4, minZ: -10, maxX: 10, maxZ: -0.4, massKg: 240 },
	{ id: 'zone-3-nw', minX: -10, minZ: 0.4, maxX: -0.4, maxZ: 10, massKg: 180 },
	{ id: 'zone-4-ne', minX: 0.4, minZ: 0.4, maxX: 10, maxZ: 10, massKg: 95 }
]);

export interface BspSplitSegmentV1 {
	readonly nodeIndex: number;
	readonly x1: number;
	readonly z1: number;
	readonly x2: number;
	readonly z2: number;
	readonly isActivePath: boolean;
}

export interface BspTreeLayoutNodeV1 {
	readonly index: number;
	readonly depth: number;
	readonly x: number;
	readonly y: number;
	readonly parentIndex: number | null;
	readonly isLeaf: boolean;
	readonly isOnNearestPath: boolean;
	readonly axisLabel: 'X' | 'Z' | 'LEAF';
	readonly itemId: string | null;
	readonly visitRank: number | null;
}

export interface BspTraversalSnapshotV1 {
	readonly viewerXZ: readonly [number, number];
	readonly order: 'frontToBack' | 'backToFront';
	readonly visitIds: readonly string[];
	readonly visitRankById: Readonly<Record<string, number>>;
	readonly nearestLeafIndex: number;
	readonly activePathNodeIndices: readonly number[];
	readonly splitSegments: readonly BspSplitSegmentV1[];
	readonly treeLayout: readonly BspTreeLayoutNodeV1[];
	readonly budget: BspCacheBudgetReportV1;
	readonly bounds: { readonly minX: number; readonly minZ: number; readonly maxX: number; readonly maxZ: number };
}

export function buildDemoBspTreeV1(): BspTreeV1 {
	return buildBspTreeV1(BSP_DEMO_ZONES_V1, { maxLeafItems: 1, maxDepth: 8 });
}

/**
 * Trace exact root-to-nearest-leaf branch + full traversal order for a viewer `(x, z)` coordinate.
 */
export function computeBspTraversalSnapshotV1(
	tree: BspTreeV1,
	viewerXZ: readonly [number, number],
	order: 'frontToBack' | 'backToFront' = 'frontToBack'
): BspTraversalSnapshotV1 {
	const budget = inspectBspCacheBudgetV1(tree);
	if (tree.nodes.length === 0) {
		return {
			viewerXZ,
			order,
			visitIds: [],
			visitRankById: {},
			nearestLeafIndex: -1,
			activePathNodeIndices: [],
			splitSegments: [],
			treeLayout: [],
			budget,
			bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 }
		};
	}

	const [vx, vz] = viewerXZ;
	const activeSet = new Set<number>();
	let nearestLeafIndex = 0;

	// Trace the greedy near-side branch (Doom's first visited leaf from viewer XZ).
	let cur = 0;
	while (cur >= 0 && cur < tree.nodes.length) {
		activeSet.add(cur);
		const node = tree.nodes[cur]!;
		if ((node.flags & BSP_FLAG_LEAF_V1) !== 0) {
			nearestLeafIndex = cur;
			break;
		}
		const side = node.normalX * vx + node.normalZ * vz - node.splitOffset;
		cur = side >= 0 ? node.frontChild : node.backChild;
	}

	// Full ordered leaf visit list
	const visitIds: string[] = [];
	const visitRankById: Record<string, number> = {};
	const visitLeafOrder = (idx: number) => {
		if (idx < 0 || idx >= tree.nodes.length) return;
		const node = tree.nodes[idx]!;
		if ((node.flags & BSP_FLAG_LEAF_V1) !== 0) {
			for (let i = 0; i < node.itemCount; i++) {
				const item = tree.items[tree.itemOrder[node.itemStart + i]!];
				if (item) {
					visitIds.push(item.id);
					visitRankById[item.id] = visitIds.length;
				}
			}
			return;
		}
		const side = node.normalX * vx + node.normalZ * vz - node.splitOffset;
		const near = side >= 0 ? node.frontChild : node.backChild;
		const far = side >= 0 ? node.backChild : node.frontChild;
		if (order === 'frontToBack') {
			visitLeafOrder(near);
			visitLeafOrder(far);
		} else {
			visitLeafOrder(far);
			visitLeafOrder(near);
		}
	};
	visitLeafOrder(0);

	// Binary tree SVG coordinates (normalized 0..100 horizontally, depth-stepped vertically)
	const treeLayout: BspTreeLayoutNodeV1[] = [];
	const splitSegments: BspSplitSegmentV1[] = [];
	const maxDepth = Math.max(1, tree.maxDepthReached);

	const place = (
		idx: number,
		depth: number,
		xMin: number,
		xMax: number,
		parentIndex: number | null
	) => {
		if (idx < 0 || idx >= tree.nodes.length) return;
		const node = tree.nodes[idx]!;
		const isLeaf = (node.flags & BSP_FLAG_LEAF_V1) !== 0;
		const x = 0.5 * (xMin + xMax);
		const y = 16 + (depth / maxDepth) * 68;
		const itemId = isLeaf && node.itemCount > 0
			? (tree.items[tree.itemOrder[node.itemStart]!]?.id ?? null)
			: null;

		treeLayout.push({
			index: node.index,
			depth,
			x,
			y,
			parentIndex,
			isLeaf,
			isOnNearestPath: activeSet.has(node.index),
			axisLabel: isLeaf ? 'LEAF' : Math.abs(node.normalX) >= Math.abs(node.normalZ) ? 'X' : 'Z',
			itemId,
			visitRank: itemId ? (visitRankById[itemId] ?? null) : null
		});

		if (!isLeaf) {
			if (Math.abs(node.normalX) >= Math.abs(node.normalZ)) {
				splitSegments.push({
					nodeIndex: node.index,
					x1: node.splitOffset,
					z1: node.minZ,
					x2: node.splitOffset,
					z2: node.maxZ,
					isActivePath: activeSet.has(node.index)
				});
			} else {
				splitSegments.push({
					nodeIndex: node.index,
					x1: node.minX,
					z1: node.splitOffset,
					x2: node.maxX,
					z2: node.splitOffset,
					isActivePath: activeSet.has(node.index)
				});
			}
			place(node.backChild, depth + 1, xMin, x, node.index);
			place(node.frontChild, depth + 1, x, xMax, node.index);
		}
	};
	place(0, 0, 8, 92, null);

	const root = tree.nodes[0]!;
	return {
		viewerXZ,
		order,
		visitIds,
		visitRankById,
		nearestLeafIndex,
		activePathNodeIndices: [...activeSet],
		splitSegments,
		treeLayout,
		budget,
		bounds: { minX: root.minX, minZ: root.minZ, maxX: root.maxX, maxZ: root.maxZ }
	};
}
