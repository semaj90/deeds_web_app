// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runGemma4Agent = vi.hoisted(() => vi.fn());

vi.mock('$lib/server/ai/gemma4-agent.js', () => ({ runGemma4Agent }));
vi.mock('$lib/server/redis.js', () => ({ getRedis: () => ({ incr: async () => 1, expire: async () => 1 }) }));
vi.mock('$lib/server/features/observability/index.js', () => ({ recordSearchQuery: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ pool: {} }));

import { POST } from './+server.js';

function event(body: unknown) {
	return {
		request: new Request('http://localhost/api/ai/agent', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		}),
		locals: { user: { id: 'user-1' } },
	} as Parameters<typeof POST>[0];
}

const grants = { allowWriteTools: true, allowGatedTools: true, note: 'kept' };

describe('POST /api/ai/agent tool grants', () => {
	beforeEach(() => {
		runGemma4Agent.mockReset();
		runGemma4Agent.mockResolvedValue({ answer: 'ok', toolsUsed: [], sources: [] });
	});

	it.each([
		['native', { query: 'check', metadata: grants }],
		['A2A', { id: 't1', message: { role: 'user', parts: [{ text: 'check' }] }, metadata: grants }],
	])('drops caller-supplied grants (%s)', async (_label, body) => {
		const response = await POST(event(body));
		expect(response.status).toBe(200);
		const metadata = runGemma4Agent.mock.calls[0][1].metadata;
		expect(metadata).not.toHaveProperty('allowWriteTools');
		expect(metadata).not.toHaveProperty('allowGatedTools');
		expect(metadata.note).toBe('kept');
	});
});
