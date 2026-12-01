// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const touched = vi.hoisted(() => vi.fn());
vi.mock('$app/environment', () => ({ dev: true, browser: false, building: false }));
// Any database or session use would mean the guard let the request through.
vi.mock('$lib/server/db/client', () => ({ db: new Proxy({}, { get: () => touched() }), pool: { query: touched } }));
vi.mock('$lib/server/db/client.js', () => ({ db: new Proxy({}, { get: () => touched() }), pool: { query: touched } }));

import { GET, POST } from './+server.js';

const event = (headers: Record<string, string>, clientAddress = '127.0.0.1', host = 'localhost:5178') => {
	const url = new URL(`http://${host}/api/auth/demo-login?email=someone%40example.test&role=admin`);
	return { url, request: new Request(url, { headers }), cookies: { set: touched }, getClientAddress: () => clientAddress } as never;
};

describe('demo-login accepts direct local requests only', () => {
	it.each([
		['a proxied request', () => event({ 'x-forwarded-for': '172.18.0.1' })],
		['a remote caller', () => event({}, '192.168.1.20')],
		['another website', () => event({ 'sec-fetch-site': 'cross-site' }, '127.0.0.1', 'localhost:5173')],
	])('refuses %s without touching accounts', async (_label, build) => {
		for (const handler of [GET, POST]) {
			expect((await handler(build())).status).toBe(403);
		}
		expect(touched).not.toHaveBeenCalled();
	});
});
