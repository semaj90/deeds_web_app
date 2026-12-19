import test from 'node:test';
import assert from 'node:assert/strict';
import { crosswalkGraphCandidateSourcesV1 } from './graph-candidate-source-crosswalk-v1.mjs';

const manifest = { workspaceRevision: 'ws', graphRevision: 'graph' };
const candidateMap = { workspaceRevision: 'ws', ordinalMapChecksum: 'map',
  candidates: [{ candidateOrdinal: 0, packetKey: 'p', sourceRef: 'a.ts', sourceRevision: 'r', workspaceRevision: 'ws' }] };
const node = { gpu_node_id: 4, graph_node_key: 'occurrence:x', packet_key: 'p',
  workspace_revision: 'ws', source_ref: 'a.ts', source_revision: 'r' };

test('preserves distinct graph nodes sharing a candidate and rejects stale sources', () => {
  const rows = crosswalkGraphCandidateSourcesV1({ manifest, candidateMap, nodes: [
    node, { ...node, gpu_node_id: 5, graph_node_key: 'occurrence:y' },
    { ...node, gpu_node_id: 6, graph_node_key: 'occurrence:z', source_revision: 'old' },
  ] });
  assert.deepEqual(rows.map(r => r.candidateOrdinal), [0, 0, null]);
  assert.equal(rows[2].reason, 'SOURCE_REVISION_MISMATCH');
});
test('rejects ambiguous identities and mismatched workspace', () => {
  assert.throws(() => crosswalkGraphCandidateSourcesV1({ manifest, candidateMap, nodes: [node, node] }), /GRAPH_NODE_IDENTITY_AMBIGUOUS/);
  assert.throws(() => crosswalkGraphCandidateSourcesV1({ manifest, candidateMap: { ...candidateMap, workspaceRevision: 'old' }, nodes: [node] }), /GRAPH_CANDIDATE_SCOPE_MISMATCH/);
  assert.throws(() => crosswalkGraphCandidateSourcesV1({ manifest, candidateMap: { ...candidateMap, candidates: [...candidateMap.candidates, ...candidateMap.candidates] }, nodes: [node] }), /GRAPH_CANDIDATE_IDENTITY_AMBIGUOUS/);
});
