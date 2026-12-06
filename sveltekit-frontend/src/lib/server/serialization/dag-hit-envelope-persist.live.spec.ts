// @vitest-environment node
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { db } from '$lib/server/db/client.js';
import { packetBinaryRegistry } from '$lib/server/db/schema/packet-binary-registry.js';
import type { PacketTopologyEnvelope } from '$lib/server/hyperrag/packet-topology-envelope.js';
import {
	persistDagHitEnvelope,
	purgeExpiredDagHitEnvelopes,
	retrieveDagHitEnvelope,
} from './dag-hit-envelope-persist.js';

// Live proof against the real packet_binary_registry table. Opt-in: ATLAS_LIVE_PACKET_BINARY_TEST=1.
// Uses one synthetic packet_key (random 64-hex, never a real packet) and always deletes it afterwards.
const enabled = process.env.ATLAS_LIVE_PACKET_BINARY_TEST === '1';

describe.skipIf(!enabled)('dag-hit envelope persistence against the live packet_binary_registry', () => {
	const packetKey = randomBytes(32).toString('hex');
	const packet = {
		packet_key: packetKey,
		packet_id: randomUUID(),
		title_id: 'title:live-test',
		feature_id: 'live.test',
		source_ref: 'live-test/synthetic.ts',
		created_at: new Date().toISOString(),
	} as PacketTopologyEnvelope;

	const row = async () =>
		(await db.select().from(packetBinaryRegistry).where(eq(packetBinaryRegistry.packetKey, packetKey)).limit(1))[0];
	const ageRow = (seconds: number) =>
		db
			.update(packetBinaryRegistry)
			.set({
				createdAt: sql`now() - (${seconds} * interval '1 second')`,
				updatedAt: sql`now() - (${seconds} * interval '1 second')`,
			})
			.where(eq(packetBinaryRegistry.packetKey, packetKey));

	afterAll(async () => {
		await db.delete(packetBinaryRegistry).where(eq(packetBinaryRegistry.packetKey, packetKey));
	});

	it('round-trips and stores sha256 of the serialized bytes', async () => {
		await persistDagHitEnvelope(packet, 'cache_swap', 300);
		const stored = await row();
		expect(stored).toBeDefined();
		const bytes = Buffer.from(stored!.binaryPayload);
		expect(stored!.payloadHash).toBe(createHash('sha256').update(bytes).digest('hex'));
		const back = await retrieveDagHitEnvelope(packetKey);
		expect(back?.packet_key).toBe(packetKey);
		expect(back?.source_ref).toBe('live-test/synthetic.ts');
	});

	it('refuses a tampered payload before decoding it', async () => {
		const stored = await row();
		const tampered = Buffer.from(stored!.binaryPayload);
		tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
		await db.update(packetBinaryRegistry).set({ binaryPayload: tampered }).where(eq(packetBinaryRegistry.packetKey, packetKey));
		await expect(retrieveDagHitEnvelope(packetKey)).rejects.toThrow('DAG_HIT_PAYLOAD_HASH_MISMATCH');
	});

	it('refuses a legacy row with no byte hash', async () => {
		await persistDagHitEnvelope(packet, 'cache_swap', 300);
		await db.update(packetBinaryRegistry).set({ payloadHash: null }).where(eq(packetBinaryRegistry.packetKey, packetKey));
		await expect(retrieveDagHitEnvelope(packetKey)).rejects.toThrow('DAG_HIT_PAYLOAD_HASH_MISMATCH');
	});

	it('is readable just before expiry and not returned after it', async () => {
		await persistDagHitEnvelope(packet, 'cache_swap', 300);
		await ageRow(280);
		expect((await retrieveDagHitEnvelope(packetKey))?.packet_key).toBe(packetKey);
		await ageRow(320);
		expect(await retrieveDagHitEnvelope(packetKey)).toBeNull();
	});

	it('a refresh of an expired key makes it readable again, and purge removes only expired rows', async () => {
		await persistDagHitEnvelope(packet, 'cache_swap', 300);
		await ageRow(3600);
		expect(await retrieveDagHitEnvelope(packetKey)).toBeNull();
		await persistDagHitEnvelope(packet, 'cache_swap', 300);
		expect((await retrieveDagHitEnvelope(packetKey))?.packet_key).toBe(packetKey);
		await purgeExpiredDagHitEnvelopes();
		expect(await row()).toBeDefined();
		await ageRow(3600);
		await purgeExpiredDagHitEnvelopes();
		expect(await row()).toBeUndefined();
	});
});
