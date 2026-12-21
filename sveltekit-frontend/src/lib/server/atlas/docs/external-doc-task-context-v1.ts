import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { buildDenseDocCandidateDiscoveryV1, findRepoRoot, searchDocCorpus, searchDocCorpusDense } from './doc-intelligence-read-model.js';
import { buildVerifiedCitationPreviewV1, readVerifiedCanonicalDocChunksV1 } from './external-doc-citation-readback-v1.js';
import { buildExternalDocCandidateOrdinalMapV1, buildExternalDocLexicalOrdinalMapV1, buildExternalDocContextManifestFromFeatureSnapshotV1 } from './external-doc-context-manifest-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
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
	searchLexical?: typeof searchDocCorpus;
	readback: typeof readVerifiedCanonicalDocChunksV1;
	requestId: () => string;
}

const DEFAULT_DEPENDENCIES: ExternalDocTaskContextDependenciesV1 = {
	resolveWorkspace: resolveTrustedWorkspaceAuthorityV1,
	readTask: readOpenSpecTaskReceiptView,
	searchDense: searchDocCorpusDense,
	searchLexical: searchDocCorpus,
	readback: readVerifiedCanonicalDocChunksV1,
	requestId: randomUUID,
};

/** Search dense candidates for a current OpenSpec task, then expose only PG18-verified citation previews. */
export async function buildExternalDocTaskContextV1(input: {
	pool: Pool | null;
	taskRef: ExternalDocTaskRefV1;
	queryVector?: readonly number[];
	/** Select the PostgreSQL lexical lane for a task-bound context manifest. */
	lexicalQuery?: string;
	queryLabel?: string;
	queryRecipeRevision?: string;
	product?: string;
	productVersion?: string;
	limit?: number;
}, dependencies: ExternalDocTaskContextDependenciesV1 = DEFAULT_DEPENDENCIES) {
	const resolved = await resolveCurrentOpenSpecTaskBindingV1(input.taskRef, dependencies.readTask);
	if (resolved.status !== 'CURRENT') return resolved;
	const { taskBinding } = resolved;
	const scopeBlocked = (reason: string) => ({ status: 'BLOCKED_DOC_SCOPE' as const, reason,
		canonicalAuthority: false as const, writesPerformed: false as const });
	const product = input.product?.trim() ?? null;
	const productVersion = input.productVersion?.trim() ?? null;
	if ((product === null) !== (productVersion === null) || (product !== null && (!product || !productVersion)))
		return scopeBlocked('PRODUCT_AND_VERSION_REQUIRED_TOGETHER');
	const matchesScope = (citation: { product: string; productVersion: string | null }) =>
		product === null || (citation.product === product && citation.productVersion === productVersion);
	const workspace = await dependencies.resolveWorkspace();
	if (workspace.status !== 'TRUSTED') return {
		status: 'BLOCKED_WORKSPACE_AUTHORITY' as const, reason: workspace.reason,
		canonicalAuthority: false as const, writesPerformed: false as const,
	};
	if (input.lexicalQuery !== undefined) {
		const query = input.lexicalQuery.trim();
		const blocked = (reason: string) => ({ status: 'BLOCKED_LEXICAL_CONTEXT' as const, reason,
			canonicalAuthority: false as const, writesPerformed: false as const });
		if (query.length < 2 || query.length > 300 || !dependencies.searchLexical) return blocked('LEXICAL_QUERY_OR_PROVIDER_INVALID');
		const search = await dependencies.searchLexical({ pool: input.pool, root: findRepoRoot(), q: query,
			product, productVersion,
			limit: Math.min(Math.max(input.limit ?? 4, 1), 4), canonicalOfficialOnly: true });
		if (search.mode !== 'POSTGRES_FTS' || search.postgresNote || search.query !== query) return blocked('CANONICAL_LEXICAL_SEARCH_UNAVAILABLE');
		const readback = await dependencies.readback({ pool: input.pool, hits: search.hits });
		if (readback.citations.some(citation => !matchesScope(citation))) return scopeBlocked('DOC_CITATION_SCOPE_MISMATCH');
		const ordinalMap = buildExternalDocLexicalOrdinalMapV1({ readback, query });
		if (!ordinalMap) return blocked('LEXICAL_CITATION_READBACK_UNVERIFIED');
		const featureSnapshot = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap, producerRevision: 'task-context-external-doc-fts-v1' });
		if (!featureSnapshot) return blocked('LEXICAL_FEATURE_SNAPSHOT_INVALID');
		const finalWorkspace = await dependencies.resolveWorkspace();
		if (finalWorkspace.status !== 'TRUSTED' || finalWorkspace.workspaceRevision !== workspace.workspaceRevision)
			return blocked('WORKSPACE_AUTHORITY_CHANGED');
		const finalTask = await resolveCurrentOpenSpecTaskBindingV1(input.taskRef, dependencies.readTask);
		if (finalTask.status !== 'CURRENT' || JSON.stringify(finalTask.taskBinding) !== JSON.stringify(taskBinding))
			return blocked('TASK_BINDING_CHANGED');
		const contextManifest = buildExternalDocContextManifestFromFeatureSnapshotV1({ requestId: dependencies.requestId(),
			query, tokenBudget: 2048, readback, featureSnapshot, taskBinding, workspaceRevision: workspace.workspaceRevision });
		if (!contextManifest) return blocked('LEXICAL_MANIFEST_BINDING_INVALID');
		return { status: 'VERIFIED_CONTEXT_MANIFEST' as const, taskBinding, workspaceRevision: workspace.workspaceRevision,
			candidateOrdinalMap: ordinalMap, candidateFeatureSnapshot: featureSnapshot, contextManifest,
			tokenizerAccounting: 'NOT_PERFORMED' as const, canonicalAuthority: false as const, writesPerformed: false as const };
	}
	if (!input.queryVector) return { status: 'BLOCKED_QUERY_VECTOR' as const, canonicalAuthority: false as const, writesPerformed: false as const };
	const search = await dependencies.searchDense({
		pool: input.pool,
		queryVector: input.queryVector,
		queryRecipeRevision: input.queryRecipeRevision,
		product,
		productVersion,
		limit: Math.min(input.limit ?? 10, 10),
		canonicalOfficialOnly: true,
	});
	const readback = await dependencies.readback({ pool: input.pool, hits: search.hits });
	if (readback.citations.some(citation => !matchesScope(citation))) return scopeBlocked('DOC_CITATION_SCOPE_MISMATCH');
	const finalWorkspace = await dependencies.resolveWorkspace();
	if (finalWorkspace.status !== 'TRUSTED' || finalWorkspace.workspaceRevision !== workspace.workspaceRevision)
		return scopeBlocked('WORKSPACE_AUTHORITY_CHANGED');
	const finalTask = await resolveCurrentOpenSpecTaskBindingV1(input.taskRef, dependencies.readTask);
	if (finalTask.status !== 'CURRENT' || JSON.stringify(finalTask.taskBinding) !== JSON.stringify(taskBinding))
		return scopeBlocked('TASK_BINDING_CHANGED');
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
