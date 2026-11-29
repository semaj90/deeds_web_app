// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
	connect: vi.fn(),
	query: vi.fn(),
	resolveAuthority: vi.fn(),
	findRepoRoot: vi.fn(),
}));

vi.mock('$lib/server/db/client.js', () => ({ pool: { connect: mocks.connect, query: vi.fn() } }));
vi.mock('$lib/server/atlas/admission/workspace-admission-panel-v1.js', () => ({ findRepoRoot: mocks.findRepoRoot }));
vi.mock('$lib/server/retrieval/trusted-workspace-authority-v1.js', () => ({ resolveTrustedWorkspaceAuthorityV1: mocks.resolveAuthority }));

import { POST } from './+server.js';

const workspaceId = '6b2749f6-03d8-42b7-a4e0-93983c62cc1d';
const workspaceRevision = `sha256:${'a'.repeat(64)}`;
let repoRoot: string;

function grantBody(overrides: Record<string, unknown> = {}) {
	return {
		action: 'grant',
		actorId: '7',
		workspaceId,
		repositoryId: 'parent-atlas',
		sourceRefs: ['src/example.ts'],
		...overrides,
	};
}

function request(body: unknown) {
	return new Request('http://localhost/api/admin/atlas/workspace-source-grants', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
}

function event(body: unknown) {
	return {
		request: request(body),
		locals: { user: { id: 7, role: 'admin' }, session: { id: 'session-1' } },
	} as never;
}

describe('POST /api/admin/atlas/workspace-source-grants', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		repoRoot = await mkdtemp(path.join(os.tmpdir(), 'atlas-grant-route-'));
		await mkdir(path.join(repoRoot, '.tmp', 'review'), { recursive: true });
		await writeFile(path.join(repoRoot, '.tmp', 'review', 'current-workspace-frame-admission-v1.json'), JSON.stringify({
			schema: 'atlas.current-workspace-frame-receipt.v1',
			generatedAt: new Date().toISOString(),
			admittedWorkspaceRevision: workspaceRevision,
			cohortRows: 1,
			currentWorkspaceMatches: 1,
			workspaceMismatches: 0,
			sourceAuthority: { safeToPromote: true, requiresSnapshotRefresh: false },
			status: 'CURRENT_WORKSPACE_FRAME_PROVEN',
			writesPerformed: false,
		}));
		mocks.findRepoRoot.mockResolvedValue(repoRoot);
		mocks.resolveAuthority.mockResolvedValue({ status: 'TRUSTED', workspaceRevision });
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 0 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [{ canonical_source_ref: 'src/example.ts' }], rowCount: 1 };
			return { rows: [], rowCount: 1 };
		});
		mocks.connect.mockResolvedValue({ query: mocks.query, release: vi.fn() });
	});

	afterEach(async () => {
		await rm(repoRoot, { recursive: true, force: true });
	});

	it('requires task ID and operation scope together before opening a database connection', async () => {
		const response = await POST(event(grantBody({ taskId: 'atlas-eg2-canary' })));
		const body = await response.json();
		expect(response.status).toBe(400);
		expect(body.error).toBe('TASK_AND_OPERATION_SCOPE_MUST_BE_PAIRED');
		expect(body.writesPerformed).toBe(false);
		expect(mocks.connect).not.toHaveBeenCalled();
	});

	it('fails closed for EG2 scope when the reviewed task-scope columns are not installed', async () => {
		const response = await POST(event(grantBody({
			actorId: 'self',
			taskId: 'atlas-eg2-canary',
			operationScope: 'EG2_CANONICAL_EMBEDDING_WRITE',
		})));
		const body = await response.json();
		expect(response.status).toBe(503);
		expect(body.error).toBe('TASK_SCOPED_GRANT_SCHEMA_UNAVAILABLE');
		expect(body.writesPerformed).toBe(false);
		expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'))).toBe(false);
		expect(mocks.query).toHaveBeenCalledWith('ROLLBACK');
	});

	it('requires an active application actor and issuer before any grant insert', async () => {
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('public.users')) return { rows: [{ actor_active: false, issuer_active_admin: true }], rowCount: 1 };
			return { rows: [], rowCount: 0 };
		});
		const response = await POST(event(grantBody()));
		const body = await response.json();
		expect(response.status).toBe(403);
		expect(body.error).toBe('GRANT_ACTOR_OR_ISSUER_NOT_ACTIVE');
		expect(body.writesPerformed).toBe(false);
		expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'))).toBe(false);
	});

	it('binds task and EG2 operation scope into the scoped insert fixture', async () => {
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 2 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [{ canonical_source_ref: 'src/example.ts' }], rowCount: 1 };
			return { rows: [], rowCount: 1 };
		});
		const response = await POST(event(grantBody({
			taskId: 'atlas-eg2-canary',
			operationScope: 'EG2_CANONICAL_EMBEDDING_WRITE',
		})));
		const body = await response.json();
		const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'));
		expect(response.status).toBe(200);
		expect(body.writesPerformed).toBe(true);
		expect(String(insert?.[0])).toContain('task_id, operation_scope');
		expect(insert?.[1]).toEqual(expect.arrayContaining(['atlas-eg2-canary', 'EG2_CANONICAL_EMBEDDING_WRITE']));
		expect((insert?.[1] as unknown[])[0]).toBe('7');
	});
});
