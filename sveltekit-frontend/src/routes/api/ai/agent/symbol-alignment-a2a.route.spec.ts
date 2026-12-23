// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runGemma4Agent = vi.hoisted(() => vi.fn());
const executeACPTool = vi.hoisted(() => vi.fn());

vi.mock('$lib/server/ai/gemma4-agent.js', () => ({ runGemma4Agent }));
vi.mock('$lib/server/redis.js', () => ({ getRedis: () => ({ incr: async () => 1, expire: async () => 1 }) }));
vi.mock('$lib/server/features/observability/index.js', () => ({ recordSearchQuery: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ pool: {} }));
vi.mock('$lib/server/services/knowledge-search/ACPToolRegistry.js', () => ({ executeACPTool }));

import { POST } from './+server.js';

function call(role: string) {
	return POST({
		request: new Request('http://localhost/api/ai/agent', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				id: 't1',
				message: { role: 'user', parts: [{ data: {} }] },
				metadata: { skill: 'symbol-alignment', file: 'a.ts', maxSymbols: 2, registry: false },
			}),
		}),
		locals: { user: { id: 'user-1', role } },
	} as unknown as Parameters<typeof POST>[0]);
}

describe('A2A skill symbol-alignment', () => {
	beforeEach(() => {
		runGemma4Agent.mockReset();
		executeACPTool.mockReset();
		executeACPTool.mockResolvedValue({ success: true, data: { writesPerformed: false } });
	});

	it('dispatches to the ACP handler without a model round', async () => {
		const body = await (await call('admin')).json();
		expect(executeACPTool).toHaveBeenCalledWith('atlas:symbol-align', { file: 'a.ts', maxSymbols: 2, registry: false });
		expect(body.status.state).toBe('completed');
		expect(body.artifacts[0].parts[0].data.writesPerformed).toBe(false);
		expect(runGemma4Agent).not.toHaveBeenCalled();
	});

	it('refuses a role without search:read before dispatch', async () => {
		const response = await call('unknown-role');
		expect(response.status).toBe(403);
		expect(executeACPTool).not.toHaveBeenCalled();
	});
});
