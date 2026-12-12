import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { pool } from '$lib/server/db/client.js';
import { canonicalSha256V1 } from '$lib/server/atlas/prefill/canonical-hash-v1.js';
import { defaultNormalizeRelativeSourceRef } from '$lib/server/atlas/authorization/actor-workspace-grant-v1.js';
import { findRepoRoot } from '$lib/server/atlas/admission/workspace-admission-panel-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 }from '$lib/server/retrieval/trusted-workspace-authority-v1.js';

const GrantActionSchema = z.discriminatedUnion('action', [
	z.object({
		action: z.literal('grant'),
		actorId: z.string().trim().min(1).max(128),
		workspaceId: z.string().uuid(),
		repositoryId: z.string().trim().min(1).max(256),
		// A single parent-scoped indexing grant may cover several thousand exact source
		// bindings. Keep the bound finite while allowing the existing EG2 5k cohort owner.
		sourceRefs: z.array(z.string().min(1).max(2048)).min(1).max(5000),
		taskId: z.string().trim().min(1).max(256).optional(),
		operationScope: z.enum(['EG2_CANONICAL_EMBEDDING_WRITE', 'ATLAS_TASK_EVIDENCE_READ']).optional(),
		expiresAt: z.string().datetime().optional(),
	}).strict(),
	z.object({
		action: z.literal('revoke'),
		grantRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
		reason: z.string().trim().min(1).max(500).optional(),
	}).strict(),
]);

/** True only if every bound file, read from disk now, has the bound size and SHA-256. Fails closed. */
async function currentBytesMatchBindings(repoRoot: string, bindings: Array<Record<string, unknown>>): Promise<boolean> {
	try {
		const root = await realpath(repoRoot);
		for (const binding of bindings) {
			// realpath first, so a symlink cannot point the check outside the workspace.
			const file = await realpath(path.resolve(root, String(binding.canonical_source_ref)));
			const relative = path.relative(root, file);
			if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
			const bytes = await readFile(file);
			if (binding.byte_length == null || bytes.length !== Number(binding.byte_length)) return false;
			if (`sha256:${createHash('sha256').update(bytes).digest('hex')}` !== binding.source_revision) return false;
		}
		return true;
	} catch {
		return false;
	}
}

function adminDenied(status: 401 | 403, error: 'Unauthorized' | 'Forbidden') {
	return json({ success: false, action: null, grantRevision: null, error, writesPerformed: false }, { status });
}

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return adminDenied(401, 'Unauthorized');
	if ((locals.user.role !== 'admin' && locals.user.role !== 'superadmin') || locals.session?.id === 'dev-bypass-session') {
		return adminDenied(403, 'Forbidden');
	}

	let input: z.infer<typeof GrantActionSchema>;
	try {
		input = GrantActionSchema.parse(await request.json());
	} catch {
		return json({ success: false, action: null, grantRevision: null, error: 'INVALID_REQUEST', writesPerformed: false }, { status: 400 });
	}

	if (input.action === 'revoke') {
		try {
			const result = await pool.query(
				`UPDATE public.atlas_actor_workspace_source_grants_v1
				 SET status = 'DENIED', revoked_at = now(), revoked_by = $2, revocation_reason = $3
				 WHERE grant_revision = $1 AND status = 'GRANTED' AND revoked_at IS NULL
				 RETURNING grant_revision`,
				[input.grantRevision, String(locals.user.id), input.reason ?? 'Administrative revocation'],
			);
			if (result.rowCount !== 1) {
				return json({ success: false, action: 'revoke', grantRevision: input.grantRevision, error: 'GRANT_NOT_FOUND_OR_ALREADY_REVOKED', writesPerformed: false }, { status: 409 });
			}
			return json({ success: true, action: 'revoke', grantRevision: input.grantRevision, error: null, writesPerformed: true });
		} catch {
			return json({ success: false, action: 'revoke', grantRevision: input.grantRevision, error: 'GRANT_LEDGER_UNAVAILABLE', writesPerformed: false }, { status: 503 });
		}
	}
	const targetActorId = input.actorId === 'self' ? String(locals.user.id) : input.actorId;
	// A task-scoped evidence-read grant is explicit, expiring, and never implied by an EG2 write grant.
	if (input.operationScope === 'ATLAS_TASK_EVIDENCE_READ' && (!input.expiresAt ||
		new Date(input.expiresAt).getTime() > Date.now() + 24 * 60 * 60 * 1000)) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'EVIDENCE_READ_GRANT_EXPIRY_REQUIRED_WITHIN_24H', writesPerformed: false }, { status: 400 });
	}
	if (Boolean(input.taskId) !== Boolean(input.operationScope)) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'TASK_AND_OPERATION_SCOPE_MUST_BE_PAIRED', writesPerformed: false }, { status: 400 });
	}

	const authority = await resolveTrustedWorkspaceAuthorityV1().catch(() => ({ status: 'UNAVAILABLE' as const }));
	if (authority.status !== 'TRUSTED') {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'TRUSTED_WORKSPACE_AUTHORITY_UNAVAILABLE', writesPerformed: false }, { status: 503 });
	}
	// The trusted resolver requires the latest sealed capture to match a fresh full-workspace
	// byte readback. The requested bound files are additionally hashed inside this transaction,
	// closing the gap between workspace capture and grant issuance for the exact granted sources.
	// Graphify projection currentness is deliberately separate: stale Graphify rows must block
	// graph projection, not source grants.
	if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'GRANT_EXPIRY_MUST_BE_FUTURE', writesPerformed: false }, { status: 400 });
	}

	const normalizedRefs = input.sourceRefs.map((sourceRef) => defaultNormalizeRelativeSourceRef(sourceRef));
	if (normalizedRefs.some((sourceRef) => sourceRef === null)) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'SOURCE_REF_INVALID', writesPerformed: false }, { status: 400 });
	}
	const sourceRefs = normalizedRefs as string[];
	if (new Set(sourceRefs).size !== sourceRefs.length) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'DUPLICATE_SOURCE_REF', writesPerformed: false }, { status: 400 });
	}

	const client = await pool.connect().catch(() => null);
	if (!client) {
		return json({ success: false, action: 'grant', grantRevision: null, error: 'GRANT_LEDGER_UNAVAILABLE', writesPerformed: false }, { status: 503 });
	}
	let inTransaction = false;
	try {
		await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
		inTransaction = true;
		const principals = await client.query(
			`SELECT
				 EXISTS (SELECT 1 FROM public.users WHERE id::text = $1 AND is_active IS TRUE) AS actor_active,
				 EXISTS (SELECT 1 FROM public.users WHERE id::text = $2 AND is_active IS TRUE
				   AND role::text IN ('admin', 'superadmin')) AS issuer_active_admin`,
			[targetActorId, String(locals.user.id)],
		);
		if (principals.rows[0]?.actor_active !== true || principals.rows[0]?.issuer_active_admin !== true) {
			await client.query('ROLLBACK');
			inTransaction = false;
			return json({ success: false, action: 'grant', grantRevision: null, error: 'GRANT_ACTOR_OR_ISSUER_NOT_ACTIVE', writesPerformed: false }, { status: 403 });
		}
		if (input.operationScope === 'EG2_CANONICAL_EMBEDDING_WRITE' || input.operationScope === 'ATLAS_TASK_EVIDENCE_READ') {
			const scopeColumns = await client.query(
				`SELECT count(*)::int AS present
				 FROM information_schema.columns
				 WHERE table_schema = 'public'
				   AND table_name = 'atlas_actor_workspace_source_grants_v1'
				   AND column_name = ANY($1::text[])`,
				[['task_id', 'operation_scope']],
			);
			if (scopeColumns.rows[0]?.present !== 2) {
				await client.query('ROLLBACK');
				inTransaction = false;
				return json({ success: false, action: 'grant', grantRevision: null, error: 'TASK_SCOPED_GRANT_SCHEMA_UNAVAILABLE', writesPerformed: false }, { status: 503 });
			}
			const task = await client.query('SELECT task_id FROM public.kanban_tasks WHERE task_id = $1 LIMIT 1', [input.taskId]);
			if (task.rowCount !== 1) {
				await client.query('ROLLBACK');
				inTransaction = false;
				return json({ success: false, action: 'grant', grantRevision: null, error: 'TASK_NOT_FOUND', writesPerformed: false }, { status: 404 });
			}
		}
		const workspace = await client.query('SELECT id FROM public.workspaces WHERE id = $1 LIMIT 1', [input.workspaceId]);
		if (workspace.rowCount !== 1) {
			await client.query('ROLLBACK');
			inTransaction = false;
			return json({ success: false, action: 'grant', grantRevision: null, error: 'WORKSPACE_NOT_FOUND', writesPerformed: false }, { status: 404 });
		}
		const currentSources = await client.query(
			`SELECT canonical_source_ref, source_revision, byte_length
			 FROM public.atlas_workspace_source_bindings
			 WHERE repo_id = $1 AND workspace_revision = $2
			   AND canonical_source_ref = ANY($3::text[])
			 ORDER BY canonical_source_ref`,
			[input.repositoryId, authority.workspaceRevision, sourceRefs],
		);
		const verifiedRefs = currentSources.rows.map((row) => String(row.canonical_source_ref));
		if (verifiedRefs.length !== sourceRefs.length || sourceRefs.some((sourceRef) => !verifiedRefs.includes(sourceRef))) {
			await client.query('ROLLBACK');
			inTransaction = false;
			return json({ success: false, action: 'grant', grantRevision: null, error: 'SOURCE_REFS_NOT_BOUND_TO_CURRENT_WORKSPACE_REVISION', writesPerformed: false }, { status: 409 });
		}

		const repoRoot = await findRepoRoot();
		if (!repoRoot || !(await currentBytesMatchBindings(repoRoot, currentSources.rows))) {
			await client.query('ROLLBACK');
			inTransaction = false;
			return json({ success: false, action: 'grant', grantRevision: null, error: repoRoot ? 'SOURCE_BYTES_DIFFER_FROM_BINDING' : 'REPOSITORY_ROOT_UNAVAILABLE', writesPerformed: false }, { status: repoRoot ? 409 : 503 });
		}

		const issuedAt = new Date().toISOString();
		const grantRevision = `sha256:${canonicalSha256V1({
			schema: 'atlas.actor-workspace-source-grant-revision.v1',
			nonce: randomUUID(),
			actorId: targetActorId,
			workspaceId: input.workspaceId,
			workspaceRevision: authority.workspaceRevision,
			repositoryId: input.repositoryId,
			permittedSourceRefs: sourceRefs,
			taskId: input.taskId ?? null,
			operationScope: input.operationScope ?? null,
			issuedBy: String(locals.user.id),
			issuedAt,
			expiresAt: input.expiresAt ?? null,
		})}`;
		if (input.operationScope === 'EG2_CANONICAL_EMBEDDING_WRITE' || input.operationScope === 'ATLAS_TASK_EVIDENCE_READ') {
			await client.query(
				`INSERT INTO public.atlas_actor_workspace_source_grants_v1
				 (actor_id, actor_type, workspace_id, workspace_revision, repository_id,
				  permitted_source_refs, grant_revision, status, issued_by, issued_at, expires_at,
				  task_id, operation_scope)
				 VALUES ($1, 'USER', $2, $3, $4, $5::text[], $6, 'GRANTED', $7, $8::timestamptz, $9::timestamptz, $10, $11)`,
				[targetActorId, input.workspaceId, authority.workspaceRevision, input.repositoryId, sourceRefs, grantRevision, String(locals.user.id), issuedAt, input.expiresAt ?? null, input.taskId, input.operationScope],
			);
		} else {
			await client.query(
				`INSERT INTO public.atlas_actor_workspace_source_grants_v1
				 (actor_id, actor_type, workspace_id, workspace_revision, repository_id,
				  permitted_source_refs, grant_revision, status, issued_by, issued_at, expires_at)
				 VALUES ($1, 'USER', $2, $3, $4, $5::text[], $6, 'GRANTED', $7, $8::timestamptz, $9::timestamptz)`,
				[targetActorId, input.workspaceId, authority.workspaceRevision, input.repositoryId, sourceRefs, grantRevision, String(locals.user.id), issuedAt, input.expiresAt ?? null],
			);
		}
		await client.query('COMMIT');
		inTransaction = false;
		return json({ success: true, action: 'grant', grantRevision, error: null, writesPerformed: true });
	} catch (error) {
		if (inTransaction) await client.query('ROLLBACK').catch(() => undefined);
		const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
		return json({
			success: false,
			action: 'grant',
			grantRevision: null,
			error: code === '23505' ? 'ACTIVE_GRANT_ALREADY_EXISTS' : 'GRANT_LEDGER_OR_SOURCE_BINDING_UNAVAILABLE',
			writesPerformed: false,
		}, { status: code === '23505' ? 409 : 503 });
	} finally {
		client.release();
	}
};
