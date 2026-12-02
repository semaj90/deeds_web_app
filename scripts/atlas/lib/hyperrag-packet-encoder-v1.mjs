import { createHash } from 'node:crypto';
import path from 'node:path';
import { encode, decode } from '../../../sveltekit-frontend/node_modules/@msgpack/msgpack/dist.esm/index.mjs';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Build the canonical MessagePack payload for a HyperRAG registry packet.
 * Pure transformation; never persists hiddenThoughts, kv_cache, or tensors.
 */
export function buildHyperragMsgpackPayloadV1(packet) {
  return {
    packet_key: packet.packet_key,
    source_ref: packet.source_ref,
    source_ref_key: packet.source_ref_key,
    canonical_source_ref: packet.canonical_source_ref,
    file_path: packet.file_path,
    directory_path: packet.directory_path,
    feature_id: packet.feature_id,
    title_id: packet.title_id,
    tree_node_id: packet.tree_node_id,
    parent_node_id: packet.parent_node_id || null,
    root_node_id: packet.root_node_id || null,
    domain_class: packet.domain_class,
    ontology_label: packet.ontology_label,
    topology_label: packet.topology_label,
    used_concepts: packet.used_concepts,
    ast_symbols: packet.ast_symbols,
    lexical_features: packet.lexical_features,
    entities: packet.entities,
    qdrant_point_id: packet.qdrant_point_id,
    community_id: packet.community_id,
    som_row: packet.som_row,
    som_col: packet.som_col,
    som_cluster: packet.som_cluster,
    kmeans_cluster: packet.kmeans_cluster,
    page_rank_score: packet.page_rank_score,
    cheirank_score: packet.cheirank_score,
    k_core: packet.k_core,
    routing_hints: packet.routing_hints,
    acp: packet.acp,
    provenance: packet.provenance,
  };
}

/**
 * Pure MessagePack encoder for a HyperRAG packet (no PG18 or Valkey writes).
 */
export function encodeHyperragPacketV1(packet) {
  const payload = buildHyperragMsgpackPayloadV1(packet);
  const msgpackBytes = Buffer.from(encode(payload));
  const checksum = sha256(msgpackBytes);
  const traceId = payload.acp?.trace_id ?? null;
  const registryPath = path.join('memory', 'packets', 'hyperrag', `${packet.packet_key}.msgpack`);
  const valkeyKey = `bitfrost:hyperrag:${packet.packet_key}`;
  return { payload, msgpackBytes, checksum, traceId, registryPath, valkeyKey };
}

/**
 * Independent binary readback verifier for persisted HyperRAG MessagePack files.
 */
export function verifyHyperragMsgpackBundleV1(msgpackBuffer, manifestEntries) {
  if (!Buffer.isBuffer(msgpackBuffer)) {
    throw new Error('HYPERRAG_READBACK_BUFFER_REQUIRED');
  }
  if (!Array.isArray(manifestEntries) || manifestEntries.length === 0) {
    throw new Error('HYPERRAG_READBACK_ENTRIES_REQUIRED');
  }

  let expectedOffset = 0;
  const seenKeys = new Set();
  const decodedPackets = [];

  for (const entry of manifestEntries) {
    if (entry.planned === true) {
      throw new Error(`HYPERRAG_READBACK_PLANNED_ONLY:${entry.packet_key}`);
    }
    if (!entry.packet_key || seenKeys.has(entry.packet_key)) {
      throw new Error(`HYPERRAG_READBACK_DUPLICATE_OR_EMPTY_KEY:${entry.packet_key}`);
    }
    seenKeys.add(entry.packet_key);

    if (!Number.isSafeInteger(entry.offset) || !Number.isSafeInteger(entry.length) || entry.length <= 0) {
      throw new Error(`HYPERRAG_READBACK_INVALID_SPAN:${entry.packet_key}`);
    }
    if (entry.offset !== expectedOffset) {
      throw new Error(`HYPERRAG_READBACK_OFFSET_GAP_OR_OVERLAP:${entry.packet_key}`);
    }
    if (entry.offset + entry.length > msgpackBuffer.length) {
      throw new Error(`HYPERRAG_READBACK_OUT_OF_BOUNDS:${entry.packet_key}`);
    }

    const slice = msgpackBuffer.subarray(entry.offset, entry.offset + entry.length);
    const actualSha = sha256(slice);
    if (actualSha !== entry.checksum_sha256) {
      throw new Error(`HYPERRAG_READBACK_CHECKSUM_MISMATCH:${entry.packet_key}`);
    }

    const decoded = decode(slice);
    if (!decoded || decoded.packet_key !== entry.packet_key) {
      throw new Error(`HYPERRAG_READBACK_IDENTITY_MISMATCH:${entry.packet_key}`);
    }
    decodedPackets.push(decoded);
    expectedOffset += entry.length;
  }

  if (expectedOffset !== msgpackBuffer.length) {
    throw new Error(`HYPERRAG_READBACK_TRAILING_BYTES:${msgpackBuffer.length - expectedOffset}`);
  }

  return {
    verifiedCount: decodedPackets.length,
    totalBytes: msgpackBuffer.length,
    decodedPackets,
  };
}
