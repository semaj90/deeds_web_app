import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';

const BatchErrorFixRequestSchema = z.object({
	taskKey: z.string().trim().min(1),
	targetSourceRef: z.string().trim().min(1).optional(),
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
	requireAdmin(event);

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

	const { taskKey, targetSourceRef, errorSignature } = parsed.data;
	const verticalSlice = await runTaskToAceVerticalSliceV1({
		taskKey,
		targetSourceRef,
		errorSignature,
		pool
	});

	if (verticalSlice.status !== 'ADMITTED_AND_REPLAYED') {
		return blocked('BLOCKED_VERTICAL_SLICE', verticalSlice.status, verticalSlice);
	}

	// The current task/graph result does not provide a trusted workspace UUID, repository grant,
	// and exact source-grant revision for this actor. Do not manufacture those IDs or proceed to
	// read/return evidence based on admin role alone.
	return blocked(
		'BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED',
		'NO_SERVER_RESOLVED_ACTOR_WORKSPACE_SOURCE_GRANT_FOR_TASK',
		verticalSlice
	);
};
