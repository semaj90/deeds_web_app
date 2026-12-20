import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildOpenSpecGraphRecommendationsV1 } from './openspec-graph-recommendation-v1.mjs';

const ontologyBytes = Buffer.from('[Term]\nid: ATLASDOM:graph\nname: Graph\n\n[Term]\nid: ATLASDOM:old\nis_obsolete: true\n');
const ontologySha256 = createHash('sha256').update(ontologyBytes).digest('hex');
const binding = { taxonomyTaskId: 'a', stableKey: 's', taskRevision: 'r', sourceRef: 'p', sourceRevision: 'h',
  status: 'PROPOSAL_ONLY', cluster: 'em:07', proposedDomains: ['graph', 'old', 'unknown'] };
const graph = { stableKey: 's', taskRevision: 'r', sourceRevision: 'h', score: 0.5, graphRevision: 'g',
  authority: 'PROPOSAL_ONLY', witness: { target: 'task:a', hops: 1,
    steps: [{ from: 'concept:x', to: 'task:a', fromRole: 'ProposedDomain', toRole: 'Task', fact: 'fact:1' }] } };
const run = (g = graph, extra = {}) => buildOpenSpecGraphRecommendationsV1({ bindings: [binding],
  graphBindings: new Map([['a', g]]), ontologyBytes, ontologySha256, routing: { recommendedFsmAction: 'VERIFY_EXACT_SPAN_AND_HYDRATE' }, ...extra });

test('CPU graph evidence yields only exact active vocabulary proposals and advisory ranking', () => {
  const result = run();
  assert.equal(result.recommendations.length, 1);
  assert.equal(result.tuples.length, 1);
  assert.equal(result.tuples[0].object, 'ATLASDOM:graph');
  assert.equal(result.tuples[0].predicate, 'CLASSIFIED_AS');
  assert.equal(result.executionAuthorized, false);
  assert.equal(result.canonicalAuthority, false);
  assert.deepEqual(run(), result);
});
test('stale identity, missing witness and nonfinite scores cannot generate tuples', () => {
  for (const patch of [{ sourceRevision: 'stale' }, { taskRevision: 'stale' }, { stableKey: 'other' },
    { score: NaN }, { witness: null }, { authority: 'GRAPH_ADMITTED' }]) {
    assert.equal(run({ ...graph, ...patch }).tuples.length, 0);
  }
});
test('reject modified ontology bytes', () => {
  assert.throws(() => run(graph, { ontologyBytes: Buffer.from('tampered') }), /ONTOLOGY_CHECKSUM_INVALID/);
});

test('semantic clusters nominate review without inventing graph witnesses or duplicate tuples', () => {
  const semanticClusters = new Map([['a', { cluster: 2, cosine: 0.8,
    representation: 'TFIDF_SVD64', authority: 'PROPOSAL_ONLY' }]]);
  const result = run(graph, { graphBindings: new Map(), semanticClusters, clusterTaskIds: new Set(['a']) });
  assert.equal(result.recommendations.length, 0);
  assert.equal(result.clusterRecommendations.length, 1);
  assert.equal(result.clusterRecommendations[0].executionAuthorized, false);
  assert.equal(result.tuples.length, 1);
  const both = run(graph, { semanticClusters, clusterTaskIds: new Set(['a']) });
  assert.equal(both.tuples.length, 1);
  assert.deepEqual(both.recommendations[0].tupleIds, both.clusterRecommendations[0].tupleIds);
});

test('invalid cluster observations cannot nominate reviews', () => {
  for (const patch of [{ cosine: NaN }, { cosine: 2 }, { authority: 'ADMITTED' }, { representation: 'EG2' }]) {
    const semanticClusters = new Map([['a', { cluster: 2, cosine: 0.8,
      representation: 'TFIDF_SVD64', authority: 'PROPOSAL_ONLY', ...patch }]]);
    assert.equal(run(graph, { graphBindings: new Map(), semanticClusters, clusterTaskIds: new Set(['a']) }).clusterRecommendations.length, 0);
  }
});

test('cluster nominations are restricted to the selected query cohort', () => {
  const semanticClusters = new Map([['a', { cluster: 2, kmeansCluster: 3, cosine: 0.8,
    representation: 'TFIDF_SVD64', authority: 'PROPOSAL_ONLY' }]]);
  assert.equal(run(graph, { graphBindings: new Map(), semanticClusters }).clusterRecommendations.length, 0);
  const result = run(graph, { graphBindings: new Map(), semanticClusters, clusterTaskIds: new Set(['a']) });
  assert.equal(result.clusterRecommendations[0].semanticObservation.kmeansCluster, 3);
});
