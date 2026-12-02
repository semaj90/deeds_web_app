import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeHyperragPacketV1,
  verifyHyperragMsgpackBundleV1,
} from './hyperrag-packet-encoder-v1.mjs';

function makeSamplePacket(key, idx) {
  return {
    packet_key: key,
    source_ref: `sveltekit-frontend/src/lib/sample-${idx}.ts`,
    source_ref_key: `sveltekit-frontend/src/lib/sample-${idx}.ts`,
    canonical_source_ref: `sveltekit-frontend/src/lib/sample-${idx}.ts`,
    file_path: `sveltekit-frontend/src/lib/sample-${idx}.ts`,
    directory_path: 'sveltekit-frontend/src/lib',
    feature_id: `feat-${idx}`,
    title_id: `title-${idx}`,
    tree_node_id: idx,
    parent_node_id: null,
    root_node_id: null,
    domain_class: 'retrieval',
    ontology_label: 'ATLAS:Retrieval',
    topology_label: 'som:0:0',
    used_concepts: ['unicode-✓-🚀', 'null-vs-zero'],
    ast_symbols: ['encodePacket'],
    lexical_features: ['msgpack', 'sha256'],
    entities: [],
    qdrant_point_id: idx === 0 ? 0 : idx,
    community_id: 0,
    som_row: 0,
    som_col: 0,
    som_cluster: 0,
    kmeans_cluster: 0,
    page_rank_score: 0.0,
    cheirank_score: 0.0,
    k_core: 1,
    routing_hints: ['IN_DOMAIN:feat->retrieval'],
    acp: { trace_id: `trace-${idx}` },
    provenance: { zero: 0, missing: null },
  };
}

test('pure encoder serializes and verifies offsets, checksums, null vs zero, and unicode', () => {
  const packets = [makeSamplePacket('pkt-0', 0), makeSamplePacket('pkt-1', 1)];
  const chunks = [];
  const entries = [];
  let offset = 0;

  for (const pkt of packets) {
    const encoded = encodeHyperragPacketV1(pkt);
    assert.ok(encoded.msgpackBytes.length > 0);
    assert.match(encoded.checksum, /^[a-f0-9]{64}$/);
    chunks.push(encoded.msgpackBytes);
    entries.push({
      packet_key: pkt.packet_key,
      offset,
      length: encoded.msgpackBytes.length,
      checksum_sha256: encoded.checksum,
      planned: false,
    });
    offset += encoded.msgpackBytes.length;
  }

  const bundle = Buffer.concat(chunks);
  const readback = verifyHyperragMsgpackBundleV1(bundle, entries);
  assert.equal(readback.verifiedCount, 2);
  assert.equal(readback.totalBytes, bundle.length);
  assert.equal(readback.decodedPackets[0].qdrant_point_id, 0);
  assert.equal(readback.decodedPackets[0].parent_node_id, null);
  assert.deepEqual(readback.decodedPackets[0].used_concepts, ['unicode-✓-🚀', 'null-vs-zero']);
});

test('readback rejects planned-only, checksum corruption, and overlapping offsets', () => {
  const pkt = makeSamplePacket('pkt-0', 0);
  const encoded = encodeHyperragPacketV1(pkt);
  const entry = {
    packet_key: 'pkt-0',
    offset: 0,
    length: encoded.msgpackBytes.length,
    checksum_sha256: encoded.checksum,
    planned: false,
  };

  assert.throws(
    () => verifyHyperragMsgpackBundleV1(encoded.msgpackBytes, [{ ...entry, planned: true }]),
    /HYPERRAG_READBACK_PLANNED_ONLY/
  );
  assert.throws(
    () => verifyHyperragMsgpackBundleV1(encoded.msgpackBytes, [{ ...entry, checksum_sha256: '0'.repeat(64) }]),
    /HYPERRAG_READBACK_CHECKSUM_MISMATCH/
  );
  assert.throws(
    () => verifyHyperragMsgpackBundleV1(encoded.msgpackBytes, [entry, { ...entry, packet_key: 'pkt-1', offset: 1 }]),
    /HYPERRAG_READBACK_OFFSET_GAP_OR_OVERLAP/
  );
});
