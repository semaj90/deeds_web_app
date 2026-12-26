// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const job = vi.hoisted(() => ({ enqueue: vi.fn(), reopen: vi.fn() }));
vi.mock('$lib/server/analysis/spz-encode-job-v1.js', async () => {
	const { z } = await import('zod');
	return {
		enqueueSpzEncodeJobV1: job.enqueue, reopenSpzEncodeJobV1: job.reopen,
		spzEncodeRequestSchemaV1: z.object({ profileId: z.literal('spz-8mib-v1') }).strict(),
	};
});
import { GET, POST } from './+server.js';

const params = { id: '10000000-0000-4000-8000-000000000001', evidenceId: '20000000-0000-4000-8000-000000000002' };
const jobId = '30000000-0000-8000-8000-000000000003';
const post = (body: unknown, user: unknown = { id: '7' }) =>
	POST({ params, locals: { user }, request: new Request('http://local', { method: 'POST', body: JSON.stringify(body) }) } as never) as Promise<Response>;
const get = (query: string, user: unknown = { id: '7' }) =>
	GET({ params, locals: { user }, url: new URL(`http://local/?${query}`) } as never) as Promise<Response>;
const shape = ['failureCode', 'jobStatus', 'manifest', 'manifestSha256', 'status'];

describe('SPZ encode route', () => {
	beforeEach(() => vi.resetAllMocks());

	it('requires a user and a valid body before touching the job', async () => {
		expect((await post({ profileId: 'spz-8mib-v1' }, null)).status).toBe(401);
		expect((await post({ profileId: 'other' })).status).toBe(400);
		expect((await get(`jobId=${jobId}`, null)).status).toBe(401);
		expect((await get('jobId=x')).status).toBe(400);
		expect(job.enqueue).not.toHaveBeenCalled();
		expect(job.reopen).not.toHaveBeenCalled();
	});

	it.each([['ACCEPTED', 202], ['RIGHTS_DECLARATION_FORBIDDEN', 403], ['NOT_FOUND', 404], ['STALE_SOURCE', 409], ['FAILED', 409], ['UNSUPPORTED_MEDIA', 415], ['RIGHTS_BLOCKED', 422]])(
		'maps %s to %i', async (status, code) => {
			job.enqueue.mockResolvedValue({ status });
			const response = await post({ profileId: 'spz-8mib-v1' });
			expect(response.status).toBe(code);
			expect(job.enqueue).toHaveBeenCalledWith({ actorId: 7, caseId: params.id, evidenceId: params.evidenceId }, { profileId: 'spz-8mib-v1' });
		});

	it('passes on the signed-in user only and rejects an owner, role or actor in the body', async () => {
		for (const claim of [{ actorId: 1 }, { role: 'admin' }, { caseOwnerId: 7 }]) {
			expect((await post({ profileId: 'spz-8mib-v1', ...claim })).status).toBe(400);
		}
		expect(job.enqueue).not.toHaveBeenCalled();
	});

	it('keeps one GET shape for pending, failed, missing and unavailable jobs', async () => {
		job.reopen.mockResolvedValueOnce({ status: 'PENDING', jobStatus: 'queued' })
			.mockResolvedValueOnce({ status: 'FAILED', jobStatus: 'failed', failureCode: 'SOURCE_MISSING' })
			.mockResolvedValueOnce({ status: 'NOT_FOUND' }).mockRejectedValueOnce(new Error('database down'));
		for (const code of [200, 200, 404, 503]) {
			const response = await get(`jobId=${jobId}`);
			expect(response.status).toBe(code);
			expect(Object.keys(await response.json()).sort()).toEqual(shape);
		}
	});

	it('labels downloaded bytes as derived', async () => {
		job.reopen.mockResolvedValue({ status: 'READY', manifest: { representation: 'DERIVED_FROM_CAPTURE' }, bytes: new Uint8Array([1, 2]) });
		const response = await get(`jobId=${jobId}&download=1`);
		expect(response.headers.get('X-Derived-Representation')).toBe('DERIVED_FROM_CAPTURE');
		expect(response.headers.get('Cache-Control')).toBe('private, no-store');
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
	});
});
