import { describe, expect, it, vi } from 'vitest';
import { executePacketWriteTransaction } from './packet-write-transaction-v1.js';
import type { PacketWriteRequestV1 } from './packet-write-decision-v1.js';

const current = {
	source_ref: 'src/a.ts',
	source_revision: 'rev-1',
	workspace_revision: 7,
	content_hash: 'digest-1',
};
const request: PacketWriteRequestV1 = {
	packetKey: 'packet-a',
	sourceRef: current.source_ref,
	sourceRevision: 'rev-2',
	workspaceRevision: '7',
	contentDigest: 'digest-1',
	expectedCurrentSourceRevision: 'rev-1',
};

function clientFor(updateRows = [{ packet_key: request.packetKey }], stored = current) {
	const query = vi.fn(async (sql: string, values: unknown[]) => {
		const positions = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
		expect(Math.max(...positions)).toBe(values.length);
		if (sql.includes('SELECT source_ref')) return { rows: [stored] };
		if (sql.includes('UPDATE atlas_packets')) return { rows: updateRows };
		return { rows: [] };
	});
	return { query };
}

describe('packet write transaction identity guards', () => {
	it('rejects a content change before issuing a write', async () => {
		const client = clientFor();
		await expect(executePacketWriteTransaction(client as never, {
			...request, contentDigest: 'digest-2',
		})).rejects.toThrow('PACKET_WRITE_CONTENT_REBUILD_REQUIRED');
		expect(client.query).toHaveBeenCalledTimes(1);
	});

	it('rejects a workspace move before issuing a write', async () => {
		const client = clientFor();
		await expect(executePacketWriteTransaction(client as never, {
			...request, workspaceRevision: '8',
		})).rejects.toThrow('PACKET_WRITE_WORKSPACE_ADMISSION_REQUIRED');
		expect(client.query).toHaveBeenCalledTimes(1);
	});

	it('rejects missing content and workspace evidence on an advance', async () => {
		for (const [overrides, error] of [
			[{ contentDigest: null }, 'PACKET_WRITE_CONTENT_REBUILD_REQUIRED'],
			[{ workspaceRevision: null }, 'PACKET_WRITE_WORKSPACE_ADMISSION_REQUIRED'],
		] as const) {
			const client = clientFor();
			await expect(executePacketWriteTransaction(client as never, { ...request, ...overrides }))
				.rejects.toThrow(error);
			expect(client.query).toHaveBeenCalledTimes(1);
		}
	});

	it('rejects an advance when stored identity is incomplete', async () => {
		const client = clientFor(undefined, { ...current, content_hash: '' });
		await expect(executePacketWriteTransaction(client as never, request))
			.rejects.toThrow('PACKET_WRITE_CURRENT_IDENTITY_UNPROVEN');
		expect(client.query).toHaveBeenCalledTimes(1);
	});

	it('guards the observed identity when advancing and emits one outbox event', async () => {
		const client = clientFor();
		const result = await executePacketWriteTransaction(client as never, request);
		expect(result.mutationApplied).toBe(true);
		expect(result.outboxEventId).toBeTruthy();
		expect(client.query.mock.calls[1][1]).toEqual([
			'rev-2', 'packet-a', 'rev-1', 'src/a.ts', '7', 'digest-1',
		]);
		expect(client.query.mock.calls[1][0]).toContain('content_hash IS NOT DISTINCT FROM $6');
		expect(client.query).toHaveBeenCalledTimes(4);
	});

	it('refuses a concurrent identity change without emitting an outbox event', async () => {
		const client = clientFor([]);
		await expect(executePacketWriteTransaction(client as never, request))
			.rejects.toThrow('PACKET_WRITE_TRANSACTION_RACE');
		expect(client.query).toHaveBeenCalledTimes(2);
	});

	it('keeps a replay free of packet and outbox writes', async () => {
		const client = clientFor();
		const result = await executePacketWriteTransaction(client as never, {
			...request, sourceRevision: 'rev-1',
		});
		expect(result.decision.decision).toBe('IDEMPOTENT_REPLAY');
		expect(result.mutationApplied).toBe(false);
		expect(result.outboxEventId).toBeNull();
		expect(client.query).toHaveBeenCalledTimes(2);
	});
});
