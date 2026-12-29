import { describe, expect, it } from 'vitest';
import { buildDemoBspTreeV1, computeBspTraversalSnapshotV1 } from './bsp-viz-v1.js';

describe('bsp-viz-v1', () => {
	it('traces Doom front-to-back nearest leaf path and reverses for back-to-front', () => {
		const tree = buildDemoBspTreeV1();
		const front = computeBspTraversalSnapshotV1(tree, [-5, -5], 'frontToBack');
		const back = computeBspTraversalSnapshotV1(tree, [-5, -5], 'backToFront');

		expect(front.visitIds).toHaveLength(4);
		expect(front.visitIds[0]).toBe('zone-1-sw');
		expect(back.visitIds[back.visitIds.length - 1]).toBe('zone-1-sw');
		expect(front.visitRankById['zone-1-sw']).toBe(1);
		expect(front.activePathNodeIndices[0]).toBe(0);
		expect(front.activePathNodeIndices).toContain(front.nearestLeafIndex);
		expect(front.splitSegments.length).toBe(3);
		expect(front.budget.tier).toBe('L1D_FIT');
		expect(front.budget.nodeStrideBytes).toBe(64);
	});

	it('updates nearest leaf when viewer moves across X/Z split planes', () => {
		const tree = buildDemoBspTreeV1();
		const ne = computeBspTraversalSnapshotV1(tree, [6, 6], 'frontToBack');
		const se = computeBspTraversalSnapshotV1(tree, [6, -6], 'frontToBack');
		expect(ne.visitIds[0]).toBe('zone-4-ne');
		expect(se.visitIds[0]).toBe('zone-2-se');
		expect(ne.nearestLeafIndex).not.toBe(se.nearestLeafIndex);
	});
});
