import {
  buildContextManifestV2,
  computeOrderedSelectionChecksumV1,
  computeSelectedOrdinalSetChecksumV1,
} from '../graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../graph/graph-runtime-contracts.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import {
  externalDocCandidateOrdinalMapV1Schema,
  type ExternalDocCandidateOrdinalMapV1,
  type ExternalDocLexicalOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';
import {
  candidateFeatureSnapshotChecksum,
  candidateFeatureSnapshotEnvelopeV1Schema,
  type ExternalDocCandidateFeatureSnapshotV1,
} from '../features/candidate-feature-snapshot-v1.js';
import type { ContextManifestTaskBindingV1Schema } from '../graph/context-manifest-v2.js';
import type { ExternalDocCitationReadbackV1 } from './external-doc-citation-readback-v1.js';
import type { VerifiedExternalDocCitationV1 } from './external-doc-citation-readback-v1.js';
import type { z } from 'zod';

type DocumentationTaskBindingV1 = z.infer<typeof ContextManifestTaskBindingV1Schema>;
export type { ExternalDocCandidateOrdinalMapV1, ExternalDocLexicalOrdinalMapV1 } from '../features/canonical-candidate-v1.js';

/** Bind FTS ordering to verified citations without assigning an embedding representation. */
export function buildExternalDocLexicalOrdinalMapV1(input: {
  readback: ExternalDocCitationReadbackV1;
  query: string;
}): ExternalDocLexicalOrdinalMapV1 | null {
  const query = input.query.trim().slice(0, 300);
  if (query.length < 2) return null;
  const queryChecksum = `sha256:${canonicalSha256V1({ schema: 'atlas.external-doc-fts-query.v1', query })}`;
  const validated = buildVerifiedCitationOrdinals(input.readback);
  if (!validated) return null;
  const { candidates, ordinalMapChecksum } = validated;
  const parsed = externalDocCandidateOrdinalMapV1Schema.safeParse({
    schema: 'atlas.external-doc-lexical-ordinal-map.v1', universeKind: 'EXTERNAL_DOC_CHUNK',
    candidateSnapshotRevision: `sha256:${canonicalSha256V1({
      schema: 'atlas.external-doc-lexical-snapshot.v1', queryChecksum, ordinalMapChecksum,
    })}`,
    queryChecksum, rankingOwner: 'POSTGRES_FTS_ORDER_ONLY', candidates, rowCount: candidates.length, ordinalMapChecksum,
    identityAuthority: false, canonicalAuthority: false,
  });
  return parsed.success && parsed.data.schema === 'atlas.external-doc-lexical-ordinal-map.v1' ? parsed.data : null;
}

/**
 * Bind verified document citations to their request-local retrieval order.
 * This is deliberately document-specific: code CandidateOrdinalMapV1 requires
 * workspace/packet identity and must not be populated with fabricated values.
 */
function buildVerifiedCitationOrdinals(readback: ExternalDocCitationReadbackV1) {
  if (readback.status !== 'VERIFIED' || readback.blockers.length || !readback.citations.length) return null;
  const seenChunks = new Set<string>();
  const candidates = readback.citations.map(({ verifiedText: _text, ...citation }, candidateOrdinal) => {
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
  return { candidates, ordinalMapChecksum };
}

export function buildExternalDocCandidateOrdinalMapV1(input: {
  readback: ExternalDocCitationReadbackV1;
  queryVectorChecksum: string;
  queryRecipeRevision: string | null;
}): ExternalDocCandidateOrdinalMapV1 | null {
  if (!/^sha256:[a-f0-9]{64}$/.test(input.queryVectorChecksum)) return null;
  const verified = buildVerifiedCitationOrdinals(input.readback);
  if (!verified) return null;
  const { candidates, ordinalMapChecksum } = verified;
  const candidateSnapshotRevision = `sha256:${canonicalSha256V1({
    schema: 'atlas.external-doc-candidate-snapshot.v1',
    queryVectorChecksum: input.queryVectorChecksum,
    queryRecipeRevision: input.queryRecipeRevision,
    ordinalMapChecksum,
  })}`;
  const parsed = externalDocCandidateOrdinalMapV1Schema.safeParse({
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
  });
  return parsed.success && parsed.data.schema === 'atlas.external-doc-candidate-ordinal-map.v1' ? parsed.data : null;
}

/** Bind the evidence verified within this authenticated request to the existing ACE manifest. */
export function buildExternalDocContextManifestV1(input: {
  requestId: string;
  query: string;
  tokenBudget: number;
  readback: ExternalDocCitationReadbackV1;
  candidateOrdinalMap?: ExternalDocCandidateOrdinalMapV1 | ExternalDocLexicalOrdinalMapV1;
  featureRevision?: string | null;
  taskBinding?: DocumentationTaskBindingV1;
  workspaceRevision?: string;
}) {
  if (input.workspaceRevision !== undefined && (!input.taskBinding || !/^sha256:[a-f0-9]{64}$/.test(input.workspaceRevision))) return null;
  if (input.readback.status !== 'VERIFIED' || input.readback.blockers.length) return null;
  const citations = input.readback.citations;
  if (!citations.length) return null;
  const selectedNodeKeys = citations.map(({ chunkId }) => chunkId);
  if (new Set(selectedNodeKeys).size !== selectedNodeKeys.length) return null;

  const evidenceRefs = citations.map(({ chunkEvidenceRevision }) => chunkEvidenceRevision);
  if (new Set(evidenceRefs).size !== evidenceRefs.length) return null;
  const ordinals = citations.map((_, index) => index);
  const ordinalMapChecksum = canonicalSha256V1(citations.map(({ verifiedText: _text, ...identity }) => identity));
  if (input.candidateOrdinalMap) {
    // Rebuild from the independently read citations, rather than trusting a caller's checksum.
    // This also binds ordering, query identity, snapshot revision and admission flags.
    let expected: ExternalDocCandidateOrdinalMapV1 | ExternalDocLexicalOrdinalMapV1 | null;
    try {
      expected = input.candidateOrdinalMap.schema === 'atlas.external-doc-lexical-ordinal-map.v1'
        ? buildExternalDocLexicalOrdinalMapV1({ readback: input.readback, query: input.query })
        : buildExternalDocCandidateOrdinalMapV1({
            readback: input.readback,
            queryVectorChecksum: input.candidateOrdinalMap.queryVectorChecksum,
            queryRecipeRevision: input.candidateOrdinalMap.queryRecipeRevision,
          });
    } catch {
      return null;
    }
    if (!expected || canonicalSha256V1(expected) !== canonicalSha256V1(input.candidateOrdinalMap)) return null;
  }
  const snapshotId = canonicalSha256V1({
    query: input.query,
    tokenBudget: input.tokenBudget,
    ordinalMapChecksum,
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
    ...(input.workspaceRevision ? { workspaceRevision: input.workspaceRevision } : {}),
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
    queryChecksum: canonicalSha256V1({ schema: 'atlas.context-manifest-query.v1', query: input.query }),
    evidenceRevisions: {
      sourceRevision: canonicalSha256V1({
        schema: 'atlas.ace-context-source-revision-set.v1',
        revisions: [...new Set(citations.map(({ sourceRevision }) => sourceRevision))].sort(),
      }),
      representationRevision: null,
      featureRevision: input.featureRevision ?? null,
      ontologyRevision: null,
      modelRevision: null,
      promptTemplateRevision: null,
    },
    retrievalPolicyRevision: 'atlas.external-doc-citation-readback.v1',
    acePlaybookRevision: 'atlas.external-doc-context-manifest.v1',
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
    ...(input.workspaceRevision ? { workspaceRevision: input.workspaceRevision } : {}),
  });
}

/**
 * Join the external-document feature snapshot to the existing ContextManifest
 * only after rebuilding its lexical ordinal map from the verified PG readback.
 * This keeps document chunk identity in its own universe and never aliases it
 * to a code packet key.
 */
export function buildExternalDocContextManifestFromFeatureSnapshotV1(input: {
  requestId: string;
  query: string;
  tokenBudget: number;
  readback: ExternalDocCitationReadbackV1;
  featureSnapshot: unknown;
  taskBinding?: DocumentationTaskBindingV1;
  workspaceRevision?: string;
}) {
  const parsed = candidateFeatureSnapshotEnvelopeV1Schema.safeParse(input.featureSnapshot);
  if (!parsed.success || parsed.data.universeKind !== 'EXTERNAL_DOC_CHUNK'
    || parsed.data.snapshot.schema !== 'atlas.external-doc-candidate-feature-snapshot.v1') return null;
  const snapshot = parsed.data.snapshot as ExternalDocCandidateFeatureSnapshotV1;
  const ordinalMap = buildExternalDocLexicalOrdinalMapV1({ readback: input.readback, query: input.query });
  if (!ordinalMap || snapshot.universeKind !== 'EXTERNAL_DOC_CHUNK'
    || snapshot.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision
    || snapshot.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum
    || snapshot.queryChecksum !== ordinalMap.queryChecksum
    || snapshot.rowCount !== ordinalMap.rowCount
    || snapshot.featureRevision !== 'external-doc-fts-rank-only-v1'
    || snapshot.identityAuthority !== false || snapshot.writesPerformed !== false
    || snapshot.rows.length !== ordinalMap.candidates.length) return null;

  const expectedSourceRevisionSetChecksum = canonicalSha256V1(
    [...new Set(ordinalMap.candidates.map((candidate) => candidate.sourceRevision))].sort(),
  );
  if (snapshot.sourceRevisionSetChecksum !== expectedSourceRevisionSetChecksum) return null;

  for (let ordinal = 0; ordinal < ordinalMap.candidates.length; ordinal += 1) {
    const candidate = ordinalMap.candidates[ordinal]!;
    const row = snapshot.rows[ordinal]!;
    if (row.candidateOrdinal !== ordinal || row.retrievalRank !== candidate.retrievalRank
      || row.identity.universeKind !== 'EXTERNAL_DOC_CHUNK'
      || row.identity.corpusId !== 'atlas_external_doc_chunks'
      || row.identity.chunkId !== candidate.chunkId || row.identity.pageId !== candidate.pageId
      || row.identity.url !== candidate.url || row.identity.sourceRevision !== candidate.sourceRevision
      || row.identity.evidenceRevision !== candidate.chunkEvidenceRevision
      || row.identity.startByte !== candidate.startByte || row.identity.endByte !== candidate.endByte
      || row.identity.chunkChecksum !== candidate.chunkChecksum
      || row.identity.sourceAuthority !== 'OFFICIAL' || row.identity.canonicalAuthority !== false
      || row.featureAvailability.lexicalRank !== true || row.featureAvailability.lexicalScore !== false
      || row.featureAvailability.semanticScore !== false || row.featureAvailability.astEvidence !== false
      || row.featureAvailability.graphEvidence !== false) return null;
  }

  const snapshotPayload = {
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    queryChecksum: snapshot.queryChecksum,
    sourceRevisionSetChecksum: snapshot.sourceRevisionSetChecksum,
    featureRevision: snapshot.featureRevision,
    rows: snapshot.rows,
  };
  if (candidateFeatureSnapshotChecksum(snapshotPayload) !== snapshot.snapshotChecksum) return null;

  return buildExternalDocContextManifestV1({
    requestId: input.requestId,
    query: input.query,
    tokenBudget: input.tokenBudget,
    readback: input.readback,
    candidateOrdinalMap: ordinalMap,
    featureRevision: snapshot.featureRevision,
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
    ...(input.workspaceRevision ? { workspaceRevision: input.workspaceRevision } : {}),
  });
}
