import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './+server.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';

vi.mock('$lib/server/db/client.js', () => ({ pool: { query: vi.fn() } }));
vi.mock('$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js', () => ({
	runTaskToAceVerticalSliceV1: vi.fn()
}));

function makeRequest(body: unknown): Request {
	return new Request('http://localhost/api/admin/atlas/batch-error-fix', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

describe('POST /api/admin/atlas/batch-error-fix', () => {
	beforeEach(() => vi.clearAllMocks());

	it('rejects unauthenticated callers with 401', async () => {
		await expect(
			POST({
				locals: {},
				request: makeRequest({ taskKey: 'task:missing' })
			} as never)
		).rejects.toMatchObject({ status: 401 });
	});

	it('rejects non-admin callers with 403', async () => {
		await expect(
			POST({
				locals: { user: { id: 'user-1', role: 'user' } },
				request: makeRequest({ taskKey: 'task:missing' })
			} as never)
		).rejects.toMatchObject({ status: 403 });
	});

	it('rejects invalid JSON and invalid Zod payloads with 400', async () => {
		const badJson = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest('{not-json')
		} as never);
		expect(badJson.status).toBe(400);

		const badPayload = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({ taskKey: '' })
		} as never);
		expect(badPayload.status).toBe(400);
	});

	it('preserves the existing graph/task blocker without fabricating candidate rows', async () => {
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT',
			blocker: 'NO_VALIDATED_GRAPH_SNAPSHOT_MATCHES_THE_PROVEN_CHUNK_WORKSPACE_REVISION',
			provenChunks: [],
			contextManifest: null,
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'parent-atlas-retrieval-fusion-reachability:known-task',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.schema).toBe('atlas.admin-batch-error-fix-response.v1');
		expect(body.status).toBe('BLOCKED_VERTICAL_SLICE');
		expect(body.blocker).toBe('BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT');
		expect(body.flow).toBeNull();
		expect(body.completionAllowed).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.writesPerformed).toBe(false);
	});

	it('blocks before candidate resolution when workspace grant scope is missing', async () => {
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			provenChunks: [{ sourceRef: 'src/example.ts' }],
			contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({ taskKey: 'task:known' })
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED');
		expect(body.blocker).toBe('WORKSPACE_ID_AND_REPOSITORY_ID_REQUIRED_BEFORE_SOURCE_READ');
		expect(body.flow).toBeNull();
		expect(body.completionAllowed).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.writesPerformed).toBe(false);
		expect(runTaskToAceVerticalSliceV1).not.toHaveBeenCalled();
	});

	it('does not proceed to source bytes when the task-scoped grant lookup returns no grant', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockImplementation(async (input) => {
			const authorized = await input.authorizeSourceRead?.({
				taskId: 'task:ml-cpu-01',
				sourceRef: 'src/example.ts',
				sourceRevision: workspaceRev,
				workspaceRevision: workspaceRev
			});
			return {
				schema: 'atlas.task-to-ace-vertical-slice.v1',
				status: authorized ? 'ADMITTED_AND_REPLAYED' : 'BLOCKED_SOURCE_READ_AUTHORIZATION',
				blocker: authorized ? undefined : 'NO_ACTIVE_TASK_SCOPED_SOURCE_READ_GRANT',
				provenChunks: [],
				contextManifest: null,
				canonicalAuthority: false,
				writesPerformed: false
			} as never;
		});
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_AUTHORIZATION');
		expect(body.blocker).toBe('NO_ACTIVE_TASK_SCOPED_SOURCE_READ_GRANT');
		expect(pool.query).toHaveBeenCalledTimes(1);
	});

	it('blocks with BLOCKED_AUTHORIZATION when no active ATLAS_TASK_EVIDENCE_READ grant exists for the task sources', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			taskIdentity: { stableKey: 'task:ml-cpu-01' },
			provenChunks: [{ sourceRef: 'src/example.ts', workspaceRevision: workspaceRev }],
			contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_AUTHORIZATION');
		expect(body.blocker).toBe('NO_ACTIVE_ATLAS_TASK_EVIDENCE_READ_GRANT_FOR_TASK_SOURCES');
		expect(body.completionAllowed).toBe(false);
	});

	it('advances past authorization to BLOCKED_NUMERICAL_ARTIFACT when an active ATLAS_TASK_EVIDENCE_READ grant covers all chunks', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(pool.query).mockResolvedValue({
			rows: [
				{
					actor_id: 'admin-1',
					actor_type: 'USER',
					tenant_id: null,
					workspace_id: '625743d2-092b-4fa8-abe0-9dc094920c80',
					workspace_revision: workspaceRev,
					repository_id: 'repo:root',
					permitted_source_refs: ['src/example.ts'],
					grant_revision: `sha256:${'c'.repeat(64)}`,
					status: 'GRANTED',
					issued_at: '2026-12-01T00:00:00.000Z',
					expires_at: null,
					revoked_at: null,
					task_id: 'task:ml-cpu-01',
					operation_scope: 'ATLAS_TASK_EVIDENCE_READ'
				}
			]
		} as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockImplementation(async (input) => {
			const authorized = await input.authorizeSourceRead?.({
				taskId: 'task:ml-cpu-01',
				sourceRef: 'src/example.ts',
				sourceRevision: workspaceRev,
				workspaceRevision: workspaceRev
			});
			expect(authorized).toBe(true);
			return {
				schema: 'atlas.task-to-ace-vertical-slice.v1',
				status: 'ADMITTED_AND_REPLAYED',
				taskIdentity: { stableKey: 'task:ml-cpu-01' },
				provenChunks: [{ sourceRef: 'src/example.ts', workspaceRevision: workspaceRev }],
				contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
				canonicalAuthority: false,
				writesPerformed: false
			} as never;
		});

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_NUMERICAL_ARTIFACT');
		expect(body.blocker).toBe('NO_PERSISTED_REPRESENTATION_BUFFER_OR_SOM_ARTIFACT_FOR_WORKSPACE_REVISION');
		expect(body.completionAllowed).toBe(false);
		expect(pool.query).toHaveBeenCalledTimes(2); // Pre-read authorization and fresh post-read grant check.
	});
});
