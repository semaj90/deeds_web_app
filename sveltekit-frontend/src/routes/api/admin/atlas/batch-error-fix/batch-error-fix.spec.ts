import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './+server.js';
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
				taskKey: 'parent-atlas-retrieval-fusion-reachability:known-task'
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

	it('blocks after a successful graph slice when the server cannot resolve actor/workspace/source grant scope', async () => {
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
		expect(body.blocker).toBe('NO_SERVER_RESOLVED_ACTOR_WORKSPACE_SOURCE_GRANT_FOR_TASK');
		expect(body.flow).toBeNull();
		expect(body.completionAllowed).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.writesPerformed).toBe(false);
	});
});
