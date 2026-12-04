/**
 * KMeans Batch Cohort Planner for Agentic Error-Fixing & Task Completions (v1).
 *
 * Composes existing Parent Atlas owners without duplicating clustering, ordinal mapping,
 * or batch partitioning:
 *  - `NumericalOrdinalAssignmentJoinV1` (`../analysis/numerical-ordinal-assignment-adapter-v1.js`)
 *  - `CandidateOrdinalMapV1` (`../features/canonical-candidate-v1.js`)
 *  - `partitionConflictFreePrefillBatchV1` (`../kanban/kanban-dag-prefill-v1.js`)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `clusterIsIdentityOrAuthority: false`
 *  - `kmeansClusterId` is a derived, unsupervised routing/grouping hint only; it never
 *    replaces `sourceRevision`, `workspaceRevision`, or `ATLAS_TASK_EVIDENCE_READ` authorization.
 */
import { createHash } from 'node:crypto';
import type { NumericalOrdinalAssignmentJoinV1 } from '../analysis/numerical-ordinal-assignment-adapter-v1.js';
import type { CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import {
	partitionConflictFreePrefillBatchV1,
	type ConflictFreePrefillPartitionV1,
	type PrefillConflictIdentityV1,
} from '../kanban/kanban-dag-prefill-v1.js';

export const KMEANS_BATCH_COHORT_PLAN_SCHEMA_V1 =
	'atlas.kmeans-batch-cohort-plan.v1' as const;

export type KmeansPrefillRoutingRowV1 = PrefillConflictIdentityV1;

export interface KmeansBatchCohortV1 {
	clusterKey: string;
	kmeansClusterId: number | null;
	clusterRevision: string;
	taskKeys: string[];
	matchedSourceRefs: string[];
	partition: ConflictFreePrefillPartitionV1<KmeansPrefillRoutingRowV1>;
}

export interface KmeansBatchCohortPlanV1 {
	schema: typeof KMEANS_BATCH_COHORT_PLAN_SCHEMA_V1;
	workspaceRevision: string;
	representationRevision: string;
	assignmentRevision: string;
	ordinalMapChecksum: string;
	totalTasks: number;
	clusteredTasks: number;
	unclusteredTasks: number;
	cohorts: KmeansBatchCohortV1[];
	canonicalAuthority: false;
	writesPerformed: false;
	clusterIsIdentityOrAuthority: false;
	planChecksum: string;
}

export function planKmeansConflictFreeCohortsV1(input: {
	assignmentJoin: NumericalOrdinalAssignmentJoinV1;
	ordinalMap: CandidateOrdinalMapV1;
	rows: readonly KmeansPrefillRoutingRowV1[];
	ownedFilesByKey: Readonly<Record<string, readonly string[]>>;
	maxPerWorker?: number;
}): KmeansBatchCohortPlanV1 {
	const { assignmentJoin, ordinalMap, rows, ownedFilesByKey } = input;
	if (
		assignmentJoin.schema !== 'atlas.numerical-ordinal-assignment-join.v1' ||
		assignmentJoin.authority !== 'PROPOSAL_ONLY' ||
		assignmentJoin.canonicalAuthority !== false ||
		assignmentJoin.promotionEligible !== false
	) {
		throw new Error('KMEANS_JOIN_MUST_BE_PROPOSAL_ONLY');
	}
	if (assignmentJoin.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum) {
		throw new Error('KMEANS_ORDINAL_MAP_CHECKSUM_MISMATCH');
	}
	if (assignmentJoin.workspaceRevision !== ordinalMap.workspaceRevision) {
		throw new Error('KMEANS_WORKSPACE_REVISION_MISMATCH');
	}

	const maxPerWorker = input.maxPerWorker ?? 4;
	if (!Number.isSafeInteger(maxPerWorker) || maxPerWorker <= 0) {
		throw new Error('KMEANS_MAX_PER_WORKER_INVALID');
	}

	const clusterByOrdinal = new Map<number, number>();
	for (const row of assignmentJoin.assignments) {
		if (row.kmeansClusterId !== null) {
			clusterByOrdinal.set(row.candidateOrdinal, row.kmeansClusterId);
		}
	}

	const clusterBySourceRef = new Map<string, number>();
	for (const candidate of ordinalMap.candidates) {
		const clusterId = clusterByOrdinal.get(candidate.candidateOrdinal);
		if (clusterId !== undefined && !clusterBySourceRef.has(candidate.sourceRef)) {
			clusterBySourceRef.set(candidate.sourceRef, clusterId);
		}
	}

	const grouped = new Map<
		string,
		{
			kmeansClusterId: number | null;
			rows: KmeansPrefillRoutingRowV1[];
			matchedSourceRefs: Set<string>;
		}
	>();

	let clusteredTasks = 0;
	let unclusteredTasks = 0;

	for (const row of rows) {
		const owned = ownedFilesByKey[row.canonicalTaskKey] ?? [];
		const matchedClusters: number[] = [];
		const matchedRefs: string[] = [];
		for (const fileRef of owned) {
			const cid = clusterBySourceRef.get(fileRef);
			if (cid !== undefined) {
				matchedClusters.push(cid);
				matchedRefs.push(fileRef);
			}
		}

		// Deterministic tie-break: smallest matched clusterId if a task touches multiple clusters
		const assignedCluster =
			matchedClusters.length > 0 ? Math.min(...matchedClusters) : null;
		if (assignedCluster !== null) clusteredTasks += 1;
		else unclusteredTasks += 1;

		const clusterKey =
			assignedCluster !== null ? `cluster-${assignedCluster}` : 'unclustered';
		let bucket = grouped.get(clusterKey);
		if (!bucket) {
			bucket = {
				kmeansClusterId: assignedCluster,
				rows: [],
				matchedSourceRefs: new Set(),
			};
			grouped.set(clusterKey, bucket);
		}
		bucket.rows.push(row);
		for (const ref of matchedRefs) bucket.matchedSourceRefs.add(ref);
	}

	const sortedKeys = [...grouped.keys()].sort((a, b) => {
		if (a === 'unclustered') return 1;
		if (b === 'unclustered') return -1;
		return (
			(grouped.get(a)!.kmeansClusterId ?? 0) -
			(grouped.get(b)!.kmeansClusterId ?? 0)
		);
	});

	const cohorts: KmeansBatchCohortV1[] = sortedKeys.map((clusterKey) => {
		const bucket = grouped.get(clusterKey)!;
		const partition = partitionConflictFreePrefillBatchV1(
			bucket.rows,
			ownedFilesByKey,
			maxPerWorker,
		);
		return {
			clusterKey,
			kmeansClusterId: bucket.kmeansClusterId,
			clusterRevision: assignmentJoin.assignmentRevision,
			taskKeys: bucket.rows.map((r) => r.canonicalTaskKey),
			matchedSourceRefs: [...bucket.matchedSourceRefs].sort(),
			partition,
		};
	});

	const payload = {
		schema: KMEANS_BATCH_COHORT_PLAN_SCHEMA_V1,
		workspaceRevision: assignmentJoin.workspaceRevision,
		representationRevision: assignmentJoin.representationRevision,
		assignmentRevision: assignmentJoin.assignmentRevision,
		ordinalMapChecksum: assignmentJoin.ordinalMapChecksum,
		totalTasks: rows.length,
		clusteredTasks,
		unclusteredTasks,
		cohorts,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		clusterIsIdentityOrAuthority: false as const,
	};

	const planChecksum = `sha256:${createHash('sha256')
		.update(JSON.stringify(payload), 'utf8')
		.digest('hex')}`;

	return { ...payload, planChecksum };
}
