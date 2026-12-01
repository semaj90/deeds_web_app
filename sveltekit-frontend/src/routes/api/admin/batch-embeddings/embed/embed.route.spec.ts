import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getRedis: vi.fn(), embedText: vi.fn(), resolveCanonicalPacketKey: vi.fn() }));

vi.mock('$lib/server/redis.js', () => ({ getRedis: mocks.getRedis }));
vi.mock('$lib/server/embedding/embed.js', () => ({ embedText: mocks.embedText }));
vi.mock('$lib/server/atlas/identity/packet-identity-resolver.js', () => ({ resolveCanonicalPacketKey: mocks.resolveCanonicalPacketKey }));

import { POST } from './+server.js';

describe('POST /api/admin/batch-embeddings/embed authorization', () => {
	beforeEach(() => vi.clearAllMocks());

	it.each([
		[{ id: 'user-1', role: 'user' }, 403],
		[undefined, 401],
	] as const)('rejects non-admin caller before request parsing or side effects', async (user, status) => {
		const json = vi.fn();
		const event = { locals: { user }, request: { json } } as never;

		await expect(POST(event)).rejects.toMatchObject({ status });
		expect(json).not.toHaveBeenCalled();
		expect(mocks.getRedis).not.toHaveBeenCalled();
		expect(mocks.embedText).not.toHaveBeenCalled();
		expect(mocks.resolveCanonicalPacketKey).not.toHaveBeenCalled();
	});
});

describe('POST /api/admin/batch-embeddings/embed fails closed', () => {
	const real = Array.from({ length: 768 }, (_, i) => Math.sin(i + 1));
	const redis = { get: vi.fn(), setex: vi.fn() };
	const call = () =>
		POST({ locals: { user: { id: 'admin-1', role: 'admin' } }, request: { json: async () => ({ packetKey: 'p1', text: 'hello' }) } } as never);

	beforeEach(() => {
		vi.clearAllMocks();
		redis.get.mockResolvedValue(null);
		mocks.getRedis.mockReturnValue(redis);
		mocks.resolveCanonicalPacketKey.mockResolvedValue('p1');
	});

	it.each([
		['the embedder throws', () => mocks.embedText.mockRejectedValue(new Error('internal detail'))],
		['the vector is all zeros', () => mocks.embedText.mockResolvedValue(new Array(768).fill(0))],
		['the vector has the wrong size', () => mocks.embedText.mockResolvedValue(real.slice(0, 384))],
		['the vector has a non-finite value', () => mocks.embedText.mockResolvedValue([Number.NaN, ...real.slice(1)])],
	])('returns 503 and caches nothing when %s', async (_name, arrange) => {
		arrange();
		const response = await call();
		const body = await response.json();
		expect(response.status).toBe(503);
		expect(body).toMatchObject({ embedding: [], cacheHit: false, error: 'EMBEDDING_UNAVAILABLE' });
		expect(JSON.stringify(body)).not.toContain('internal detail');
		expect(redis.setex).not.toHaveBeenCalled();
	});

	it('returns and caches a usable embedding', async () => {
		mocks.embedText.mockResolvedValue(real);
		const response = await call();
		expect(response.status).toBe(200);
		expect((await response.json()).embedding).toEqual(real);
		expect(redis.setex).toHaveBeenCalledWith('bifrost:packet:p1', 3600, JSON.stringify(real));
	});

	it('ignores an unusable cached value and recomputes', async () => {
		redis.get.mockResolvedValue(JSON.stringify(new Array(768).fill(0)));
		mocks.embedText.mockResolvedValue(real);
		const body = await (await call()).json();
		expect(body).toMatchObject({ cacheHit: false, embedding: real });
		expect(mocks.embedText).toHaveBeenCalledTimes(1);
	});

	it('serves a usable cached value without embedding again', async () => {
		redis.get.mockResolvedValue(JSON.stringify(real));
		expect(await (await call()).json()).toMatchObject({ cacheHit: true, embedding: real });
		expect(mocks.embedText).not.toHaveBeenCalled();
	});
});
