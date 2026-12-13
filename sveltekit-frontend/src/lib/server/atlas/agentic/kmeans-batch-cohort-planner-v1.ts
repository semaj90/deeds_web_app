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
	/** Gap 2: global conflict-free partition across all clusters (prevents cross-cluster concurrent file mutations). */
	globalConflictPartition: ConflictFreePrefillPartitionV1<KmeansPrefillRoutingRowV1>;
	crossClusterConflictFiles: string[];
	/** Gap 3: advisory A(t, c) task-to-cluster affinity preserving all candidate ordinals. */
	taskClusterAffinities: Record<string, Record<string, number>>;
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

	const candidatesBySourceRef = new Map<string, Array<{ clusterId: number; candidateOrdinal: number }>>();
	for (const candidate of ordinalMap.candidates) {
		const clusterId = clusterByOrdinal.get(candidate.candidateOrdinal);
		if (clusterId !== undefined) {
			const list = candidatesBySourceRef.get(candidate.sourceRef) ?? [];
			list.push({ clusterId, candidateOrdinal: candidate.candidateOrdinal });
			candidatesBySourceRef.set(candidate.sourceRef, list);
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
	const taskClusterAffinities: Record<string, Record<string, number>> = {};
	const fileClusterOwners = new Map<string, Set<number>>();

	for (const row of rows) {
		const owned = ownedFilesByKey[row.canonicalTaskKey] ?? [];
		const clusterWeightSum = new Map<number, number>();
		let totalWeight = 0;
		const matchedRefs: string[] = [];
		for (const fileRef of owned) {
			const hits = candidatesBySourceRef.get(fileRef);
			if (hits && hits.length > 0) {
				matchedRefs.push(fileRef);
				for (const hit of hits) {
					clusterWeightSum.set(hit.clusterId, (clusterWeightSum.get(hit.clusterId) ?? 0) + 1);
					totalWeight += 1;
				}
			}
		}

		const affinityMap: Record<string, number> = {};
		let assignedCluster: number | null = null;
		let bestAffinity = -1;
		for (const [cid, w] of [...clusterWeightSum.entries()].sort((a, b) => a[0] - b[0])) {
			const aff = totalWeight > 0 ? Math.round((w / totalWeight) * 1_000_000) / 1_000_000 : 0;
			affinityMap[String(cid)] = aff;
			if (aff > bestAffinity || (aff === bestAffinity && (assignedCluster === null || cid < assignedCluster))) {
				bestAffinity = aff;
				assignedCluster = cid;
			}
		}
		taskClusterAffinities[row.canonicalTaskKey] = affinityMap;
		if (assignedCluster !== null) {
			clusteredTasks += 1;
			for (const fileRef of owned) {
				const set = fileClusterOwners.get(fileRef) ?? new Set<number>();
				set.add(assignedCluster);
				fileClusterOwners.set(fileRef, set);
			}
		} else {
			unclusteredTasks += 1;
		}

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

	const globalConflictPartition = partitionConflictFreePrefillBatchV1(
		rows,
		ownedFilesByKey,
		maxPerWorker,
	);
	const crossClusterConflictFiles = [...fileClusterOwners.entries()]
		.filter(([, clusters]) => clusters.size > 1)
		.map(([fileRef]) => fileRef)
		.sort();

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
		globalConflictPartition,
		crossClusterConflictFiles,
		taskClusterAffinities,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		clusterIsIdentityOrAuthority: false as const,
	};

	const planChecksum = `sha256:${createHash('sha256')
		.update(JSON.stringify(payload), 'utf8')
		.digest('hex')}`;

	return { ...payload, planChecksum };
}

export interface RadixSortedTopologyPairV1 {
	compositeKeyHex: string;
	compositeKeyBigInt: bigint;
	kmeansClusterId: number;
	somBmuId: number;
	candidateOrdinal: number;
}

/**
 * 18C: Lossless uint64/BigInt composite key sort matching packages/atlas-native-core/include/radix_sort.hpp
 * ([kmeans_cluster_id:16][som_bmu_id:16][candidate_ordinal:32]).
 */
export function radixSortTopologyPairsV1(input: {
	kmeansClusterIds: readonly number[];
	somBmuIds: readonly number[];
	candidateOrdinals: readonly number[];
}): RadixSortedTopologyPairV1[] {
	const { kmeansClusterIds, somBmuIds, candidateOrdinals } = input;
	const n = candidateOrdinals.length;
	if (kmeansClusterIds.length !== n || somBmuIds.length !== n) {
		throw new Error('SOM_RADIX_ARRAY_LENGTH_MISMATCH');
	}
	if (n > 65_536) {
		throw new Error('SOM_RADIX_CANDIDATE_LIMIT_EXCEEDED');
	}
	const seenOrdinals = new Set<number>();
	const pairs: RadixSortedTopologyPairV1[] = [];
	for (let i = 0; i < n; i += 1) {
		const km = kmeansClusterIds[i]!;
		const som = somBmuIds[i]!;
		const ord = candidateOrdinals[i]!;
		if (!Number.isInteger(km) || km < 0 || km > 0xffff) throw new Error('SOM_RADIX_CLUSTER_OUT_OF_RANGE');
		if (!Number.isInteger(som) || som < 0 || som >= 400) throw new Error('SOM_BMU_ID_OUT_OF_RANGE');
		if (!Number.isInteger(ord) || ord < 0 || ord > 0xffff_ffff) throw new Error('SOM_RADIX_ORDINAL_OUT_OF_RANGE');
		if (seenOrdinals.has(ord)) throw new Error('SOM_RADIX_CANDIDATE_ORDINALS_MUST_BE_UNIQUE');
		seenOrdinals.add(ord);
		const compositeKeyBigInt = (BigInt(km) << 48n) | (BigInt(som) << 32n) | BigInt(ord);
		pairs.push({
			compositeKeyHex: `0x${compositeKeyBigInt.toString(16).padStart(16, '0')}`,
			compositeKeyBigInt,
			kmeansClusterId: km,
			somBmuId: som,
			candidateOrdinal: ord,
		});
	}
	pairs.sort((a, b) => (a.compositeKeyBigInt < b.compositeKeyBigInt ? -1 : a.compositeKeyBigInt > b.compositeKeyBigInt ? 1 : 0));
	return pairs;
}

export type TaskUtilityFeatureBasisV1 = 'OBSERVED' | 'DERIVED' | 'ABSENT';

export interface TaskUtilityFeatureValueV1 {
	present: boolean;
	value: number;
	basis: TaskUtilityFeatureBasisV1;
}

/** 18B: Separately versioned task-utility envelope (keeps retrieval 13D ABI unchanged). */
export interface TaskUtilityFeatureEnvelopeV1 {
	schema: 'atlas.task-utility-feature-envelope.v1';
	taskKey: string;
	stableKey: string | null;
	logicalTaskKey: string | null;
	packageId: string | null;
	taskRevision: string | null;
	workspaceRevision: string;
	evidenceChecksum: string;
	canonicalAuthority: false;
	features: {
		kmeansAffinityMax: TaskUtilityFeatureValueV1;
		somCellId: TaskUtilityFeatureValueV1;
		somQuality4d: TaskUtilityFeatureValueV1;
		pageRankPrior: TaskUtilityFeatureValueV1;
		tangRecommendationScore: TaskUtilityFeatureValueV1;
		crossClusterConflictCount: TaskUtilityFeatureValueV1;
		verifiedSpanCount: TaskUtilityFeatureValueV1;
	};
}
