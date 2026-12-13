import { describe, expect, it } from 'vitest';
import type { NumericalOrdinalAssignmentJoinV1 } from '../analysis/numerical-ordinal-assignment-adapter-v1.js';
import type { CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import type { PrefillRowV1 } from '../kanban/kanban-dag-prefill-v1.js';
import { planKmeansConflictFreeCohortsV1, radixSortTopologyPairsV1 } from './kmeans-batch-cohort-planner-v1.js';

const WORKSPACE_REV = `sha256:${'a'.repeat(64)}`;
const REP_REV = `sha256:${'b'.repeat(64)}`;
const ASSIGN_REV = `sha256:${'c'.repeat(64)}`;
const SOURCE_REV = `sha256:${'d'.repeat(64)}`;
const MAP_CHECKSUM = `sha256:${'e'.repeat(64)}`;
const SNAP_REV = `sha256:${'f'.repeat(64)}`;

function makeRow(taskId: string, changeId = 'chg-1'): PrefillRowV1 {
	return {
		canonicalTaskKey: `${changeId}:${taskId}`,
		changeId,
		taskId,
		taskTitle: `Fix ${taskId}`,
		taskStatus: 'OPEN',
		status: 'OPEN',
		priority: 1,
		clusterId: 0,
		mortonCode: 10,
		finalScore: 0.9,
		targetRoute: '/admin/atlas',
		evidenceRefs: [],
	} as unknown as PrefillRowV1;
}

describe('kmeans-batch-cohort-planner-v1', () => {
	const ordinalMap: CandidateOrdinalMapV1 = {
		schema: 'atlas.candidate-ordinal-map.v1',
		workspaceRevision: WORKSPACE_REV,
		candidateSnapshotRevision: SNAP_REV,
		ordinalMapChecksum: MAP_CHECKSUM,
		candidates: [
			{
				candidateOrdinal: 0,
				packetKey: 'pkt-0',
				sourceRef: 'src/a.ts',
				sourceRevision: SOURCE_REV,
			},
			{
				candidateOrdinal: 1,
				packetKey: 'pkt-1',
				sourceRef: 'src/b.ts',
				sourceRevision: SOURCE_REV,
			},
			{
				candidateOrdinal: 2,
				packetKey: 'pkt-2',
				sourceRef: 'src/c.ts',
				sourceRevision: SOURCE_REV,
			},
		],
		canonicalAuthority: false,
		writesPerformed: false,
	} as unknown as CandidateOrdinalMapV1;

	const assignmentJoin: NumericalOrdinalAssignmentJoinV1 = {
		schema: 'atlas.numerical-ordinal-assignment-join.v1',
		status: 'QUALIFIED_PROPOSAL',
		assignmentRevision: ASSIGN_REV,
		artifactSha256: `sha256:${'1'.repeat(64)}`,
		candidateSnapshotRevision: SNAP_REV,
		ordinalMapChecksum: MAP_CHECKSUM,
		workspaceRevision: WORKSPACE_REV,
		representationRevision: REP_REV,
		inputMatrixChecksum: `sha256:${'2'.repeat(64)}`,
		assignments: [
			{ candidateOrdinal: 0, kmeansClusterId: 2, somRow: null, somColumn: null, somBmuId: null },
			{ candidateOrdinal: 1, kmeansClusterId: 2, somRow: null, somColumn: null, somBmuId: null },
			{ candidateOrdinal: 2, kmeansClusterId: 5, somRow: null, somColumn: null, somBmuId: null },
		],
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		promotionEligible: false,
	};

	it('groups tasks into KMeans cluster cohorts and partitions conflict-free workers', () => {
		const rows = [
			makeRow('t1'),
			makeRow('t2'),
			makeRow('t3'),
			makeRow('t4'),
		];
		const plan = planKmeansConflictFreeCohortsV1({
			assignmentJoin,
			ordinalMap,
			rows,
			ownedFilesByKey: {
				'chg-1:t1': ['src/a.ts'],
				'chg-1:t2': ['src/b.ts'],
				'chg-1:t3': ['src/c.ts'],
				'chg-1:t4': ['src/unindexed.ts'],
			},
		});

		expect(plan.canonicalAuthority).toBe(false);
		expect(plan.writesPerformed).toBe(false);
		expect(plan.clusterIsIdentityOrAuthority).toBe(false);
		expect(plan.clusteredTasks).toBe(3);
		expect(plan.unclusteredTasks).toBe(1);
		expect(plan.cohorts.map((c) => c.clusterKey)).toEqual([
			'cluster-2',
			'cluster-5',
			'unclustered',
		]);
		expect(plan.cohorts[0].taskKeys).toEqual(['chg-1:t1', 'chg-1:t2']);
		expect(plan.cohorts[0].partition.workerA.length).toBe(1);
		expect(plan.cohorts[0].partition.workerB.length).toBe(1);
		expect(plan.planChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('rejects mismatched ordinalMapChecksum or workspaceRevision', () => {
		expect(() =>
			planKmeansConflictFreeCohortsV1({
				assignmentJoin,
				ordinalMap: { ...ordinalMap, ordinalMapChecksum: `sha256:${'9'.repeat(64)}` },
				rows: [makeRow('t1')],
				ownedFilesByKey: {},
			}),
		).toThrow('KMEANS_ORDINAL_MAP_CHECKSUM_MISMATCH');

		expect(() =>
			planKmeansConflictFreeCohortsV1({
				assignmentJoin,
				ordinalMap: { ...ordinalMap, workspaceRevision: `sha256:${'8'.repeat(64)}` },
				rows: [makeRow('t1')],
				ownedFilesByKey: {},
			}),
		).toThrow('KMEANS_WORKSPACE_REVISION_MISMATCH');
	});

	it('detects cross-cluster file conflicts globally and computes task-to-cluster affinities', () => {
		const plan = planKmeansConflictFreeCohortsV1({
			assignmentJoin,
			ordinalMap,
			rows: [makeRow('tA'), makeRow('tB')],
			ownedFilesByKey: {
				'chg-1:tA': ['src/a.ts', 'src/shared.ts'],
				'chg-1:tB': ['src/c.ts', 'src/shared.ts'],
			},
		});
		expect(plan.crossClusterConflictFiles).toEqual(['src/shared.ts']);
		expect(plan.globalConflictPartition.workerA.length + plan.globalConflictPartition.workerB.length).toBe(1);
		expect(plan.globalConflictPartition.disjointVerified).toBe(true);
		expect(plan.globalConflictPartition.skippedConflicts).toEqual(['chg-1:tB']);
		expect(plan.taskClusterAffinities['chg-1:tA']).toEqual({ '2': 1 });
		expect(plan.taskClusterAffinities['chg-1:tB']).toEqual({ '5': 1 });
	});

	it('sorts 64-bit BigInt radix topology keys losslessly and rejects duplicates/overflow', () => {
		const sorted = radixSortTopologyPairsV1({
			kmeansClusterIds: [1, 0, 1],
			somBmuIds: [2, 9, 2],
			candidateOrdinals: [7, 8, 1],
		});
		expect(sorted.map((s) => s.candidateOrdinal)).toEqual([8, 1, 7]);
		expect(sorted[0].compositeKeyHex).toBe('0x0000000900000008');
		expect(() =>
			radixSortTopologyPairsV1({ kmeansClusterIds: [0, 0], somBmuIds: [1, 1], candidateOrdinals: [5, 5] }),
		).toThrow('SOM_RADIX_CANDIDATE_ORDINALS_MUST_BE_UNIQUE');
		expect(() =>
			radixSortTopologyPairsV1({ kmeansClusterIds: [0], somBmuIds: [400], candidateOrdinals: [1] }),
		).toThrow('SOM_BMU_ID_OUT_OF_RANGE');
	});
});
