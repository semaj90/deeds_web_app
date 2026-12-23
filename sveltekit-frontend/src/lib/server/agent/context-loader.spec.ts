// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db/client', () => ({ pool: { query } }));
vi.mock('$lib/server/cache/valkey-client-corrected', () => ({
	valkey: { get: vi.fn(async () => null), setex: vi.fn(async () => 'OK') },
}));

import { loadContextPackets } from './context-loader';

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
});
