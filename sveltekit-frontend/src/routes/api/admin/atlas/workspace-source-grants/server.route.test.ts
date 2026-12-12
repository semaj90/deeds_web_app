// @vitest-environment node

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	connect: vi.fn(),
	query: vi.fn(),
	resolveAuthority: vi.fn(),
	findRepoRoot: vi.fn(),
}));

vi.mock('$lib/server/db/client.js', () => ({ pool: { connect: mocks.connect, query: vi.fn() } }));
vi.mock('$lib/server/retrieval/trusted-workspace-authority-v1.js', () => ({ resolveTrustedWorkspaceAuthorityV1: mocks.resolveAuthority }));

vi.mock('$lib/server/atlas/admission/workspace-admission-panel-v1.js', () => ({ findRepoRoot: mocks.findRepoRoot }));

import { POST } from './+server.js';

// Real files in a scratch directory: the disk check itself is not mocked.
const repoRoot = mkdtempSync(path.join(tmpdir(), 'grant-route-'));
const sourcePath = path.join(repoRoot, 'src', 'example.ts');
const admittedBytes = 'export const admitted = 1;';
mkdirSync(path.dirname(sourcePath), { recursive: true });
const boundRow = {
	canonical_source_ref: 'src/example.ts',
	source_revision: `sha256:${createHash('sha256').update(admittedBytes).digest('hex')}`,
	byte_length: String(Buffer.byteLength(admittedBytes)),
};

const workspaceId = '6b2749f6-03d8-42b7-a4e0-93983c62cc1d';
const workspaceRevision = `sha256:${'a'.repeat(64)}`;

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
	beforeEach(() => {
		vi.clearAllMocks();
		writeFileSync(sourcePath, admittedBytes);
		mocks.findRepoRoot.mockResolvedValue(repoRoot);
		mocks.resolveAuthority.mockResolvedValue({ status: 'TRUSTED', workspaceRevision });
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 0 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [boundRow], rowCount: 1 };
			return { rows: [], rowCount: 1 };
		});
		mocks.connect.mockResolvedValue({ query: mocks.query, release: vi.fn() });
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

	it('binds task and EG2 operation scope without requiring Graphify projection currentness', async () => {
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 2 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [boundRow], rowCount: 1 };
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

	it('issues one exact parent-scoped grant with more than 500 refs up to the 5k cap', async () => {
		const sourceRefs = Array.from({ length: 501 }, (_, index) => `src/batch-${index.toString().padStart(4, '0')}.ts`);
		const sourceRows = sourceRefs.map((canonical_source_ref) => {
			const bytes = `export const item_${canonical_source_ref.slice(-8, -3)} = 1;`;
			writeFileSync(path.join(repoRoot, canonical_source_ref), bytes);
			return {
				canonical_source_ref,
				source_revision: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
				byte_length: String(Buffer.byteLength(bytes)),
			};
		});
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 2 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: sourceRows, rowCount: sourceRows.length };
			return { rows: [], rowCount: 1 };
		});

		const response = await POST(event(grantBody({
			sourceRefs,
			taskId: 'atlas-eg2-canary',
			operationScope: 'EG2_CANONICAL_EMBEDDING_WRITE',
		})));
		const body = await response.json();
		const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'));
		expect(response.status).toBe(200);
		expect(body.writesPerformed).toBe(true);
		expect((insert?.[1] as unknown[])[4]).toHaveLength(501);
	});

	it('refuses a source that has no binding at the trusted workspace revision', async () => {
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 2 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [], rowCount: 0 };
			return { rows: [], rowCount: 1 };
		});
		const response = await POST(event(grantBody({
			taskId: 'atlas-eg2-canary',
			operationScope: 'EG2_CANONICAL_EMBEDDING_WRITE',
		})));
		const body = await response.json();
		expect(response.status).toBe(409);
		expect(body.error).toBe('SOURCE_REFS_NOT_BOUND_TO_CURRENT_WORKSPACE_REVISION');
		expect(body.writesPerformed).toBe(false);
		expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'))).toBe(false);
	});

	async function expectDiskRefusal(expectedStatus: number, expectedError: string) {
		const response = await POST(event(grantBody()));
		const body = await response.json();
		expect(response.status).toBe(expectedStatus);
		expect(body.error).toBe(expectedError);
		expect(body.writesPerformed).toBe(false);
		expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'))).toBe(false);
		expect(mocks.query).toHaveBeenCalledWith('ROLLBACK');
	}

	it('issues a grant while the file on disk still matches its binding', async () => {
		const response = await POST(event(grantBody()));
		expect(response.status).toBe(200);
		expect((await response.json()).writesPerformed).toBe(true);
	});

	it('refuses a file changed after capture, even at the same size, while the saved readback is still trusted', async () => {
		writeFileSync(sourcePath, admittedBytes.replace('= 1', '= 2'));
		await expectDiskRefusal(409, 'SOURCE_BYTES_DIFFER_FROM_BINDING');
	});

	it('refuses a bound file that was deleted after capture', async () => {
		rmSync(sourcePath);
		await expectDiskRefusal(409, 'SOURCE_BYTES_DIFFER_FROM_BINDING');
	});

	it('fails closed when the repository root cannot be found', async () => {
		mocks.findRepoRoot.mockResolvedValue(null);
		await expectDiskRefusal(503, 'REPOSITORY_ROOT_UNAVAILABLE');
	});


	it('requires explicit, bounded expiry for evidence-read grants before DB access', async () => {
		for (const expiry of [undefined, new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()]) {
			vi.clearAllMocks();
			const payload = grantBody({
				taskId: 'atlas-eg2-canary',
				operationScope: 'ATLAS_TASK_EVIDENCE_READ',
				...(expiry ? { expiresAt: expiry } : {}),
			});
			const response = await POST(event(payload));
			expect(response.status).toBe(400);
			expect((await response.json()).error).toBe('EVIDENCE_READ_GRANT_EXPIRY_REQUIRED_WITHIN_24H');
			expect(mocks.connect).not.toHaveBeenCalled();
		}
	});

	it('issues an explicitly scoped, short-lived evidence-read grant with no EG2 scope substitution', async () => {
		const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.includes('information_schema.columns')) return { rows: [{ present: 2 }], rowCount: 1 };
			if (sql.includes('public.users')) return { rows: [{ actor_active: true, issuer_active_admin: true }], rowCount: 1 };
			if (sql.includes('public.kanban_tasks')) return { rows: [{ task_id: 'atlas-eg2-canary' }], rowCount: 1 };
			if (sql.includes('public.workspaces')) return { rows: [{ id: workspaceId }], rowCount: 1 };
			if (sql.includes('public.atlas_workspace_source_bindings')) return { rows: [boundRow], rowCount: 1 };
			return { rows: [], rowCount: 1 };
		});
		const response = await POST(event(grantBody({
			taskId: 'atlas-eg2-canary',
			operationScope: 'ATLAS_TASK_EVIDENCE_READ',
			expiresAt,
		})));
		const body = await response.json();
		const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO public.atlas_actor_workspace_source_grants_v1'));
		expect(response.status).toBe(200);
		expect(body.writesPerformed).toBe(true);
		expect(String(insert?.[0])).toContain('task_id, operation_scope');
		expect(insert?.[1]).toEqual(expect.arrayContaining(['atlas-eg2-canary', 'ATLAS_TASK_EVIDENCE_READ', expiresAt]));
		expect(insert?.[1]).not.toContain('EG2_CANONICAL_EMBEDDING_WRITE');
	});

	afterAll(() => rmSync(repoRoot, { recursive: true, force: true }));
});
