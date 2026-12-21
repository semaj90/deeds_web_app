import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { buildDenseDocCandidateDiscoveryV1, searchDocCorpusDense } from './doc-intelligence-read-model.js';
import { buildVerifiedCitationPreviewV1, readVerifiedCanonicalDocChunksV1 } from './external-doc-citation-readback-v1.js';
import { buildExternalDocCandidateOrdinalMapV1 } from './external-doc-context-manifest-v1.js';
import { readOpenSpecTaskReceiptView, resolveCurrentOpenSpecTaskBindingV1 } from '../openspec-board/task-receipt-view-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../retrieval/trusted-workspace-authority-v1.js';

export interface ExternalDocTaskRefV1 {
	logicalTaskKey: string;
	taskRevision: string;
}

export interface ExternalDocTaskContextDependenciesV1 {
	resolveWorkspace: typeof resolveTrustedWorkspaceAuthorityV1;
	readTask: typeof readOpenSpecTaskReceiptView;
	searchDense: typeof searchDocCorpusDense;
	readback: typeof readVerifiedCanonicalDocChunksV1;
	requestId: () => string;
}

const DEFAULT_DEPENDENCIES: ExternalDocTaskContextDependenciesV1 = {
	resolveWorkspace: resolveTrustedWorkspaceAuthorityV1,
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
	const resolved = await resolveCurrentOpenSpecTaskBindingV1(input.taskRef, dependencies.readTask);
	if (resolved.status !== 'CURRENT') return resolved;
	const { taskBinding } = resolved;
	const workspace = await dependencies.resolveWorkspace();
	if (workspace.status !== 'TRUSTED') return {
		status: 'BLOCKED_WORKSPACE_AUTHORITY' as const, reason: workspace.reason,
		canonicalAuthority: false as const, writesPerformed: false as const,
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
	// Source readback permits previews; dense ordering remains proposal-only until parity is proven.
	const contextManifest = null;
	const citations = candidateOrdinalMap ? readback.citations.map((citation) => {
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
		status: candidateOrdinalMap ? 'VERIFIED_CITATIONS_ONLY' as const : 'BLOCKED_READBACK' as const,
		contextBlocker: candidateOrdinalMap ? 'DENSE_REPRESENTATION_UNPROVEN' as const : null,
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
