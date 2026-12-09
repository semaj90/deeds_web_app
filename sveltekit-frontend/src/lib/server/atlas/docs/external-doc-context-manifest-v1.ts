import {
  buildContextManifestV2,
  computeOrderedSelectionChecksumV1,
  computeSelectedOrdinalSetChecksumV1,
} from '../graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../graph/graph-runtime-contracts.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import type { ContextManifestTaskBindingV1Schema } from '../graph/context-manifest-v2.js';
import type { ExternalDocCitationReadbackV1 } from './external-doc-citation-readback-v1.js';
import type { VerifiedExternalDocCitationV1 } from './external-doc-citation-readback-v1.js';
import type { z } from 'zod';

type DocumentationTaskBindingV1 = z.infer<typeof ContextManifestTaskBindingV1Schema>;

export interface ExternalDocCandidateOrdinalMapV1 {
  schema: 'atlas.external-doc-candidate-ordinal-map.v1';
  universeKind: 'EXTERNAL_DOC_CHUNK';
  candidateSnapshotRevision: string;
  queryVectorChecksum: string;
  queryRecipeRevision: string | null;
  representationAdmission: 'PARITY_UNPROVEN';
  rankingOwner: 'POSTGRES_DENSE_ORDER_ONLY';
  candidates: Array<Omit<VerifiedExternalDocCitationV1, 'verifiedText'> & {
    candidateOrdinal: number;
    retrievalRank: number;
  }>;
  rowCount: number;
  ordinalMapChecksum: string;
  identityAuthority: false;
  canonicalAuthority: false;
}

/**
 * Bind verified document citations to their request-local retrieval order.
 * This is deliberately document-specific: code CandidateOrdinalMapV1 requires
 * workspace/packet identity and must not be populated with fabricated values.
 */
export function buildExternalDocCandidateOrdinalMapV1(input: {
  readback: ExternalDocCitationReadbackV1;
  queryVectorChecksum: string;
  queryRecipeRevision: string | null;
}): ExternalDocCandidateOrdinalMapV1 | null {
  if (input.readback.status !== 'VERIFIED' || input.readback.blockers.length || !input.readback.citations.length) return null;
  if (!/^sha256:[a-f0-9]{64}$/.test(input.queryVectorChecksum)) return null;
  const seenChunks = new Set<string>();
  const candidates = input.readback.citations.map(({ verifiedText: _text, ...citation }, candidateOrdinal) => {
    if (seenChunks.has(citation.chunkId)) throw new Error('EXTERNAL_DOC_ORDINAL_DUPLICATE_CHUNK');
    seenChunks.add(citation.chunkId);
    if (citation.sourceAuthority !== 'OFFICIAL' || citation.canonicalAuthority !== false
      || !/^sha256:[a-f0-9]{64}$/.test(citation.sourceRevision)
      || !/^sha256:[a-f0-9]{64}$/.test(citation.chunkEvidenceRevision)
      || !/^[a-f0-9]{64}$/.test(citation.chunkChecksum)) {
      throw new Error(`EXTERNAL_DOC_ORDINAL_IDENTITY_INVALID:${citation.chunkId}`);
    }
    return { ...citation, candidateOrdinal, retrievalRank: candidateOrdinal + 1 };
  });
  const identityRows = candidates.map(({ candidateOrdinal: _ordinal, retrievalRank: _rank, ...identity }) => identity);
  const ordinalMapChecksum = canonicalSha256V1(identityRows);
  const candidateSnapshotRevision = `sha256:${canonicalSha256V1({
    schema: 'atlas.external-doc-candidate-snapshot.v1',
    queryVectorChecksum: input.queryVectorChecksum,
    queryRecipeRevision: input.queryRecipeRevision,
    ordinalMapChecksum,
  })}`;
  return {
    schema: 'atlas.external-doc-candidate-ordinal-map.v1',
    universeKind: 'EXTERNAL_DOC_CHUNK',
    candidateSnapshotRevision,
    queryVectorChecksum: input.queryVectorChecksum,
    queryRecipeRevision: input.queryRecipeRevision,
    representationAdmission: 'PARITY_UNPROVEN',
    rankingOwner: 'POSTGRES_DENSE_ORDER_ONLY',
    candidates,
    rowCount: candidates.length,
    ordinalMapChecksum,
    identityAuthority: false,
    canonicalAuthority: false,
  };
}

/** Bind the evidence verified within this authenticated request to the existing ACE manifest. */
export function buildExternalDocContextManifestV1(input: {
  requestId: string;
  query: string;
  tokenBudget: number;
  readback: ExternalDocCitationReadbackV1;
  candidateOrdinalMap?: ExternalDocCandidateOrdinalMapV1;
  taskBinding?: DocumentationTaskBindingV1;
}) {
  if (input.readback.status !== 'VERIFIED' || input.readback.blockers.length) return null;
  const citations = input.readback.citations;
  if (!citations.length) return null;
  const selectedNodeKeys = citations.map(({ chunkId }) => chunkId);
  if (new Set(selectedNodeKeys).size !== selectedNodeKeys.length) return null;

  const evidenceRefs = citations.map(({ chunkEvidenceRevision }) => chunkEvidenceRevision);
  if (new Set(evidenceRefs).size !== evidenceRefs.length) return null;
  const ordinals = citations.map((_, index) => index);
  const ordinalMapChecksum = canonicalSha256V1(citations.map(({ verifiedText: _text, ...identity }) => identity));
  if (input.candidateOrdinalMap && input.candidateOrdinalMap.ordinalMapChecksum !== ordinalMapChecksum) return null;
  const snapshotId = canonicalSha256V1({
    query: input.query,
    tokenBudget: input.tokenBudget,
    ordinalMapChecksum,
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
  });
  return buildContextManifestV2({
    schema: 'atlas.context-manifest.v1',
    requestId: input.requestId,
    snapshotId,
    graphRevision: null,
    query: input.query,
    candidateBucket: chooseCandidateBucket(citations.length),
    candidateCount: citations.length,
    tokenBudget: input.tokenBudget,
    selectedNodeKeys,
    evidenceRefs,
    producerRevision: 'atlas.external-doc-citation-readback.v1',
  }, {
    ordinalMapChecksum,
    selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({
      snapshotId, ordinalMapChecksum, selectedOrdinals: ordinals,
    }),
    orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals, selectedNodeKeys, evidenceRefs }),
    evidenceRevisions: {
      sourceRevision: canonicalSha256V1({
        schema: 'atlas.ace-context-source-revision-set.v1',
        revisions: [...new Set(citations.map(({ sourceRevision }) => sourceRevision))].sort(),
      }),
      representationRevision: null,
      featureRevision: null,
      ontologyRevision: null,
      modelRevision: null,
      promptTemplateRevision: null,
    },
    retrievalPolicyRevision: 'atlas.external-doc-citation-readback.v1',
    acePlaybookRevision: 'atlas.external-doc-context-manifest.v1',
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
  });
}
