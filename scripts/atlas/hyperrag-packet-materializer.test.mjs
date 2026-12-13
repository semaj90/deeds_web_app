import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeHyperragPacketV1, verifyHyperragMsgpackBundleV1 } from './lib/hyperrag-packet-encoder-v1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = fs.readFileSync(path.join(root, 'scripts/atlas/hyperrag-packet-materializer.mjs'), 'utf8');

test('HyperRAG schema admission is apply-only', () => {
  assert.match(source, /if\s*\(APPLY\)\s+await\s+ensureHotTable\(client\)/);
  assert.equal([...source.matchAll(/await\s+ensureHotTable\(client\)/g)].length, 1);
});

test('HyperRAG registry upsert is apply-only', () => {
  assert.match(source, /const packed = APPLY\s*\?\s*await upsertRegistry\(client, registryPacket\)\s*:\s*EMIT_PACKETS\s*\?\s*encodeHyperragPacketV1\(registryPacket\)\s*:\s*null/);
  assert.doesNotMatch(source, /const packed = await upsertRegistry\(client, registryPacket\)/);
});

test('HyperRAG keeps dry-run output explicitly planned', () => {
  assert.match(source, /planned: !APPLY && !EMIT_PACKETS/);
  assert.match(source, /mode: APPLY \? 'apply' : EMIT_PACKETS \? 'emit-packets-readonly' : 'dry-run'/);
});

test('HyperRAG MsgPack encoder and independent readback verifier round-trip and reject corruption', () => {
  const pkt1 = encodeHyperragPacketV1({
    packet_key: 'ace:packet:test-1',
    source_ref: 'src/lib/a.ts',
    source_ref_key: 'src/lib/a.ts',
    canonical_source_ref: 'src/lib/a.ts',
    file_path: 'src/lib/a.ts',
    directory_path: 'src/lib',
    feature_id: 'feat:test',
    title_id: 'title:test',
    tree_node_id: 'node:1',
    domain_class: 'retrieval',
    ontology_label: 'ATLASDOM:retrieval',
    topology_label: 'topo:1',
    used_concepts: ['ATLASDOM:retrieval'],
    ast_symbols: ['searchRuntime'],
    lexical_features: ['search', 'runtime'],
    entities: ['SearchRuntime'],
    qdrant_point_id: 'pt-1',
    community_id: 'comm-1',
    som_row: 1,
    som_col: 2,
    som_cluster: 22,
    kmeans_cluster: 3,
    page_rank_score: 0.42,
    cheirank_score: 0.11,
    k_core: 2,
    routing_hints: { lane: 'dense' },
    acp: { trace_id: 'trace-1' },
    provenance: { source_revision: 'sha256:abc' },
  });
  const bundle = Buffer.from(pkt1.msgpackBytes);
  const manifest = [{
    packet_key: 'ace:packet:test-1',
    offset: 0,
    length: bundle.length,
    checksum_sha256: pkt1.checksum,
    planned: false,
  }];
  const verified = verifyHyperragMsgpackBundleV1(bundle, manifest);
  assert.equal(verified.verifiedCount, 1);
  assert.equal(verified.decodedPackets[0].packet_key, 'ace:packet:test-1');
  assert.equal(verified.decodedPackets[0].acp.trace_id, 'trace-1');

  assert.throws(
    () => verifyHyperragMsgpackBundleV1(bundle, [{ ...manifest[0], checksum_sha256: '0'.repeat(64) }]),
    /HYPERRAG_READBACK_CHECKSUM_MISMATCH/,
  );
  assert.throws(
    () => verifyHyperragMsgpackBundleV1(bundle, [{ ...manifest[0], planned: true }]),
    /HYPERRAG_READBACK_PLANNED_ONLY/,
  );
});
