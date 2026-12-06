// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const touched = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db/client', () => ({ db: new Proxy({}, { get: () => touched() }), pool: { query: touched } }));
vi.mock('$lib/server/db/client.js', () => ({ db: new Proxy({}, { get: () => touched() }), pool: { query: touched } }));

import { GET, POST } from './+server.js';

describe('/api/persons-of-interest auth boundary (DEV_BYPASS_AUTH=false)', () => {
	it('returns 401 on GET and POST when locals.user is missing without touching DB', async () => {
		const url = new URL('http://localhost:5173/api/persons-of-interest');
		const getRes = await GET({ url, locals: {}, request: new Request(url) } as never);
		expect(getRes.status).toBe(401);

		const postRes = await POST({
			url,
			locals: {},
			request: new Request(url, { method: 'POST', body: JSON.stringify({ name: 'Test' }) }),
		} as never);
		expect(postRes.status).toBe(401);
		expect(touched).not.toHaveBeenCalled();
	});
});
