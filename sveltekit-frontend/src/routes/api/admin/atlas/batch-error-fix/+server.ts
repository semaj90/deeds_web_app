import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { PostgresActorWorkspaceGrantProviderV1 } from '$lib/server/atlas/authorization/postgres-actor-workspace-grant-provider-v1.js';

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
		canonicalAuthority: false,
		writesPerformed: false
	});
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
	const verticalSlice = await runTaskToAceVerticalSliceV1({
		taskKey,
		targetSourceRef,
		errorSignature,
		authorizeSourceRead: async ({ taskId, sourceRef, workspaceRevision }) => {
			const grant = await grantProvider.getTaskScopedEvidenceReadGrant(
				String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				taskId
			);
			return grant?.status === 'GRANTED'
				&& grant.workspaceRevision === workspaceRevision
				&& grant.permittedSourceRefs.includes(sourceRef);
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

	const permittedSet = new Set(grant?.permittedSourceRefs ?? []);
	const allChunksPermitted =
		grant?.status === 'GRANTED' &&
		verticalSlice.provenChunks.length > 0 &&
		verticalSlice.provenChunks.every((chunk) => permittedSet.has(chunk.sourceRef));

	if (!allChunksPermitted) {
		return blocked(
			'BLOCKED_AUTHORIZATION',
			'NO_ACTIVE_ATLAS_TASK_EVIDENCE_READ_GRANT_FOR_TASK_SOURCES',
			verticalSlice
		);
	}

	// Even with an active ATLAS_TASK_EVIDENCE_READ grant, this route does not fabricate
	// numerical representation buffers or SOM/KMeans provenance artifacts.
	return blocked(
		'BLOCKED_NUMERICAL_ARTIFACT',
		'NO_PERSISTED_REPRESENTATION_BUFFER_OR_SOM_ARTIFACT_FOR_WORKSPACE_REVISION',
		verticalSlice
	);
};
