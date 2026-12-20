import { createHash } from 'node:crypto';
import { normalizeTaskTitle } from './wfu-metadata.mjs';

// Diagnostic crosswalk only. The card's own revision and identity remain authoritative.
export function bindOpenSpecTaxonomyCardsV1({ bytes, expectedSha256, cards, taskFileHashes }) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(expectedSha256) || digest !== expectedSha256)
    throw new Error('TAXONOMY_EXPORT_CHECKSUM_MISMATCH');
  const rows = bytes.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
  const byLocation = new Map(), ids = new Set();
  for (const row of rows) {
    if (!row.taskId || ids.has(row.taskId) || !row.sourceRef || !Number.isSafeInteger(row.line)
      || !row.sourceSha256 || !/^em:0[0-9]$/.test(row.cluster_id)) throw new Error('TAXONOMY_EXPORT_IDENTITY_INVALID');
    ids.add(row.taskId);
    const key = JSON.stringify([row.sourceRef, row.line, row.sourceSha256]);
    if (byLocation.has(key)) throw new Error('TAXONOMY_LOCATION_AMBIGUOUS');
    byLocation.set(key, row);
  }
  return cards.map(card => {
    const found = byLocation.get(JSON.stringify([card.sourcePath, card.sourceLine, taskFileHashes[card.sourcePath]]));
    // The export's line revision and the card's block revision use different recipes.
    const row = found && normalizeTaskTitle(found.original_text ?? found.text ?? '') === normalizeTaskTitle(card.claim ?? '') ? found : null;
    const block = row?.source_block;
    const qualifiedBlock = block?.status === 'SOURCE_BYTES_VERIFIED' && block.sourceSha256 === row.sourceSha256;
    return { stableKey: card.stableKey, taskRevision: card.taskRevision,
      taxonomyTaskId: row?.taskId ?? null, cluster: row?.cluster_id ?? null,
      proposedDomains: row && Array.isArray(row.proposedDomains) ? [...row.proposedDomains] : [],
      sourceRef: row?.sourceRef ?? null, sourceRevision: row?.sourceSha256 ?? null,
      domainClustering: row ? { kmeansId: row.kmeans_cluster_id, emeansId: row.cluster_id,
        scores: row.domain_scores ?? null, recipe: row.taxonomy_alignment?.domain_recipe ?? null } : null,
      domainEvidence: row?.domain_scores ?? null,
      lexicalMentions: qualifiedBlock ? (block.text && row.nlp_mentions ? row.nlp_mentions.filter(m =>
        Number.isSafeInteger(m.startByte) && Number.isSafeInteger(m.endByte) && m.startByte >= 0 && m.endByte > m.startByte
        && Buffer.from(block.text).subarray(m.startByte, m.endByte).toString('utf8') === m.text) : []) : [],
      status: row ? 'PROPOSAL_ONLY' : 'UNBOUND', canonicalAuthority: false };
  });
}

// The existing TF-IDF/SVD clustering lane is independent of the domain basis.
export function bindOpenSpecSemanticClustersV1({ bytes, summary, taxonomyBytes, taxonomySha256, sourceBytes }) {
  const sha = b => createHash('sha256').update(b).digest('hex');
  if (summary.algorithm !== 'tfidf-svd64-existing-emeans-v1' || sha(bytes) !== summary.assignmentsSha256
    || sha(taxonomyBytes) !== taxonomySha256) throw new Error('SEMANTIC_CLUSTER_RECEIPT_INVALID');
  const parse = b => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
  const identity = r => JSON.stringify([r.taskId, r.taskRevision, r.sourceRef, r.sourceSha256]);
  if (sourceBytes && (sha(sourceBytes) !== summary.inputSha256 ||
      JSON.stringify(parse(sourceBytes).map(identity)) !== JSON.stringify(parse(taxonomyBytes).map(identity))))
    throw new Error('SEMANTIC_CLUSTER_SOURCE_EXPORT_MISMATCH');
  const domain = new Set(parse(taxonomyBytes).map(identity));
  const result = new Map();
  for (const row of parse(bytes)) {
    const key = identity(row);
    if (!domain.has(key) || result.has(row.taskId)) throw new Error('SEMANTIC_CLUSTER_IDENTITY_MISMATCH');
    result.set(row.taskId, { cluster: row.cluster, kmeansCluster: row.kmeansCluster ?? null, cosine: row.clusterCosine,
      representation: 'TFIDF_SVD64', authority: 'PROPOSAL_ONLY' });
  }
  if (result.size !== summary.rows || result.size !== domain.size) throw new Error('SEMANTIC_CLUSTER_POPULATION_MISMATCH');
  return result;
}

export function bindOpenSpecStructuralCanaryV1({ reportBytes, expectedSha256, taxonomyBytes, taxonomySha256 }) {
  const sha = b => createHash('sha256').update(b).digest('hex');
  if (sha(reportBytes) !== expectedSha256 || sha(taxonomyBytes) !== taxonomySha256)
    throw new Error('STRUCTURAL_CANARY_CHECKSUM_INVALID');
  const report = JSON.parse(reportBytes.toString('utf8'));
  if (report.schema !== 'atlas.openspec-task-ast-canary.v1' || report.canonicalAuthority !== false
    || report.writesPerformed !== false) throw new Error('STRUCTURAL_CANARY_SCOPE_INVALID');
  const rows = taxonomyBytes.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
  const byId = new Map(rows.map(row => [row.taskId, row]));
  const bindings = new Map();
  for (const result of report.results) for (const binding of result.bindings) {
    const row = byId.get(binding.taskId);
    if (!row || row.taskRevision !== binding.taskRevision || row.sourceRef !== result.ref
      || row.sourceSha256 !== result.sourceRevision || bindings.has(binding.taskId))
      throw new Error('STRUCTURAL_CANARY_IDENTITY_MISMATCH');
    bindings.set(binding.taskId, { status: binding.status, syntaxStatus: result.syntaxStatus,
      scanCompleteness: result.scanCompleteness, coveringSyntaxNodes: binding.coveringSyntaxNodes.length,
      markdownSections: binding.markdownSections.length, symbolAuthority: false });
  }
  return bindings;
}

export function bindOpenSpecHypergraphCanaryV1({ reportBytes, expectedSha256, taxonomyBytes, expectedTaxonomySha256,
  domainBytes, expectedDomainSha256, query }) {
  const sha = b => createHash('sha256').update(b).digest('hex');
  if (sha(reportBytes) !== expectedSha256 || sha(taxonomyBytes) !== expectedTaxonomySha256 || sha(domainBytes) !== expectedDomainSha256)
    throw new Error('HYPERGRAPH_CANARY_CHECKSUM_INVALID');
  const report = JSON.parse(reportBytes.toString('utf8'));
  if (report.schema !== 'atlas.openspec-task-hypergraph-canary.v1' || report.taxonomySha256 !== expectedTaxonomySha256
    || report.canonicalAuthority !== false || report.datastoreWrites !== false)
    throw new Error('HYPERGRAPH_CANARY_SCOPE_INVALID');
  const parse = b => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
  const domains = new Map(parse(domainBytes).map(row => [row.taskId, row]));
  const taxonomy = new Map();
  for (const row of parse(taxonomyBytes)) {
    const domain = domains.get(row.taskId);
    // Historical canary explicitly records stale rows; they cannot supply graph evidence.
    if (row.status === 'SOURCE_REVISION_STALE') continue;
    if (!domain || domain.taskRevision !== row.taskRevision || domain.sourceSha256 !== row.sourceSha256
      || domain.sourceRef !== row.sourceRef || row.status !== 'SOURCE_LINE_VERIFIED' || taxonomy.has(row.taskId))
      throw new Error('HYPERGRAPH_TAXONOMY_IDENTITY_MISMATCH');
    taxonomy.set(row.taskId, row);
  }
  const result = report.results.find(r => normalizeTaskTitle(r.query) === normalizeTaskTitle(query));
  if (!result || !result.converged) return new Map();
  const bindings = new Map();
  for (const hit of result.expandedTop5) {
    const id = hit.taskNode?.startsWith('task:') ? hit.taskNode.slice(5) : null;
    const row = taxonomy.get(id), witness = hit.witness;
    if (!row || !Number.isFinite(hit.score) || !witness || witness.target !== hit.taskNode
      || witness.hops !== witness.steps.length || witness.hops > 2 || witness.hops < 1
      || witness.steps.at(-1).to !== hit.taskNode || witness.steps.some((step, i) =>
        !step.fact?.startsWith('fact:') || !step.fromRole || !step.toRole || (i && witness.steps[i-1].to !== step.from)))
      throw new Error('HYPERGRAPH_WITNESS_INVALID');
    bindings.set(id, { score: hit.score, witness, graphRevision: report.graphRevision,
      sourceRevision: row.sourceSha256, authority: 'PROPOSAL_ONLY' });
  }
  return bindings;
}
