import { beforeEach, describe, expect, it, vi } from 'vitest';

const execute = vi.hoisted(() => vi.fn());
const getAuthorizedCase = vi.hoisted(() => vi.fn());
const env = vi.hoisted(() => ({ SCENE_GENERATION_JOBS_ENABLED: true }));

vi.mock('$lib/server/db/client.js', () => ({
	db: { execute },
	pgRows: (result: { rows?: unknown[] }) => result.rows ?? [],
}));

vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase }));

vi.mock('$lib/server/env.server.js', () => ({ ENV: env }));

import { GET } from './+server.js';

const caseId = '89317a13-5ec2-4919-8795-1128bb01fdce';
const jobId = 'e24f9ad7-75b5-4f7c-9a40-1f305b6f0c51';
const sceneJobIds = ['a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002'];
const terminalStatuses = ['completed', 'failed', 'canceled', 'source_missing', 'source_stale'] as const;

function request(lastEventId?: string, after?: string, signal?: AbortSignal) {
	const headers = new Headers();
	if (lastEventId) headers.set('last-event-id', lastEventId);
	const query = after ? `?after=${encodeURIComponent(after)}` : '';
	return new Request(
		`http://localhost/api/cases/${caseId}/scene-reconstruction/jobs/${jobId}/events${query}`,
		{ headers, signal },
	);
}

function event(sequence: number, toStatus: string, fromStatus: string | null = 'queued') {
	return {
		job_status: toStatus,
		event_id: sceneJobIds[sequence % 2],
		job_id: jobId,
		sequence: String(sequence),
		from_status: fromStatus,
		to_status: toStatus,
		reason_code: `REASON_${sequence}`,
		created_at: new Date('2026-12-31T10:00:00.000Z'),
		details: { secret: 'must-not-leak' },
	};
}

/** Poll result: job row with events (or a single null-sequence row when caught up). */
function poll(jobStatus: string, events: ReturnType<typeof event>[] = []) {
	if (events.length === 0) return { rows: [{ job_status: jobStatus, event_id: null, sequence: null }] };
	return { rows: events.map((row) => ({ ...row, job_status: jobStatus })) };
}

function call(opts: { user?: { id: unknown } | null; lastEventId?: string; after?: string; params?: Record<string, string>; signal?: AbortSignal } = {}) {
	return GET({
		params: { id: caseId, jobId, ...opts.params },
		locals: { user: opts.user === undefined ? { id: 7 } : opts.user },
		request: request(opts.lastEventId, opts.after, opts.signal),
	} as never);
}

describe('case-scoped scene generation job SSE', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		env.SCENE_GENERATION_JOBS_ENABLED = true;
		getAuthorizedCase.mockResolvedValue({ id: caseId });
	});

	it('returns 401 without an authenticated user and touches nothing else', async () => {
		const response = await call({ user: null });
		expect(response.status).toBe(401);
		expect(getAuthorizedCase).not.toHaveBeenCalled();
		expect(execute).not.toHaveBeenCalled();
	});

	it('returns 400 for a malformed job or case ID', async () => {
		const badJob = await call({ params: { jobId: 'not-a-uuid' } });
		expect(badJob.status).toBe(400);
		const badCase = await call({ params: { id: 'nope' } });
		expect(badCase.status).toBe(400);
		expect(execute).not.toHaveBeenCalled();
	});

	it('returns 400 for an invalid resume cursor', async () => {
		const response = await call({ lastEventId: 'abc' });
		expect(response.status).toBe(400);
		expect(execute).not.toHaveBeenCalled();
	});

	it('returns 503 while SCENE_GENERATION_JOBS_ENABLED is off, before any DB access', async () => {
		env.SCENE_GENERATION_JOBS_ENABLED = false;
		const response = await call();
		expect(response.status).toBe(503);
		expect(getAuthorizedCase).not.toHaveBeenCalled();
		expect(execute).not.toHaveBeenCalled();
	});

	it('returns 404 when the actor is not authorized for the case', async () => {
		getAuthorizedCase.mockResolvedValue(null);
		const response = await call({ user: { id: 8 } });
		expect(response.status).toBe(404);
		expect(execute).not.toHaveBeenCalled();
	});

	it('returns 404 for an unknown job or a job that belongs to another case', async () => {
		execute.mockResolvedValueOnce({ rows: [] });
		const response = await call();
		expect(response.status).toBe(404);
		expect(execute).toHaveBeenCalledTimes(1);
	});

	it('returns 503 with a stable error when the database read fails', async () => {
		execute.mockRejectedValueOnce(new Error('connection refused'));
		const response = await call();
		expect(response.status).toBe(503);
	});

	it('replays strictly after the cursor with sequence as SSE id and omits details', async () => {
		execute
			.mockResolvedValueOnce({ rows: [{ job_id: jobId, case_id: caseId, status: 'running' }] })
			.mockResolvedValueOnce(poll('completed', [event(43, 'completed', 'running')]));

		const response = await call({ lastEventId: '42' });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		const body = await response.text();

		expect(body).toMatch(/^retry: [2-5]\d{3}\n\n/);
		expect(body).toContain('id: 43\n');
		expect(body).toContain('event: scene-job-event\n');
		expect(body).not.toContain('id: 42\n');
		const data = JSON.parse(body.split('data: ')[1].split('\n')[0]);
		expect(Object.keys(data).sort()).toEqual(
			['caseId', 'createdAt', 'eventId', 'fromStatus', 'jobId', 'reasonCode', 'sequence', 'toStatus'].sort(),
		);
		expect(data).toMatchObject({ caseId, jobId, sequence: 43, fromStatus: 'running', toStatus: 'completed' });
		expect(body).not.toContain('details');
		expect(body).not.toContain('must-not-leak');
	});

	it('uses the bounded ?after= cursor when no Last-Event-ID header is sent', async () => {
		execute
			.mockResolvedValueOnce({ rows: [{ job_id: jobId, case_id: caseId, status: 'running' }] })
			.mockResolvedValueOnce(poll('completed', [event(8, 'completed', 'running')]));
		const response = await call({ after: '7' });
		const body = await response.text();
		expect(body).toContain('id: 8\n');
		// The poll query is parameterised with the resume cursor (7).
		const pollQuery = execute.mock.calls[1][0];
		expect(JSON.stringify(pollQuery.values ?? pollQuery)).toContain('7');
	});

	it('rejects an unparseable ?after= cursor with 400', async () => {
		const response = await call({ after: '-1' });
		expect(response.status).toBe(400);
	});

	it.each(terminalStatuses)('closes the stream after a %s event and does not send later rows', async (terminal) => {
		execute
			.mockResolvedValueOnce({ rows: [{ job_id: jobId, case_id: caseId, status: terminal }] })
			.mockResolvedValueOnce(poll(terminal, [event(1, 'running'), event(2, terminal, 'running')]));
		const response = await call();
		const body = await response.text();
		expect(body).toContain('id: 1\n');
		expect(body).toContain('id: 2\n');
		expect(body).toContain(`"toStatus":"${terminal}"`);
		expect(execute).toHaveBeenCalledTimes(2);
	});

	it('closes without waiting when the job is already terminal and the client is caught up', async () => {
		execute
			.mockResolvedValueOnce({ rows: [{ job_id: jobId, case_id: caseId, status: 'failed' }] })
			.mockResolvedValueOnce(poll('failed'));
		const response = await call({ lastEventId: '9' });
		const body = await response.text();
		expect(body).not.toContain('event: scene-job-event');
		expect(execute).toHaveBeenCalledTimes(2);
	});

	it('ends with AUTHORIZATION_REVOKED and sends no rows when access is withdrawn mid-stream', async () => {
		execute
			.mockResolvedValueOnce({ rows: [{ job_id: jobId, case_id: caseId, status: 'running' }] })
			.mockResolvedValueOnce(poll('running', [event(5, 'running')]));
		getAuthorizedCase
			.mockResolvedValueOnce({ id: caseId }) // initial admission
			.mockResolvedValueOnce(null); // recheck before sending rows
		const response = await call();
		const body = await response.text();
		expect(body).toContain('event: stream-ended\ndata: {"code":"AUTHORIZATION_REVOKED"}');
		expect(body).not.toContain('event: scene-job-event');
	});

	it('caps concurrent streams per job and releases the slot on cancel', async () => {
		// ReadableStream pulls eagerly, so a stream that ends immediately frees its slot.
		// Keep these streams open with a running, caught-up job (no events, no terminal status).
		const capJob = 'e24f9ad7-75b5-4f7c-9a40-1f305b6f0c52';
		execute.mockImplementation(async (query: unknown) => (
			JSON.stringify(query).includes('LEFT JOIN LATERAL')
				? poll('running')
				: { rows: [{ job_id: capJob, case_id: caseId, status: 'running' }] }
		));
		const open = () => {
			return GET({
				params: { id: caseId, jobId: capJob },
				locals: { user: { id: 7 } },
				request: request(),
			} as never);
		};
		const first = await open();
		const second = await open();
		const third = await open();
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		expect(third.status).toBe(429);
		await first.body?.cancel();
		const fourth = await open();
		expect(fourth.status).toBe(200);
		await second.body?.cancel();
		await fourth.body?.cancel();
	});
});
