import type { SearchResult } from './search-runtime.js';
import type { HyperRagHit, HyperRagResult } from './hyperrag-compat-types.js';
import { resolvePageRankAuthority } from '$lib/server/topology/pagerank-authority.js';

export function toCanonicalHyperRagHit(packet: SearchResult['packets'][number]): HyperRagHit | null {
  const enriched = packet as any;
  const pageRank = resolvePageRankAuthority(enriched);
  const packetKey = String(enriched.packetKey ?? enriched.packet_key ?? enriched.symbolVersionId ?? enriched.symbol_version_id ?? '').trim();
  const sourceRef = String(enriched.sourceRef ?? enriched.source_ref ?? '').trim();

  if (!packetKey || !sourceRef) {
    return null;
  }

  return {
    id: packetKey,
    packetKey,
    sourceRef,
    contentHash: enriched.contentHash ?? enriched.content_hash ?? null,
    sourceRevision: enriched.sourceRevision ?? enriched.source_revision ?? null,
    workspaceRevision: enriched.workspaceRevision ?? enriched.workspace_revision ?? null,
    identityStatus: enriched.identityStatus ?? null,
    representationId: enriched.representationId ?? enriched.representation_id ?? null,
    representationRevision: enriched.representationRevision ?? enriched.representation_revision ?? null,
    treeNodeId: enriched.treeNodeId ?? enriched.tree_node_id ?? null,
    featureId: enriched.featureId ?? enriched.feature_id ?? null,
    featureLabel: enriched.featureLabel ?? enriched.feature_label ?? null,
    sourcePath: sourceRef,
    title: enriched.semanticTitle ?? enriched.semantic?.title ?? enriched.title ?? enriched.symbol ?? sourceRef ?? packetKey,
    text: enriched.summary ?? enriched.content ?? '',
    score: Number(enriched.retrieval?.crossEncoderScore ?? enriched.retrieval?.xgboostScore ?? enriched.retrieval?.rrfScore ?? enriched.cross_encoder_score ?? enriched.blended_score ?? enriched.retrieval_score ?? 0),
    scoreWeightedSum: Number(enriched.retrieval?.xgboostScore ?? enriched.blended_score ?? enriched.retrieval_score ?? 0),
    signals: {
      dense: enriched.dense?.score ?? enriched.retrieval?.denseScore ?? undefined,
      graphAuthority: enriched.authority?.score ?? pageRank.l1 ?? pageRank.raw ?? pageRank.legacy ?? enriched.topology?.pageRank ?? undefined,
      clusterMatch: enriched.som_cluster ?? enriched.topology?.somCell ?? undefined,
      pagerank: pageRank.raw ?? pageRank.l1 ?? pageRank.legacy ?? enriched.topology?.pageRank ?? undefined,
      aceBoost: enriched.ace_boost ?? undefined,
      turbovec: enriched.turbovec_score ?? undefined,
      topoClass: enriched.domain ?? enriched.classification?.domainClass ?? undefined,
      lexicalBoost: enriched.lexical?.score ?? undefined,
      taskBoost: enriched.task_boost ?? undefined,
      activity_w: enriched.activity_w ?? undefined,
      cluster_alias: enriched.cluster_alias ?? undefined,
      recencyOrHitRate: enriched.recency?.score ?? undefined,
      engramBoost: enriched.engram_boost ?? undefined,
    },
    reasons: [
      enriched.retrieval_source ? `retrieval:${enriched.retrieval_source}` : 'retrieval:canonical',
      enriched.domain ? `domain:${enriched.domain}` : enriched.classification?.domainClass ? `domain:${enriched.classification.domainClass}` : 'domain:unknown',
    ],
    payload: enriched as Record<string, unknown>,
    vector: undefined,
  };
}

export function searchResultToHyperRagResult(
  result: SearchResult,
  options: {
    query?: string;
    synthesis?: string | null;
  } = {}
): HyperRagResult {
  const retrievalSources = result.provenance.retrievalSources;
  const hasQdrant =
    retrievalSources.includes('qdrant') ||
    retrievalSources.includes('qdrant_768');

  return {
    query: options.query ?? result.metadata.query,
    variants: options.query ? [options.query] : [result.metadata.query],
    hits: result.packets.map(toCanonicalHyperRagHit).filter((hit): hit is HyperRagHit => hit !== null),
    graphPaths: [],
    contextPack: null,
    summaryLenses: [],
    taskDistillate: null,
    synthesis: options.synthesis ?? null,
    provenance: {
      qdrant: hasQdrant,
      turbovec: false,
      redis: retrievalSources.includes('postgres_fts') || retrievalSources.includes('postgres_trigram'),
      neo4j: retrievalSources.includes('ast_tree'),
      ace: false,
      taskDistillates: false,
    },
  };
}
