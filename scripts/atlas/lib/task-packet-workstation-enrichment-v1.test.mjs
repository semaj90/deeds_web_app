import assert from 'node:assert/strict';
import test from 'node:test';
import {
  candidateOwnerSourceRefsV1,
  enrichFileMetadataV1,
  enrichTaskPacketWithWorkstationMetadataV1,
  WORKSTATION_FIELD_ORDER_V1,
} from './task-packet-workstation-enrichment-v1.mjs';

const feature = { source_ref: 'src/a.ts', feature_id: 'feat-a', cluster_id: 'c1', som_cluster: null, packet_id: 'pk1' };
const topology = { packet_key: 'pk1', community_id: 7, kmeans_cluster_id: 3, pagerank: 0.01, authority_score: 0.4 };

test('missing values stay null and the presence mask records exactly what is present', () => {
  const e = enrichFileMetadataV1('src/a.ts', { featureRow: feature, topologyRow: topology, domainClass: null });
  assert.equal(e.fields.som_cluster, null);
  assert.equal(e.fields.domain_class, null);
  assert.equal(e.fields.feature_id, 'feat-a');
  const bit = (n) => (e.presenceMask >> WORKSTATION_FIELD_ORDER_V1.indexOf(n)) & 1;
  assert.equal(bit('feature_id'), 1);
  assert.equal(bit('som_cluster'), 0);
  assert.equal(bit('domain_class'), 0);
  assert.equal(bit('pagerank'), 1);
  assert.equal(e.topologyJoin, 'EXACT_PACKET_KEY');
});

test('a topology row whose packet_key does not exactly match is refused, never fabricated', () => {
  const e = enrichFileMetadataV1('src/a.ts', { featureRow: feature, topologyRow: { ...topology, packet_key: 'other' } });
  assert.equal(e.topologyJoin, 'KEY_MISMATCH_REFUSED');
  assert.equal(e.fields.pagerank, null);
  assert.equal(e.fields.community_id, null);
});

test('enrichment is additive: identity, checksum and recommend request are untouched; unknown files are all-null', () => {
  const packet = { taskId: 't', contextChecksum: 'sha256:x', recommendRequest: { a: 1 }, reads: ['src/a.ts'], writes: ['src/none.ts'] };
  const out = enrichTaskPacketWithWorkstationMetadataV1(packet, {
    featureBySourceRef: new Map([['src/a.ts', feature]]),
    topologyByPacketKey: new Map([['pk1', topology]]),
  });
  assert.equal(out.taskId, 't');
  assert.equal(out.contextChecksum, 'sha256:x');
  assert.deepEqual(out.recommendRequest, { a: 1 });
  assert.equal(out.workstationMetadata.fileCount, 2);
  assert.equal(out.workstationMetadata.withAnyMetadata, 1);
  const none = out.workstationMetadata.files.find((f) => f.sourceRef === 'src/none.ts');
  assert.equal(none.presenceMask, 0);
  assert.equal(none.topologyJoin, 'NOT_AVAILABLE');
  const again = enrichTaskPacketWithWorkstationMetadataV1(packet, {
    featureBySourceRef: new Map([['src/a.ts', feature]]),
    topologyByPacketKey: new Map([['pk1', topology]]),
  });
  assert.equal(again.workstationMetadata.checksum, out.workstationMetadata.checksum);
});

test('sveltekit-frontend/ repo paths resolve app-relative owners and atlas_packets bridges domain_class + topology', () => {
  const cands = candidateOwnerSourceRefsV1('sveltekit-frontend/src/lib/server/cache/redis-exact-match.ts');
  assert.deepEqual(cands, [
    { ownerRef: 'sveltekit-frontend/src/lib/server/cache/redis-exact-match.ts', resolution: 'EXACT_REPO_PATH' },
    { ownerRef: 'src/lib/server/cache/redis-exact-match.ts', resolution: 'SVELTEKIT_FRONTEND_APP_REL' },
  ]);

  const appRel = 'src/lib/server/cache/redis-exact-match.ts';
  const fmRow = { source_ref: appRel, feature_id: 'cache-exact', cluster_id: 'c9', som_cluster: '4_12', packet_id: 'nes:legacy:1' };
  const pktRow = { source_ref: appRel, packet_key: 'ace:packet:05b588cc2f74', domain_class: 'memory_and_cache' };
  const topoRow = { packet_key: 'ace:packet:05b588cc2f74', community_id: 11, kmeans_cluster_id: 5, pagerank: 0.0042, authority_score: 0.81 };

  const packet = {
    taskId: 't2',
    contextChecksum: 'sha256:y',
    recommendRequest: { b: 2 },
    reads: ['sveltekit-frontend/src/lib/server/cache/redis-exact-match.ts'],
    writes: [],
  };
  const out = enrichTaskPacketWithWorkstationMetadataV1(packet, {
    featureBySourceRef: new Map([[appRel, fmRow]]),
    packetBySourceRef: new Map([[appRel, pktRow]]),
    topologyByPacketKey: new Map([[topoRow.packet_key, topoRow]]),
  });
  const entry = out.workstationMetadata.files[0];
  assert.equal(entry.pathResolution, 'SVELTEKIT_FRONTEND_APP_REL');
  assert.equal(entry.fields.feature_id, 'cache-exact');
  assert.equal(entry.fields.domain_class, 'memory_and_cache');
  assert.equal(entry.fields.pagerank, 0.0042);
  assert.equal(entry.presenceMaskHex, '0xff');
  assert.equal(entry.topologyJoin, 'EXACT_PACKET_KEY');
  assert.equal(entry.topologyJoinOwner, 'atlas_packets.packet_key');
});
