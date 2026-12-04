import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { PostgresActorWorkspaceGrantProviderV1 } from '$lib/server/atlas/authorization/postgres-actor-workspace-grant-provider-v1.js';
import { ActorWorkspaceGrantV1Schema, type ActorWorkspaceGrantV1 } from '$lib/server/atlas/authorization/actor-workspace-grant-v1.js';
import { findRepoRoot } from '$lib/server/atlas/admission/workspace-admission-panel-v1.js';
import { createLiveSourceFetchPortV1 } from '$lib/server/atlas/execution/live-source-fetch-port-v1.js';
import { createSearchRuntimeAgenticAdapterV1 } from '$lib/server/atlas/retrieval/search-runtime-agentic-adapter-v1.js';

const BatchErrorFixRequestSchema = z.object({
	taskKey: z.string().trim().min(1),
	targetSourceRef: z.string().trim().min(1).optional(),
	workspaceId: z.string().uuid().optional(),
	repositoryId: z.string().trim().min(1).max(256).optional(),
	query: z.string().trim().min(1).default('batch error-fix vertical slice'),
	requestId: z.string().trim().min(1).optional(),
	executionId: z.string().trim().min(1).optional(),
	errorSignature: z.string().trim().min(1).optional()
}).strict();

function blocked(status: string, blocker: string, verticalSlice: unknown = null) {
	return json({
		schema: 'atlas.admin-batch-error-fix-response.v1',
		status,
		blocker,
		verticalSlice,
		flow: null,
		completionAllowed: false,
		dispatchAuthorized: false,
		canonicalAuthority: false,
		writesPerformed: false
	});
}

function taskGrantCoversSource(input: {
	grant: ActorWorkspaceGrantV1 | null;
	actorId: string;
	workspaceId: string;
	repositoryId: string;
	workspaceRevision: string;
	sourceRef: string;
}): boolean {
	const parsed = ActorWorkspaceGrantV1Schema.safeParse(input.grant);
	if (!parsed.success) return false;
	const grant = parsed.data;
	return grant.status === 'GRANTED'
		&& grant.actorId === input.actorId
		&& grant.workspaceId === input.workspaceId
		&& grant.repositoryId === input.repositoryId
		&& grant.workspaceRevision === input.workspaceRevision
		&& (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now())
		&& (grant.permittedSourceRefs ?? []).includes(input.sourceRef);
}

export const POST: RequestHandler = async (event) => {
	// Admin authentication is necessary but does not replace a source-scoped workspace grant.
	const admin = requireAdmin(event);

	let rawBody: unknown;
	try {
		rawBody = await event.request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}

	const parsed = BatchErrorFixRequestSchema.safeParse(rawBody);
	if (!parsed.success) {
		return json({ error: 'Invalid request payload', issues: parsed.error.issues }, { status: 400 });
	}

	const { taskKey, targetSourceRef, workspaceId, repositoryId, errorSignature } = parsed.data;
	if (!workspaceId || !repositoryId) {
		return blocked(
			'BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED',
			'WORKSPACE_ID_AND_REPOSITORY_ID_REQUIRED_BEFORE_SOURCE_READ'
		);
	}

	const grantProvider = new PostgresActorWorkspaceGrantProviderV1(pool);
	const repoRoot = await findRepoRoot();
	if (!repoRoot) {
		return blocked('BLOCKED_SOURCE_READBACK', 'TRUSTED_REPOSITORY_ROOT_UNAVAILABLE');
	}
	const verticalSlice = await runTaskToAceVerticalSliceV1({
		taskKey,
		targetSourceRef,
		errorSignature,
		repoRoot,
		authorizeSourceRead: async ({ taskId, sourceRef, workspaceRevision }) => {
			const grant = await grantProvider.getTaskScopedEvidenceReadGrant(
				String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				taskId
			);
			return taskGrantCoversSource({
				grant,
				actorId: String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				sourceRef,
			});
		},
		pool
	});

	if (verticalSlice.status !== 'ADMITTED_AND_REPLAYED') {
		if (verticalSlice.status === 'BLOCKED_SOURCE_READ_AUTHORIZATION') {
			return blocked('BLOCKED_AUTHORIZATION', verticalSlice.blocker, verticalSlice);
		}
		return blocked('BLOCKED_VERTICAL_SLICE', verticalSlice.status, verticalSlice);
	}

	const primaryChunk = verticalSlice.provenChunks[0];
	const workspaceRevision = primaryChunk?.workspaceRevision;
	const taskStableKey = verticalSlice.taskIdentity?.stableKey;
	if (!workspaceId || !repositoryId || !workspaceRevision || !taskStableKey) {
		return blocked(
			'BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED',
			'NO_SERVER_RESOLVED_ACTOR_WORKSPACE_SOURCE_GRANT_FOR_TASK',
			verticalSlice
		);
	}

	let grant;
	try {
		grant = await grantProvider.getTaskScopedEvidenceReadGrant(
			String(admin.id),
			workspaceId,
			repositoryId,
			workspaceRevision,
			taskStableKey
		);
	} catch {
		return blocked(
			'BLOCKED_AUTHORIZATION',
			'ATLAS_TASK_EVIDENCE_READ_GRANT_LOOKUP_FAILED',
			verticalSlice
		);
	}

	const allChunksPermitted = verticalSlice.provenChunks.length > 0
		&& verticalSlice.provenChunks.every((chunk) => taskGrantCoversSource({
			grant,
			actorId: String(admin.id),
			workspaceId,
			repositoryId,
			workspaceRevision,
			sourceRef: chunk.sourceRef,
		}));

	if (!allChunksPermitted) {
		return blocked(
			'BLOCKED_AUTHORIZATION',
			'NO_ACTIVE_ATLAS_TASK_EVIDENCE_READ_GRANT_FOR_TASK_SOURCES',
			verticalSlice
		);
	}

	// A SOM/KMeans assignment can help group already-qualified work, but it is not
	// required to return the proposal that the vertical slice has already sealed into
	// an admitted ACE ContextManifest. Keep this route read-only and non-promotional.
	// If either artifact is absent, retain the fail-closed response.
	if (!verticalSlice.contextManifest || !verticalSlice.acpProposal) {
		return blocked(
			'BLOCKED_NUMERICAL_ARTIFACT',
			'ADMITTED_ACE_CONTEXT_OR_ACP_PROPOSAL_MISSING',
			verticalSlice
		);
	}

	const provenByCanonicalId = new Map(verticalSlice.provenChunks.map((chunk) => [chunk.canonicalChunkId, chunk]));
	const sourceRevisionByRef = new Map<string, string>();
	for (const chunk of verticalSlice.provenChunks) {
		const existingRevision = sourceRevisionByRef.get(chunk.sourceRef);
		if (existingRevision && existingRevision !== chunk.sourceRevision) {
			return blocked('BLOCKED_SOURCE_READBACK', 'CONFLICTING_SOURCE_REVISIONS_IN_TASK_EVIDENCE', verticalSlice);
		}
		sourceRevisionByRef.set(chunk.sourceRef, chunk.sourceRevision);
	}
	const sourceFetchPort = createLiveSourceFetchPortV1({
		baseDirectories: [repoRoot],
		spanResolver: (pick) => {
			const candidate = verticalSlice.ordinalMap.candidates[pick.ordinal];
			const chunk = candidate ? provenByCanonicalId.get(candidate.canonicalId) : undefined;
			if (!candidate || candidate.candidateOrdinal !== pick.ordinal || candidate.canonicalId !== pick.canonicalId
				|| !chunk || chunk.packetKey !== candidate.packetKey || chunk.sourceRef !== candidate.sourceRef
				|| chunk.sourceRevision !== candidate.sourceRevision || !chunk.sourceSpan) return null;
			return {
				sourceRef: chunk.sourceRef,
				unit: 'bytes' as const,
				start: chunk.sourceSpan.start,
				end: chunk.sourceSpan.end,
			};
		},
	});
	let eg2Binding: {
		collectionName: string;
		representationId: string;
		representationRevision: number;
		embeddingModelId: string;
		embeddingModelRevision: string;
		projectionRevision: string;
	} | null = null;
	try {
		const { discoverRegisteredEg2MrlTupleV1 } = await import('$lib/server/representations/representation-registry-service.js');
		eg2Binding = await discoverRegisteredEg2MrlTupleV1({ workspaceRevision });
	} catch {
		eg2Binding = null;
	}
	const searchAdapter = createSearchRuntimeAgenticAdapterV1({
		taskScope: {
			actorId: String(admin.id),
			workspaceId,
			repositoryId,
			workspaceRevision,
		},
		grantProvider,
		ordinalMap: verticalSlice.ordinalMap,
		sourceFetchPort,
		representationRevision: verticalSlice.representationRevision,
		...(eg2Binding ? { searchRuntimeRepresentationRevision: eg2Binding.representationRevision } : {}),
		graphRevision: verticalSlice.graphRevision,
	});
	let retrieval;
	try {
		retrieval = await searchAdapter.searchRuntimeFusedCandidates({
			taskId: taskStableKey,
			query: parsed.data.query,
			limit: 10,
			workspaceRevision,
			representationId: 'semantic_768',
			admittedSourceBindings: [...sourceRevisionByRef].map(([sourceRef, sourceRevision]) => ({ sourceRef, sourceRevision })),
		});
	} catch {
		return blocked('BLOCKED_RETRIEVAL', 'SEARCH_RUNTIME_AGENTIC_ADAPTER_FAILED', verticalSlice);
	}

	return json({
		schema: 'atlas.admin-batch-error-fix-response.v1',
		status: 'PROPOSAL_ONLY',
		blocker: null,
		retrievalMode: 'ADMITTED_CONTEXT_REPLAY',
		eg2Binding,
		taskId: taskStableKey,
		workspaceRevision,
		contextManifest: verticalSlice.contextManifest,
		proposal: verticalSlice.acpProposal,
		retrieval,
		flow: null,
		completionAllowed: false,
		dispatchAuthorized: false,
		canonicalAuthority: false,
		writesPerformed: false
	});
};
