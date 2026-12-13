import type {
  SearchRuntimeAceResolverSourcesV1,
  SearchRuntimeAceResolverV1,
} from './search-runtime-ace-resolver-v1.js';
import { createSearchRuntimeAceResolverV1 } from './search-runtime-ace-resolver-v1.js';
import { buildRouterRowsForAcceptedV1, readOrfRowsForCandidateMapV1, validateOrfCandidateMapPinsV1,
  type OrfQueryTimeInputV1 } from './orf-feature-row-reader-v1.js';
import { buildObservationFeatureProjectionV1 } from '../contracts/observation-feature-projection-v1.js';
import { isDeepStrictEqual } from 'node:util';

export const SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1 =
  'parent-atlas.search-runtime.ace-production-source-owner.v1' as const;

export interface SearchRuntimeAceProductionSourceOwnerV1 {
  readonly implementationRef: typeof SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1;
  readonly resolveCanonicalSources: (
    input: { query: string; requestId: string; workspaceRevision: string },
  ) => Promise<SearchRuntimeAceResolverSourcesV1 | null>;
}

type ResolverRequest = Parameters<SearchRuntimeAceResolverV1['resolve']>[0];
type OrfRead = Parameters<typeof readOrfRowsForCandidateMapV1>[0];
type QueryEvidence = SearchRuntimeAceResolverSourcesV1['candidates'][number] & {
  candidateOrdinal: number;
  features: OrfQueryTimeInputV1;
};
export type AdmittedAceSourceReadbackV1 = OrfRead &
  Omit<SearchRuntimeAceResolverSourcesV1, 'rows' | 'ordinalMap' | 'candidates' | 'laneMaskByOrdinal'> & {
    query: string;
    expectedRegistryRevision: string;
    observations: readonly QueryEvidence[];
  };

/** Server-only join. The injected owner must independently verify admission, scope and query receipts.
 * Never accept a request body or an AST proposal as this readback. */
export function createOrfAceSourceOwnerV1(
  readAdmitted: (request: ResolverRequest) => Promise<AdmittedAceSourceReadbackV1 | null>,
): SearchRuntimeAceProductionSourceOwnerV1 {
  return {
    implementationRef: SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
    async resolveCanonicalSources(request) {
      const source = await readAdmitted(request);
      if (!source) return null;
      if (!request.query.trim() || source.query !== request.query || source.requestId !== request.requestId
        || source.expectedWorkspaceRevision !== request.workspaceRevision
        || !source.modelRevision?.trim() || !source.expectedRegistryRevision.trim()
        || source.representationRevision !== source.expectedRepresentationRevision) {
        throw new Error('ACE_ORF_REQUEST_PIN_MISMATCH');
      }
      const map = validateOrfCandidateMapPinsV1(source);
      const byOrdinal = new Map(source.observations.map(o => [o.candidateOrdinal, o]));
      if (!map.rowCount || map.rowCount !== source.rows.length || map.rowCount !== byOrdinal.size
        || source.observations.length !== map.rowCount) throw new Error('ACE_ORF_COHORT_MISMATCH');
      const read = readOrfRowsForCandidateMapV1(source);
      if (read.rejected.length) throw new Error(`ACE_ORF_REJECTED:${read.rejected[0].reason}`);
      const laneMaskByOrdinal: Record<string, ('semantic' | 'lexical' | 'graph')[]> = {};
      const candidates = read.accepted.map(({ candidateOrdinal, candidate, projection }) => {
        const entry = map.candidates[candidateOrdinal];
        const hit = byOrdinal.get(candidateOrdinal);
        if (!hit || entry.degradedIdentity || hit.canonicalId !== entry.canonicalId
          || hit.sourceRevision !== entry.sourceRevision || hit.sourceRef !== entry.sourceRef
          || hit.packetKey !== entry.packetKey || hit.workspaceRevision !== entry.workspaceRevision
          || entry.treeNodeId !== projection.treeNodeId || entry.graphRevision !== source.graphRevision
          || (hit.features.graphRevision ?? null) !== entry.graphRevision) throw new Error('ACE_ORF_IDENTITY_MISMATCH');
        const semantic = hit.features.semantic;
        if (entry.semanticRevision !== source.representationRevision
          || !entry.representationBindings.some(b => b.available && b.representationId === 'semantic_768_eg2_trt_rtx_v1'
            && b.modelRevision === source.modelRevision)
          || projection.representationId !== 'semantic_768_eg2_trt_rtx_v1'
          || semantic?.representationRevision !== source.representationRevision
          || !Number.isFinite(semantic.cosine)) throw new Error('ACE_ORF_EG2_UNQUALIFIED');
        if (projection.registryRevision !== source.expectedRegistryRevision || !projection.evidenceRefs.length
          || !isDeepStrictEqual(projection, buildObservationFeatureProjectionV1(projection))) {
          throw new Error('ACE_ORF_PROJECTION_MISMATCH');
        }
        const lanes = laneMaskByOrdinal[String(candidateOrdinal)] = ['semantic'] as ('semantic' | 'lexical' | 'graph')[];
        if (hit.features.lexical?.bm25Score != null) lanes.push('lexical');
        if (hit.features.graph?.pageRank != null || hit.features.graph?.personalizedPageRank != null) {
          if (!entry.graphRevision) throw new Error('ACE_ORF_GRAPH_REVISION_REQUIRED');
          lanes.push('graph');
        }
        return { canonicalId: hit.canonicalId, packetKey: hit.packetKey, sourceRef: hit.sourceRef,
          sourceRevision: hit.sourceRevision, workspaceRevision: candidate.workspaceRevision };
      });
      const { rows } = buildRouterRowsForAcceptedV1({ accepted: read.accepted,
        queryTime: ordinal => byOrdinal.get(ordinal)?.features ?? null });
      return { candidates, rows, ordinalMap: map, laneMaskByOrdinal, requestId: request.requestId,
        producerRevision: source.producerRevision, tokenBudget: source.tokenBudget,
        retrievalPolicyRevision: source.retrievalPolicyRevision, acePlaybookRevision: source.acePlaybookRevision,
        representationRevision: source.representationRevision, graphRevision: source.graphRevision,
        ontologyRevision: source.ontologyRevision, modelRevision: source.modelRevision,
        promptTemplateRevision: source.promptTemplateRevision };
    },
  };
}

/**
 * Production binding boundary for ACE. The caller must inject the existing
 * canonical SearchRuntime/ordinal/feature owners; this adapter does not query
 * stores, allocate ordinals, infer revisions, or write cache state.
 */
export function createSearchRuntimeAceProductionSourceAdapterV1(
  owner: SearchRuntimeAceProductionSourceOwnerV1,
): SearchRuntimeAceResolverV1 {
  if (owner.implementationRef !== SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1) {
    throw new Error('ACE_PRODUCTION_SOURCE_OWNER_IMPLEMENTATION_REF_MISMATCH');
  }

  return createSearchRuntimeAceResolverV1(async (input) => {
    const sources = await owner.resolveCanonicalSources(input);
    if (sources === null) throw new Error('ACE_PRODUCTION_SOURCE_OWNER_UNAVAILABLE');
    return sources;
  });
}
