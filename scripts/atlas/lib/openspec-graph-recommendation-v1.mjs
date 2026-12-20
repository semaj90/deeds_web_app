import { createHash } from 'node:crypto';
import { checksum, validateDomainOntologyTaxonomy } from './domain-ontology-taxonomy-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Snapshot vocabulary only. A matching term permits a proposal, never graph admission.
export function buildOpenSpecGraphRecommendationsV1({ bindings, graphBindings, ontologyBytes, ontologySha256, routing, semanticClusters, clusterTaskIds = new Set() }) {
  if (sha(ontologyBytes) !== ontologySha256 || !/^[a-f0-9]{64}$/.test(ontologySha256))
    throw new Error('RECOMMENDATION_ONTOLOGY_CHECKSUM_INVALID');
  const terms = new Set();
  for (const stanza of ontologyBytes.toString('utf8').split(/^\[Term\]\r?$/m).slice(1)) {
    const body = stanza.split(/^\[/m)[0];
    const id = /^id: (ATLASDOM:[a-z0-9][a-z0-9._-]*)\r?$/m.exec(body)?.[1];
    if (id && !/^is_obsolete: true\r?$/m.test(body)) terms.add(id);
  }
  const byId = new Map();
  for (const b of bindings) {
    if (!b.taxonomyTaskId || b.status !== 'PROPOSAL_ONLY' || !b.sourceRef || !b.sourceRevision) continue;
    if (byId.has(b.taxonomyTaskId)) throw new Error('RECOMMENDATION_DUPLICATE_TASK');
    byId.set(b.taxonomyTaskId, b);
  }
  const tuples = [], domains = new Map(), recommendations = [];
  const proposeDomains = (taskId, b) => {
    const tupleIds = [];
    for (const domain of [...new Set(b.proposedDomains ?? [])].sort()) {
      const object = 'ATLASDOM:' + domain;
      if (!terms.has(object)) continue;
      domains.set(object, { domainId: object, parentDomainId: null });
      const body = { subject: taskId, predicate: 'CLASSIFIED_AS', object,
        evidenceRefs: [b.sourceRef + '@' + b.sourceRevision], sourceRevision: b.sourceRevision,
        taskRevision: b.taskRevision, ontologyRevision: 'sha256:' + ontologySha256 };
      const tupleId = 'tuple:' + checksum(body);
      tuples.push({ tupleId, ...body, status: 'PROPOSAL_ONLY', canonicalAuthority: false });
      tupleIds.push(tupleId);
    }
    return tupleIds;
  };
  const semanticFor = taskId => {
    const s = semanticClusters?.get(taskId);
    return s && s.authority === 'PROPOSAL_ONLY' && s.representation === 'TFIDF_SVD64'
      && Number.isSafeInteger(s.cluster) && s.cluster >= 0 && Number.isFinite(s.cosine) && Math.abs(s.cosine) <= 1 + 1e-6
      ? { cluster: s.cluster, kmeansCluster: Number.isSafeInteger(s.kmeansCluster) && s.kmeansCluster >= 0 ? s.kmeansCluster : null,
        cosine: s.cosine, representation: s.representation, authority: 'PROPOSAL_ONLY' } : null;
  };
  for (const [taskId, graph] of graphBindings) {
    const b = byId.get(taskId);
    if (!b || graph.stableKey !== b.stableKey || graph.taskRevision !== b.taskRevision
      || graph.sourceRevision !== b.sourceRevision || !Number.isFinite(graph.score) || graph.score <= 0
      || typeof graph.graphRevision !== 'string' || !graph.graphRevision
      || graph.authority !== 'PROPOSAL_ONLY' || graph.witness?.target !== 'task:' + taskId
      || !Array.isArray(graph.witness.steps) || !graph.witness.steps.length || graph.witness.steps.length > 2
      || graph.witness.hops !== graph.witness.steps.length || graph.witness.steps.at(-1)?.to !== 'task:' + taskId
      || graph.witness.steps.some((step, i) => !step.fromRole || !step.toRole || !step.fact?.startsWith('fact:')
        || (i > 0 && graph.witness.steps[i - 1].to !== step.from)))
      continue;
    const tupleIds = proposeDomains(taskId, b);
    const semanticObservation = semanticFor(taskId);
    recommendations.push({ taskId, stableKey: b.stableKey, sourceRef: b.sourceRef, sourceRevision: b.sourceRevision,
      taskRevision: b.taskRevision, cluster: b.cluster, domainClustering: b.domainClustering ?? null,
      semanticObservation,
      pagerank: graph.score, graphRevision: graph.graphRevision, witness: graph.witness, tupleIds,
      suggestedAction: routing?.recommendedFsmAction ?? null, status: 'PROPOSAL_ONLY', executionAuthorized: false });
  }
  // Cluster similarity can nominate a review without a graph witness. It cannot supply one.
  const clusterRecommendations = [];
  for (const [taskId, b] of byId) {
    if (!clusterTaskIds.has(taskId)) continue;
    const semanticObservation = semanticFor(taskId);
    if (!semanticObservation) continue;
    const tupleIds = proposeDomains(taskId, b);
    clusterRecommendations.push({ taskId, stableKey: b.stableKey, taskRevision: b.taskRevision,
      sourceRef: b.sourceRef, sourceRevision: b.sourceRevision, domainCluster: b.cluster, domainClustering: b.domainClustering ?? null,
      semanticObservation, tupleIds, suggestedAction: routing?.recommendedFsmAction ?? null,
      status: 'PROPOSAL_ONLY', executionAuthorized: false });
  }
  const uniqueTuples = [...new Map(tuples.map(t => [t.tupleId, t])).values()];
  validateDomainOntologyTaxonomy({ domains: [...domains.values()], concepts: [], tuples: uniqueTuples });
  recommendations.sort((a, b) => b.pagerank - a.pagerank || a.taskId.localeCompare(b.taskId));
  clusterRecommendations.sort((a, b) => b.semanticObservation.cosine - a.semanticObservation.cosine || a.taskId.localeCompare(b.taskId));
  return { status: 'ADVISORY_ONLY', ontologyRevision: 'sha256:' + ontologySha256, recommendations, clusterRecommendations, tuples: uniqueTuples,
    hmmAction: routing?.recommendedFsmAction ?? null, executionAuthorized: false, canonicalAuthority: false };
}
