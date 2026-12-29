// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
const valkeyGet = vi.hoisted(() => vi.fn(async () => null as string | null));
vi.mock('$lib/server/db/client', () => ({ pool: { query } }));
vi.mock('$lib/server/cache/valkey-client-corrected', () => ({
	valkey: { get: valkeyGet, setex: vi.fn(async () => 'OK') },
}));

import { assembleAgentContext, loadContextPackets } from './context-loader';

const row = {
	id: 'row-1',
	context_hash: 'sha256:abc',
	query: 'Do the task',
	context_json: { sourceRef: 'tasks.md#L1', recommendation: { recommendation: 'Run the check' } },
	created_at: new Date(0),
};

describe('task packet reader', () => {
	beforeEach(() => query.mockReset().mockResolvedValue({ rows: [row] }));

	it('reads the task-bound row for active_task using only real columns', async () => {
		const [packet] = await loadContextPackets('change#1', 'implement');
		expect(packet).toMatchObject({ packetType: 'active_task', sourceRef: 'tasks.md#L1', validated: false });
		expect(packet.content).toContain('Proposed (unreviewed): Run the check');
		expect(query).toHaveBeenCalledTimes(1);
		expect(query.mock.calls[0][0]).not.toMatch(/feature_id|packet_type|expires_at/);
	});

	it('keeps to the token budget and queries nothing for types the table cannot supply', async () => {
		expect(await loadContextPackets('change#1', 'implement', 1)).toEqual([]);
		query.mockClear();
		expect(await loadContextPackets('change#1', 'plan')).toEqual([]);
		expect(query).not.toHaveBeenCalled();
	});

	it('tracks real dbHits and cacheHits in assembleAgentContext', async () => {
		valkeyGet.mockResolvedValueOnce(null);
		const fromDb = await assembleAgentContext('change#1', 'run-1', 'implement', 'H1');
		expect(fromDb.dbHits).toBe(1);
		expect(fromDb.cacheHits).toBe(0);

		query.mockClear();
		const cachedPacket = JSON.stringify([{
			packetId: 'row-1',
			packetType: 'active_task',
			sourceRef: 'tasks.md#L1',
			contentHash: 'sha256:abc',
			authority: 0,
			relevance: 0,
			stateCompatibility: 0,
			validated: false,
			estimatedTokens: 12,
			content: 'cached',
			createdAt: new Date(0).toISOString(),
		}]);
		valkeyGet.mockImplementation(async (key: string) =>
			key.endsWith(':active_task') ? cachedPacket : null
		);
		const fromCache = await assembleAgentContext('change#1', 'run-2', 'implement', 'H1');
		expect(fromCache.cacheHits).toBe(1);
		expect(fromCache.dbHits).toBe(0);
		expect(query).not.toHaveBeenCalled();
	});
});
