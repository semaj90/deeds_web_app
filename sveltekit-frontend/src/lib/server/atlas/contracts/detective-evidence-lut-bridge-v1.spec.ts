import { describe, expect, it } from 'vitest';
import {
	compressEvidenceGraphToIrreducibleV1,
	packDetectiveLutShorttableV1,
	unpackDetectiveLutShorttableV1,
} from './detective-evidence-lut-bridge-v1.js';

describe('detective-evidence-lut-bridge-v1', () => {
	it('contracts degree-2 pass-through nodes and builds deterministic BFS layers', () => {
		const graph = compressEvidenceGraphToIrreducibleV1({
			rootId: 'obs_cam_2205',
			nodes: [
				{ id: 'obs_cam_2205', label: 'Hallway Clip', kind: 'OBSERVATION' },
				{ id: 'relay_frame_1', label: 'Intermediate Frame Relay', kind: 'OBSERVATION' },
				{ id: 'hyp_a', label: 'Moved through hallway', kind: 'HYPOTHESIS' },
				{ id: 'hyp_b', label: 'Camera jitter', kind: 'HYPOTHESIS' },
				{ id: 'hyp_c', label: 'Insufficient evidence', kind: 'HYPOTHESIS' },
			],
			edges: [
				{ from: 'obs_cam_2205', to: 'relay_frame_1', relation: 'LINKS' },
				{ from: 'relay_frame_1', to: 'hyp_a', relation: 'SUPPORTS' },
				{ from: 'obs_cam_2205', to: 'hyp_b', relation: 'SUPPORTS' },
				{ from: 'obs_cam_2205', to: 'hyp_c', relation: 'SUPPORTS' },
			],
		});

		expect(graph.originalNodeCount).toBe(5);
		expect(graph.irreducibleNodeCount).toBe(4);
		expect(graph.nodes.some((n) => n.id === 'relay_frame_1')).toBe(false);
		expect(graph.nodes.some((n) => n.contractedPassThroughIds.includes('relay_frame_1'))).toBe(true);
		expect(graph.nodesPerLayer).toEqual([1, 3]);

		const protectedGraph = compressEvidenceGraphToIrreducibleV1({
			rootId: 'obs_cam_2205',
			protectedNodeIds: ['relay_frame_1'],
			nodes: [
				{ id: 'obs_cam_2205', label: 'Hallway Clip', kind: 'OBSERVATION' },
				{ id: 'relay_frame_1', label: 'Protected Witness Frame', kind: 'OBSERVATION' },
				{ id: 'hyp_a', label: 'Moved through hallway', kind: 'HYPOTHESIS' },
			],
			edges: [
				{ from: 'obs_cam_2205', to: 'relay_frame_1', relation: 'LINKS' },
				{ from: 'relay_frame_1', to: 'hyp_a', relation: 'SUPPORTS' },
			],
		});
		expect(protectedGraph.irreducibleNodeCount).toBe(3);
		expect(protectedGraph.nodes.some((n) => n.id === 'relay_frame_1')).toBe(true);
	});

	it('packs and unpacks 8-byte-aligned DLUT binary shorttable round-trip', () => {
		const packed = packDetectiveLutShorttableV1([
			{
				actionId: 'inq_cam_pose',
				title: 'Verify camera pose',
				targetHypothesisIds: ['hyp_a'],
				expectedInfoGain: 0.92,
				evidenceQuality: 0.95,
				cost: 0.1,
				privacyImpact: 0.05,
				requiresHumanApproval: false,
				prerequisiteVerifyAction: true,
				rationale: 'Verify physical motion first',
				utilityScore: 0.8725,
			},
			{
				actionId: 'inq_intent',
				title: 'Intent inquiry',
				targetHypothesisIds: ['hyp_a'],
				expectedInfoGain: 0.2,
				evidenceQuality: 0.2,
				cost: 0.4,
				privacyImpact: 0.8,
				requiresHumanApproval: true,
				prerequisiteVerifyAction: false,
				rationale: 'Premature',
				utilityScore: 0.0,
			},
		]);

		expect(packed.byteLength).toBe(8 + 2 * 8);
		const decoded = unpackDetectiveLutShorttableV1(packed);
		expect(decoded.version).toBe(1);
		expect(decoded.records).toHaveLength(2);
		expect(decoded.records[0].prerequisiteVerifyAction).toBe(true);
		expect(decoded.records[0].requiresHumanApproval).toBe(false);
		expect(decoded.records[0].quantizedScore).toBeCloseTo(0.8725, 4);
		expect(decoded.records[1].requiresHumanApproval).toBe(true);
	});
});
