/**
 * DAG-Hit Envelope Persist
 *
 * Temporary binary blob store for gRPC/protobuf DAG-hit packets.
 * Uses packet_binary_registry as the canonical transient blob registry.
 * Separate from metadata registries — these are transient binary payloads.
 */

import { createHash } from 'node:crypto';
import { db } from '$lib/server/db/client.js';
import { eq, sql } from 'drizzle-orm';
import { encodePacketToMsgpack, decodePacketFromMsgpack } from './packet-msgpack-codec.js';
import type { PacketTopologyEnvelope } from '$lib/server/hyperrag/packet-topology-envelope.js';
import { packetBinaryRegistry } from '$lib/server/db/schema/packet-binary-registry.js';

type DagHitSource = 'dag_hit' | 'cache_swap' | 'repair';

function sha256Hex(input: Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Persist a packet envelope as a binary blob with TTL.
 * Returns the packet_key on success.
 */
export async function persistDagHitEnvelope(
  packet: PacketTopologyEnvelope,
  source: DagHitSource,
  ttlSeconds = 300
): Promise<string> {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > 2147483647) {
    throw new Error('DAG_HIT_INVALID_TTL');
  }
  const binary = encodePacketToMsgpack(packet);
  const hash = sha256Hex(binary);

  await db
    .insert(packetBinaryRegistry)
    .values({
      packetKey: packet.packet_key,
      packetId: packet.packet_id,
      packetUlid: packet.packet_ulid ?? null,
      titleId: packet.title_id,
      featureId: packet.feature_id,
      sourceRef: packet.source_ref,
      communityId: packet.community_id ?? null,
      somRow: packet.som_row ?? null,
      somCol: packet.som_col ?? null,
      transportType: 'grpc',
      payloadFormat: 'msgpack',
      binaryPayload: Buffer.from(binary),
      payloadHash: hash,
      ttlSeconds,
      dagHitKind: source,
      updatedAt: new Date(),
      lastAccessedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: packetBinaryRegistry.packetKey,
      set: {
        packetId: packet.packet_id,
        packetUlid: packet.packet_ulid ?? null,
        titleId: packet.title_id,
        featureId: packet.feature_id,
        sourceRef: packet.source_ref,
        communityId: packet.community_id ?? null,
        somRow: packet.som_row ?? null,
        somCol: packet.som_col ?? null,
        transportType: 'grpc',
        payloadFormat: 'msgpack',
        binaryPayload: Buffer.from(binary),
        payloadHash: hash,
        ttlSeconds,
        dagHitKind: source,
        updatedAt: new Date(),
        lastAccessedAt: new Date(),
      },
    });

  return packet.packet_key;
}

/**
 * Retrieve a binary blob by packet_key. Returns null if not found or expired.
 */
export async function retrieveDagHitEnvelope(
  packetKey: string
): Promise<PacketTopologyEnvelope | null> {
  const rows = await db
    .select({
      binaryPayload: packetBinaryRegistry.binaryPayload,
      updatedAt: packetBinaryRegistry.updatedAt,
      payloadHash: packetBinaryRegistry.payloadHash,
      payloadFormat: packetBinaryRegistry.payloadFormat,
      packetId: packetBinaryRegistry.packetId,
      sourceRef: packetBinaryRegistry.sourceRef,
      titleId: packetBinaryRegistry.titleId,
      featureId: packetBinaryRegistry.featureId,
      ttlSeconds: packetBinaryRegistry.ttlSeconds,
    })
    .from(packetBinaryRegistry)
    .where(eq(packetBinaryRegistry.packetKey, packetKey))
    .limit(1);

  const row = rows[0];
  if (!row?.binaryPayload) return null;

  if (!row.updatedAt || !Number.isSafeInteger(row.ttlSeconds) || row.ttlSeconds <= 0) return null;
  if (row.updatedAt.getTime() + row.ttlSeconds * 1000 <= Date.now()) return null;
  if (row.payloadFormat !== 'msgpack' || !Buffer.isBuffer(row.binaryPayload)) return null;
  if (sha256Hex(row.binaryPayload) !== row.payloadHash) return null;

  try {
    const decoded = decodePacketFromMsgpack(row.binaryPayload);
    if (decoded.packet_key !== packetKey || decoded.packet_id !== row.packetId ||
        decoded.source_ref !== row.sourceRef || decoded.title_id !== row.titleId ||
        decoded.feature_id !== row.featureId) return null;
    // Transport integrity only: caller must independently qualify source/revision.
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Purge all expired blobs. Safe to call on a schedule.
 */
export async function purgeExpiredDagHitEnvelopes(): Promise<number> {
  const result = await db.execute(sql`
    DELETE FROM packet_binary_registry
    WHERE (updated_at + (ttl_seconds || ' seconds')::interval) <= NOW()
  `);
  return (result as { rowCount?: number }).rowCount ?? 0;
}
