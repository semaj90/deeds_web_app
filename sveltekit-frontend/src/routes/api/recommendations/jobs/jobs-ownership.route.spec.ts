// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/redis.js', () => ({ getRedis: () => ({ get }) }));

import { GET } from './[jobId]/+server.js';

const jobId = '6b2749f6-03d8-42b7-a4e0-93983c62cc1d';
const call = (userId: string) => GET({ params: { jobId }, locals: { user: { id: userId } } } as never);

describe('GET recommendation job is limited to its creator', () => {
	beforeEach(() => {
		get.mockReset();
		get.mockImplementation(async (key: string) =>
			key.startsWith('rec:job:')
				? JSON.stringify({ status: 'complete', userId: '1' })
				: JSON.stringify({ recommendations: [{ documentId: 'd1', title: 'Secret title' }] }));
	});

	it('returns the results to the creator', async () => {
		const response = await call('1');
		expect(response.status).toBe(200);
		expect(JSON.stringify(await response.json())).toContain('Secret title');
	});

	it('answers another user exactly like a missing job and reads no results', async () => {
		const other = await call('2');
		const otherBody = await other.json();
		expect(other.status).toBe(404);
		expect(JSON.stringify(otherBody)).not.toContain('Secret title');
		expect(get).toHaveBeenCalledTimes(1);
		get.mockReset();
		get.mockResolvedValue(null);
		expect(await (await call('2')).json()).toEqual(otherBody);
	});

	it('refuses a job that records no creator', async () => {
		get.mockResolvedValue(JSON.stringify({ status: 'complete' }));
		expect((await call('1')).status).toBe(404);
	});
});
