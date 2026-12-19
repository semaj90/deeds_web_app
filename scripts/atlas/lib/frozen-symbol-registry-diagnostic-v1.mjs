import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from '../sparse/lib/bm25-corpus-reference-v1.mjs';
import { computePageRankV1 } from './stage5-pagerank-core-v1.mjs';
import { buildResolver } from './domain-taxonomy-contract-v1.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');

// Fixture-only registry and fanout. Expected domains are labels for evaluation;
// they are never supplied to lexical scoring or graph construction.
export function evaluateFrozenSymbolRegistryV1({ candidates, relations, workspaceRevision, taxonomy, queries }) {
  const resolver = buildResolver(taxonomy);
  const symbols = new Map();
  const entityOwner = new Map();
  const docs = candidates.map((c, ordinal) => {
    const bytes = Buffer.from(c.contentUtf8, 'utf8');
    if (c.candidateOrdinal !== ordinal || c.workspaceRevision !== workspaceRevision
      || c.sourceRevision !== 'sha256:' + sha(bytes) || c.contentSha256 !== sha(bytes)
      || !c.fixtureOnly) throw new Error('SYMBOL_DIAGNOSTIC_SOURCE_INVALID');
    for (const symbol of c.symbols) {
      const start = Number(symbol.byteStart), end = Number(symbol.byteEnd);
      if (symbols.has(symbol.symbolVersionId) || symbol.sourceRevision !== c.sourceRevision
        || symbol.workspaceRevision !== workspaceRevision || symbol.sourceRef !== c.sourceRef
        || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start
        || end > bytes.length || bytes.subarray(start, end).toString('utf8') !== symbol.name)
        throw new Error('SYMBOL_DIAGNOSTIC_SPAN_INVALID');
      symbols.set(symbol.symbolVersionId, { ordinal, symbol });
    }
    for (const entity of c.entities) {
      const span = entity.evidenceSpan;
      if (entityOwner.has(entity.entityId) || entity.sourceRevision !== c.sourceRevision
        || entity.workspaceRevision !== workspaceRevision || entity.sourceRef !== c.sourceRef
        || !span || !Number.isSafeInteger(span.byteStart) || !Number.isSafeInteger(span.byteEnd)
        || span.byteStart < 0 || span.byteEnd <= span.byteStart || span.byteEnd > bytes.length
        || bytes.subarray(span.byteStart, span.byteEnd).toString('utf8') !== entity.needle)
        throw new Error('SYMBOL_DIAGNOSTIC_ENTITY_INVALID');
      entityOwner.set(entity.entityId, ordinal);
    }
    return { candidateId: c.candidateId, ordinal, sourceRef: c.sourceRef,
      sourceRevision: c.sourceRevision, workspaceRevision, byteStart: 0, byteEnd: bytes.length,
      contentSha256: sha(bytes), sourceBytes: bytes, text: c.contentUtf8 };
  });
  const bm25 = buildBm25CorpusReferenceV1(docs);
  const edges = [];
  const relationMembers = [];
  const graphNodes = candidates.map((c) => c.candidateId);
  const relationIds = new Set();
  for (const relation of relations) {
    if (!relation.fixtureOnly || relation.productionAdmission !== false || relationIds.has(relation.relationId))
      throw new Error('SYMBOL_DIAGNOSTIC_RELATION_AUTHORITY_INVALID');
    relationIds.add(relation.relationId);
    const relationNode = 'relation:' + relation.relationId;
    graphNodes.push(relationNode);
    const members = relation.participants.map((p) => {
      const ordinal = entityOwner.get(p.entityId);
      const c = candidates[ordinal];
      const entity = c?.entities.find((item) => item.entityId === p.entityId);
      if (!c || p.evidence.sourceRef !== c.sourceRef || p.evidence.sourceRevision !== c.sourceRevision
        || p.evidence.workspaceRevision !== workspaceRevision
        || p.evidence.evidenceSpan?.byteStart !== entity?.evidenceSpan.byteStart
        || p.evidence.evidenceSpan?.byteEnd !== entity?.evidenceSpan.byteEnd) throw new Error('SYMBOL_DIAGNOSTIC_RELATION_STALE');
      if (!p.role) throw new Error('SYMBOL_DIAGNOSTIC_RELATION_ROLE_MISSING');
      return { candidateId: c.candidateId, entityId: p.entityId, role: p.role };
    });
    relationMembers.push({ relationId: relation.relationId, predicate: relation.predicate, members });
    for (const member of new Set(members.map((m) => m.candidateId))) {
      edges.push({ source: member, target: relationNode }, { source: relationNode, target: member });
    }
  }
  const pageRank = computePageRankV1({ nodes: graphNodes, edges });
  // Diagnostic traversal keeps role-bearing witnesses and never admits a relation.
  const expand = (seeds) => {
    const visited = new Set(seeds);
    let frontier = new Set(seeds);
    const witnesses = [];
    for (let hop = 1; hop <= 2 && frontier.size; hop++) {
      const next = new Set();
      for (const relation of relationMembers) {
        const from = relation.members.filter((m) => frontier.has(m.candidateId));
        for (const origin of from) {
          for (const target of relation.members) {
            if (visited.has(target.candidateId) || next.has(target.candidateId)) continue;
            if (witnesses.length >= 32) return { witnesses, truncated: true };
            next.add(target.candidateId);
            witnesses.push({ hop, relationId: relation.relationId, predicate: relation.predicate,
              from: origin, to: target });
          }
        }
      }
      for (const id of next) visited.add(id);
      frontier = next;
    }
    return { witnesses, truncated: false };
  };
  const results = queries.map((q) => {
    const lexical = scoreBm25QueryV1(bm25, q.query).scores.filter((r) => r.score > 0).slice(0, 3);
    const exact = [...symbols.values()].filter(({ symbol }) =>
      q.query.split(/\s+/).includes(symbol.name) || q.query.trim() === symbol.qualifiedName);
    const seeds = new Set([...lexical.map((r) => r.candidateId),
      ...exact.map(({ ordinal }) => candidates[ordinal].candidateId)]);
    const graph = [...pageRank].filter(([id]) => seeds.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { caseId: q.caseId, lexical: lexical.map((r) => ({ candidateId: r.candidateId, score: r.score })),
      exactSymbolVersions: exact.map(({ symbol }) => symbol.symbolVersionId).sort(),
      graphSeedOrder: graph.map(([candidateId, score]) => ({ candidateId, score })),
      graphExpansion: expand(seeds),
      domainProposal: null, domainStatus: 'ABSTAIN_NO_REVIEWED_PREDICTOR' };
  });
  const domainCoverage = candidates.map((c) => ({ candidateId: c.candidateId,
    ...resolver.resolve(c.expectedDomain), labelUse: 'FIXTURE_EVALUATION_ONLY' }));
  return { schema: 'atlas.frozen-symbol-registry-diagnostic.v1', candidates: candidates.length,
    symbolVersions: symbols.size, relationCount: relations.length, ordinalChecksum: bm25.candidateOrdinalMapChecksum,
    bm25Receipt: bm25.receiptSha256, domainCoverage, results, canonicalAuthority: false,
    productionAdmission: false, trainingEligible: false };
}
