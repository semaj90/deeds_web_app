// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	BSP_FLAG_HAS_ILLUSTRATIVE_V1,
	BSP_NODE_STRIDE_BYTES_V1,
	buildBspFromCenteredBoxesV1,
	buildBspTreeV1,
	classifyBspCacheTierV1,
	inspectBspCacheBudgetV1,
	packBspNodes64BV1,
	retrieveBspVisibleCandidatesV1,
	unpackBspNodes64BV1,
	walkBspIdsV1
} from './bsp-tree-v1.js';

describe('bsp-tree-v1', () => {
	const quadrants = [
		{ id: 'nw', minX: -10, maxX: -8, minZ: -10, maxZ: -8, massKg: 120 },
		{ id: 'ne', minX: 8, maxX: 10, minZ: -10, maxZ: -8, illustrative: true, massKg: 40 },
		{ id: 'sw', minX: -10, maxX: -8, minZ: 8, maxZ: 10, massKg: 200 },
		{ id: 'se', minX: 8, maxX: 10, minZ: 8, maxZ: 10, massKg: 60 }
	];

	it('walks Doom-style front-to-back nearest-first from every quadrant and reverses back-to-front', () => {
		const tree = buildBspTreeV1(quadrants);
		expect(walkBspIdsV1(tree, [-9, -9], 'frontToBack')[0]).toBe('nw');
		expect(walkBspIdsV1(tree, [9, -9], 'frontToBack')[0]).toBe('ne');
		expect(walkBspIdsV1(tree, [-9, 9], 'frontToBack')[0]).toBe('sw');
		expect(walkBspIdsV1(tree, [9, 9], 'frontToBack')[0]).toBe('se');

		for (const viewer of [
			[-9, -9],
			[9, -9],
			[-9, 9],
			[9, 9]
		] as const) {
			const f2b = walkBspIdsV1(tree, viewer, 'frontToBack');
			const b2f = walkBspIdsV1(tree, viewer, 'backToFront');
			expect(b2f).toEqual([...f2b].reverse());
			expect(new Set(f2b).size).toBe(4);
		}
	});

	it('packs nodes at exact 64-byte stride, round-trips cleanly, and fails closed on non-zero reserved tail bytes', () => {
		const tree = buildBspTreeV1(quadrants);
		expect(BSP_NODE_STRIDE_BYTES_V1).toBe(64);
		const buf = packBspNodes64BV1(tree.nodes);
		expect(buf.byteLength).toBe(tree.nodes.length * 64);

		const decoded = unpackBspNodes64BV1(buf);
		expect(decoded).toEqual(tree.nodes);
		expect((decoded[0]!.flags & BSP_FLAG_HAS_ILLUSTRATIVE_V1) !== 0).toBe(true);
		expect(decoded[0]!.totalMassKg).toBeCloseTo(420, 5);

		// Corrupt reserved tail byte -> fail closed
		new Uint8Array(buf)[63] = 0x7f;
		expect(() => unpackBspNodes64BV1(buf)).toThrow('BSP_RESERVED_BYTES_NONZERO');

		// Misaligned buffer length -> fail closed
		expect(() => unpackBspNodes64BV1(new ArrayBuffer(65))).toThrow('BSP_BUFFER_STRIDE_MISALIGNED');
	});

	it('classifies Intel i7-11700F cache tiers honestly without claiming JS base-address alignment', () => {
		const tree = buildBspTreeV1(quadrants);
		const report = inspectBspCacheBudgetV1(tree);
		expect(report.tier).toBe('L1D_FIT');
		expect(report.strideAlignmentBytes).toBe(64);
		expect(report.baseAddressAlignmentGuaranteed).toBe(false);
		expect(report.webgpuRowPitchBytes % 256).toBe(0);

		expect(classifyBspCacheTierV1(64)).toBe('L1D_FIT');
		expect(classifyBspCacheTierV1(64 * 1024)).toBe('L2_FIT');
		expect(classifyBspCacheTierV1(1024 * 1024)).toBe('L3_FIT');
		expect(classifyBspCacheTierV1(16 * 1024 * 1024)).toBe('DRAM');
	});

	it('handles empty, single, and coincident degenerate items cleanly', () => {
		const empty = buildBspTreeV1([]);
		expect(empty.nodes).toHaveLength(0);
		expect(walkBspIdsV1(empty, [0, 0])).toEqual([]);

		const single = buildBspTreeV1([{ id: 'only', minX: -1, maxX: 1, minZ: -1, maxZ: 1 }]);
		expect(walkBspIdsV1(single, [5, 5])).toEqual(['only']);

		const same = buildBspTreeV1([
			{ id: 'a', minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
			{ id: 'b', minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
			{ id: 'c', minX: -1, maxX: 1, minZ: -1, maxZ: 1 }
		]);
		expect(new Set(walkBspIdsV1(same, [0, 0]))).toEqual(new Set(['a', 'b', 'c']));
	});

	it('builds cleanly from centered blockout boxes', () => {
		const tree = buildBspFromCenteredBoxesV1([
			{ id: 'canopy', position: [0, 4, 0], size: [10, 0.6, 6], illustrative: false, massKg: 800 },
			{ id: 'hedge_e', position: [12, 0.6, 0], size: [2, 1.2, 1], illustrative: true, massKg: 25 },
			{ id: 'sedan', position: [-6, 0.75, 2], size: [2, 1.5, 4.2], illustrative: false, massKg: 1450 }
		]);
		expect(walkBspIdsV1(tree, [-10, 2], 'frontToBack')[0]).toBe('sedan');
		expect(walkBspIdsV1(tree, [15, 0], 'frontToBack')[0]).toBe('hedge_e');
	});

	it('filters by the renderer frustum and ranks near candidates with BSP rank only as a tie-breaker', () => {
		const candidates = [
			{ id: 'near', position: [1, 0, 0] as const, size: [1, 1, 1] as const },
			{ id: 'far', position: [8, 0, 0] as const, size: [1, 1, 1] as const },
			{ id: 'outside', position: [0, 0, 0] as const, size: [1, 1, 1] as const }
		];
		const tree = buildBspFromCenteredBoxesV1(candidates);
		const visible = retrieveBspVisibleCandidatesV1(tree, [0, 0, 0], candidates, (item) => item.id !== 'outside', 2);
		expect(visible.map(({ id }) => id)).toEqual(['near', 'far']);
		expect(visible.map(({ distance }) => distance)).toEqual([1, 8]);
		expect(visible[0]!.bspRank).toBeGreaterThanOrEqual(0);
	});

	it('rejects malformed candidates and unbounded result requests', () => {
		const tree = buildBspTreeV1([{ id: 'a', minX: 0, maxX: 1, minZ: 0, maxZ: 1 }]);
		const candidate = { id: 'a', position: [0, 0, 0] as const, size: [1, 1, 1] as const };
		expect(() => retrieveBspVisibleCandidatesV1(tree, [0, 0, 0], [candidate, candidate], () => true)).toThrow('BSP_VIEW_CANDIDATE_INVALID:a');
		expect(() => retrieveBspVisibleCandidatesV1(tree, [0, 0, 0], [candidate], () => true, 4097)).toThrow('BSP_RESULT_LIMIT_INVALID');
	});
});
