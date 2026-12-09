import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { buildDenseDocCandidateDiscoveryV1, searchDocCorpusDense } from './doc-intelligence-read-model.js';
import { buildVerifiedCitationPreviewV1, readVerifiedCanonicalDocChunksV1 } from './external-doc-citation-readback-v1.js';
import { buildExternalDocCandidateOrdinalMapV1, buildExternalDocContextManifestV1 } from './external-doc-context-manifest-v1.js';
import { readOpenSpecTaskReceiptView } from '../openspec-board/task-receipt-view-v1.js';

export interface ExternalDocTaskRefV1 {
	logicalTaskKey: string;
	taskRevision: string;
}

export interface ExternalDocTaskContextDependenciesV1 {
	readTask: typeof readOpenSpecTaskReceiptView;
	searchDense: typeof searchDocCorpusDense;
	readback: typeof readVerifiedCanonicalDocChunksV1;
	requestId: () => string;
}

const DEFAULT_DEPENDENCIES: ExternalDocTaskContextDependenciesV1 = {
	readTask: readOpenSpecTaskReceiptView,
	searchDense: searchDocCorpusDense,
	readback: readVerifiedCanonicalDocChunksV1,
	requestId: randomUUID,
};

/** Search dense candidates for a current OpenSpec task, then expose only PG18-verified citation previews. */
export async function buildExternalDocTaskContextV1(input: {
	pool: Pool | null;
	taskRef: ExternalDocTaskRefV1;
	queryVector: readonly number[];
	queryLabel?: string;
	queryRecipeRevision?: string;
	product?: string;
	productVersion?: string;
	limit?: number;
}, dependencies: ExternalDocTaskContextDependenciesV1 = DEFAULT_DEPENDENCIES) {
	const taskLookup = await dependencies.readTask(input.taskRef.logicalTaskKey);
	if (taskLookup.status !== 'FOUND' || taskLookup.task.checkboxState !== 'Open'
		|| taskLookup.task.key !== input.taskRef.logicalTaskKey
		|| taskLookup.task.revision !== input.taskRef.taskRevision
		|| taskLookup.identity.logicalTaskKey !== input.taskRef.logicalTaskKey) {
		return { status: 'TASK_REFERENCE_NOT_CURRENT_OR_OPEN' as const, taskBinding: null, writesPerformed: false as const };
	}

	const sourceRef = taskLookup.task.sourceRef;
	const sourceFileSha256 = taskLookup.identity.sourceFileSha256;
	const workboardSnapshotSha256 = taskLookup.identity.workboardSnapshotSha256;
	if (!sourceRef || !/^sha256:[a-f0-9]{64}$/.test(sourceFileSha256 ?? '')
		|| !/^sha256:[a-f0-9]{64}$/.test(workboardSnapshotSha256 ?? '')) {
		return { status: 'TASK_BINDING_PROVENANCE_INCOMPLETE' as const, taskBinding: null, writesPerformed: false as const };
	}

	const taskBinding = {
		schema: 'atlas.documentation-task-binding.v1' as const,
		logicalTaskKey: taskLookup.identity.logicalTaskKey,
		taskRevision: taskLookup.task.revision,
		sourceRef,
		sourceFileSha256,
		workboardSnapshotSha256,
	};
	const search = await dependencies.searchDense({
		pool: input.pool,
		queryVector: input.queryVector,
		queryRecipeRevision: input.queryRecipeRevision,
		product: input.product ?? null,
		productVersion: input.productVersion ?? null,
		limit: Math.min(input.limit ?? 10, 10),
		canonicalOfficialOnly: true,
	});
	const readback = await dependencies.readback({ pool: input.pool, hits: search.hits });
	const candidateOrdinalMap = buildExternalDocCandidateOrdinalMapV1({
		readback,
		queryVectorChecksum: search.queryIdentity.vectorChecksum,
		queryRecipeRevision: search.queryIdentity.queryRecipeRevision,
	});
	const contextManifest = candidateOrdinalMap ? buildExternalDocContextManifestV1({
		requestId: dependencies.requestId(),
		query: input.queryLabel?.trim().slice(0, 300) || `dense-vector:${search.queryIdentity.vectorChecksum}`,
		tokenBudget: 2048,
		readback,
		candidateOrdinalMap: candidateOrdinalMap ?? undefined,
		taskBinding,
	}) : null;
	const citations = contextManifest ? readback.citations.map((citation) => {
		const { verifiedText, ...citationIdentity } = citation;
		return {
			...citationIdentity,
			...buildVerifiedCitationPreviewV1({
				verifiedText,
				sourceStartByte: citation.startByte,
				query: input.queryLabel ?? '',
			}),
		};
	}) : [];
	return {
		status: contextManifest ? 'VERIFIED_READBACK' as const : 'BLOCKED_READBACK' as const,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		contextTextStatus: 'VERIFIED_PREVIEWS_ONLY' as const,
		tokenizerAccounting: 'NOT_PERFORMED' as const,
		taskBinding,
		queryIdentity: search.queryIdentity,
		representationAdmission: search.representationAdmission,
		representationCaveat: search.representationCaveat,
		candidateOrdinalMap,
		candidateSelection: candidateOrdinalMap ? buildDenseDocCandidateDiscoveryV1(search.hits) : [],
		citationReadbackStatus: readback.status,
		citationBlockers: readback.blockers,
		contextManifest,
		citations,
	};
}
