// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ db: { select: mocks.select }, pool: {} }));

const TRACE = '11111111-1111-4111-8111-111111111111';
const admin = { id: '1', role: 'admin' };
const member = { id: '2', role: 'user' };

async function call(method: 'GET' | 'DELETE', { user, traceId = TRACE, query = '' }: { user?: unknown; traceId?: string; query?: string }) {
	const route = await import('./trace/[traceId]/+server.js');
	const url = new URL(`http://localhost/api/agent/trace/${traceId}${query}`);
	return route[method]({ params: { traceId }, url, locals: user ? { user } : {} } as never);
}

/** requireAdmin throws a SvelteKit HttpError, which the framework turns into the response. */
const thrownStatus = async (promise: Promise<unknown>) => promise.then(() => 'did not throw', (error: { status?: number }) => error.status);

function rows(result: unknown[]) {
	mocks.select.mockReturnValue({ from: () => ({ where: () => ({ limit: async () => result }) }) });
}

describe('/api/agent/trace/[traceId] access', () => {
	beforeEach(() => vi.resetAllMocks());

	for (const method of ['GET', 'DELETE'] as const) {
		it(`${method} refuses anonymous and non-admin callers before touching the database`, async () => {
			expect(await thrownStatus(call(method, {}))).toBe(401);
			expect(await thrownStatus(call(method, { user: member }))).toBe(403);
			expect(mocks.select).not.toHaveBeenCalled();
		});

		it(`${method} rejects a non-UUID trace id`, async () => {
			expect((await call(method, { user: admin, traceId: 'not-a-uuid' })).status).toBe(400);
			expect(mocks.select).not.toHaveBeenCalled();
		});
	}

	it('returns the stored trace to an admin', async () => {
		rows([{ traceId: TRACE, prompt: 'fixture prompt', toolCalls: [], commands: [], retrievedPackets: [], selectedConcepts: [], outcome: 'success', retrievalStrategy: 'fusion', score: 1, createdAt: new Date('2026-11-28T00:00:00Z') }]);
		const response = await call('GET', { user: admin });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ traceId: TRACE, query: 'fixture prompt' });
	});

	it('reports null for anything the row does not record, and returns stored columns as recorded', async () => {
		rows([{ traceId: TRACE, taskId: 'trace:abc', traceSource: 'ci', prompt: 'p', toolCalls: [{ tool: 'a.search' }, { tool: 'b.read' }], commands: ['a.search', 'b.read'], retrievedPackets: ['packet:1'], selectedConcepts: ['c'], outcome: 'partial', retrievalStrategy: 'lexical_only', score: null, createdAt: new Date('2026-11-28T00:00:00Z') }]);
		const body = await (await call('GET', { user: admin })).json();
		expect(body.queryHash).toBeNull();
		expect(body.decision).toMatchObject({ candidates: null, selectedState: null, selectedTool: { name: 'a.search', readOnly: null } });
		expect(body.proposal).toMatchObject({ arguments: null, schemaValid: null, readOnly: null, sideEffectClass: null, approvalRequired: null });
		expect(body.execution).toMatchObject({ success: null, durationMs: null, resultCount: null, executedAt: null });
		expect(body.outcome).toMatchObject({ finalOutcome: 'partial', finalState: null, score: null });
		expect(body.recorded).toMatchObject({ taskId: 'trace:abc', retrievedPackets: ['packet:1'], toolCalls: [{ tool: 'a.search' }, { tool: 'b.read' }] });
		const jsonl = await (await call('GET', { user: admin, query: '?format=jsonl' })).text();
		expect(jsonl.split('\n').map((line) => JSON.parse(line).type)).toEqual(['decision', 'proposal', 'execution', 'outcome', 'recorded']);
	});

	it('answers 404 for a missing trace and 400 for a bad query', async () => {
		rows([]);
		expect((await call('GET', { user: admin })).status).toBe(404);
		expect((await call('GET', { user: admin, query: '?format=xml' })).status).toBe(400);
	});

	it('does not leak database error text', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.select.mockImplementation(() => { throw new Error('SELECT secret_column FROM agent_traces'); });
		const response = await call('GET', { user: admin });
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain('secret_column');
	});

	it('DELETE no longer claims to have archived anything', async () => {
		const response = await call('DELETE', { user: admin });
		expect(response.status).toBe(501);
		expect(await response.json()).toMatchObject({ code: 'NOT_IMPLEMENTED' });
	});
});
