import { z } from 'zod';
import {
  ATLAS_RANK_FEATURE_NAMES_V1,
  ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
  atlasRankFeatureSchemaSha256V1,
} from './contextual-25-to-rank-13-v1.js';
import {
  assertCandidateOrdinalMapIntegrityV1,
  candidateOrdinalMapV1Schema,
} from './canonical-candidate-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { ObservationFeatureProjectionV1Schema } from '../contracts/observation-feature-projection-v1.js';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const identity = z.string().trim().min(1);
const observation = z.object({
  feature: z.enum(ATLAS_RANK_FEATURE_NAMES_V1),
  value: z.number().finite().nullable(),
  available: z.boolean(),
  producerRevision: identity.nullable(),
  normalizationRevision: identity.nullable(),
  evidenceRefs: z.array(identity).max(32),
  refusalReason: identity.nullable(),
}).strict().superRefine((o, ctx) => {
  if (o.available
    ? o.value === null || !o.producerRevision || !o.normalizationRevision || !o.evidenceRefs.length || o.refusalReason !== null
    : o.value !== null || !o.refusalReason) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'QUERY_FEATURE_PROVENANCE_INVALID' });
  }
});
const rowSchema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  canonicalId: identity,
  sourceRevision: identity,
  workspaceRevision: identity,
  representationId: identity,
  representationRevision: identity,
  observations: z.array(observation).length(13),
}).strict();

/** Build proposed ORF payloads only. Packet membership must be independently verified before writing. */
export function buildQueryRankObservationPayloadsV1(input: {
  ordinalMap: unknown;
  ordinalEpoch: string;
  querySha256: string;
  queryVectorSha256: string | null;
  queryModelRevision: string;
  documentModelRevision: string;
  featureSchemaSha256: string;
  rows: unknown;
}) {
  const map = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(map);
  const meta = z.object({
    ordinalEpoch: identity, querySha256: digest, queryVectorSha256: digest.nullable(),
    queryModelRevision: identity, documentModelRevision: identity,
    featureSchemaSha256: z.literal(atlasRankFeatureSchemaSha256V1()),
  }).parse(input);
  const rows = z.array(rowSchema).max(256).parse(input.rows);
  if (rows.length !== map.rowCount) throw new Error('QUERY_FEATURE_ROW_COUNT_MISMATCH');
  const payloads = rows.map((row, index) => {
    const candidate = map.candidates[index];
    if (!candidate || row.candidateOrdinal !== index || candidate.candidateOrdinal !== index
      || row.canonicalId !== candidate.canonicalId || row.sourceRevision !== candidate.sourceRevision
      || row.workspaceRevision !== candidate.workspaceRevision || !candidate.packetKey
      || candidate.degradedIdentity || !candidate.sourceRef) throw new Error('QUERY_FEATURE_CANDIDATE_MISMATCH');
    const mask = row.observations.reduce((m, o, i) => m | (o.available ? 1 << i : 0), 0);
    if (row.representationRevision !== candidate.semanticRevision)
      throw new Error('QUERY_FEATURE_REPRESENTATION_MISMATCH');
    if (row.observations.some((o, i) => o.feature !== ATLAS_RANK_FEATURE_NAMES_V1[i]))
      throw new Error('QUERY_FEATURE_ORDER_MISMATCH');
    if (mask & 15) {
      const binding = candidate.representationBindings.find(b => b.representationId === row.representationId);
      if (!meta.queryVectorSha256 || !binding?.available || binding.family !== 'EMBEDDINGGEMMA_MRL'
        || binding.modelRevision !== meta.documentModelRevision || meta.queryModelRevision !== meta.documentModelRevision)
        throw new Error('QUERY_FEATURE_VECTOR_BINDING_MISMATCH');
      const required = ['semantic_768', 'semantic_mrl_512', 'semantic_mrl_256', 'semantic_mrl_128'];
      if (required.some((id, i) => (mask & (1 << i)) &&
        !candidate.representationBindings.some(b => b.representationId === id && b.available
          && b.modelRevision === meta.documentModelRevision)))
        throw new Error('QUERY_FEATURE_VECTOR_BINDING_MISMATCH');
    }
    const payload = {
      packetKey: candidate.packetKey, sourceRef: candidate.sourceRef,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
      representationId: row.representationId, representationRevision: row.representationRevision,
      querySha256: meta.querySha256, queryVectorSha256: meta.queryVectorSha256,
      queryModelRevision: meta.queryModelRevision, documentModelRevision: meta.documentModelRevision,
      featureAbiRevision: ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
      featureSchemaSha256: meta.featureSchemaSha256, ordinalEpoch: meta.ordinalEpoch,
      ordinalMapSha256: 'sha256:' + map.ordinalMapChecksum, candidateOrdinal: index,
      canonicalId: row.canonicalId, featureMaskU16: mask,
      featureValues: row.observations.map(o => o.value),
      featureProvenance: {
        schema: 'atlas.query-rank-feature-provenance.v1',
        queryModelRevision: meta.queryModelRevision, documentModelRevision: meta.documentModelRevision,
        featureSchemaSha256: meta.featureSchemaSha256, canonicalId: row.canonicalId, candidateOrdinal: index,
        candidateSnapshotRevision: map.candidateSnapshotRevision, graphRevision: candidate.graphRevision,
        observations: Object.fromEntries(row.observations.map((o, i) => [ATLAS_RANK_FEATURE_NAMES_V1[i], {
          producerRevision: o.producerRevision, normalizationRevision: o.normalizationRevision,
          evidenceRefs: o.evidenceRefs, refusalReason: o.refusalReason,
        }])),
      },
    };
    // Include observations and ordering in the identity to prevent static or cross-query collisions.
    return { ...payload, featureRevision: 'sha256:' + canonicalSha256V1(payload) };
  });
  return { schema: 'atlas.query-rank-observation-payloads.v1' as const, payloads,
    canonicalAuthority: false as const, writesPerformed: false as const, persistenceAuthorized: false as const };
}

/** Prepare a parameterized ORF row from an independently resolved static packet projection.
 * This function never connects to a database. The caller must verify current packet membership,
 * source receipts, authorization and migration state before executing any statement.
 */
export function bindQueryRankObservationToOrfV1(
  staticInput: unknown,
  workspaceRevision: string,
  payload: ReturnType<typeof buildQueryRankObservationPayloadsV1>['payloads'][number],
) {
  const { featureRevision, ...content } = payload;
  if (featureRevision !== 'sha256:' + canonicalSha256V1(content))
    throw new Error('QUERY_FEATURE_PAYLOAD_DIGEST_MISMATCH');
  const projection = ObservationFeatureProjectionV1Schema.parse(staticInput);
  if (!projection.sourceVersionReceiptId || !projection.registryRevision
    || projection.rowOrdinal == null || !projection.rowIdentityChecksum
    || projection.packetKey !== payload.packetKey || projection.sourceRef !== payload.sourceRef
    || projection.sourceRevision !== payload.sourceRevision || workspaceRevision !== payload.workspaceRevision
    || projection.representationId !== payload.representationId
    || projection.representationRevision !== payload.representationRevision
    || !projection.evidenceRefs.length || projection.evidenceRefs.includes(projection.packetKey))
    throw new Error('QUERY_FEATURE_STATIC_PACKET_BINDING_MISMATCH');
  const inputDigest = canonicalSha256V1({ staticInputDigest: projection.inputDigest, queryFeatureRevision: payload.featureRevision });
  return {
    table: 'public.atlas_observation_feature_rows' as const,
    values: {
      packet_key: projection.packetKey, feature_revision: payload.featureRevision,
      row_ordinal: projection.rowOrdinal, row_identity_checksum: projection.rowIdentityChecksum,
      source_ref: projection.sourceRef, source_revision: projection.sourceRevision,
      registry_revision: projection.registryRevision, source_version_receipt_id: projection.sourceVersionReceiptId,
      workspace_revision: workspaceRevision, representation_id: projection.representationId,
      representation_revision: projection.representationRevision, tree_node_id: projection.treeNodeId,
      ontology_classes: projection.ontologyClasses, ast_observation_kinds: projection.astObservationKinds,
      langextract_classes: projection.langextractClasses, flattened_tags: projection.flattenedTags,
      ontology_mask: projection.ontologyMask, ast_pattern_mask: projection.astPatternMask,
      structural_flags: { hasFunction: projection.hasFunction, hasCall: projection.hasCall,
        hasDatabaseAccess: projection.hasDatabaseAccess, hasNetworkCall: projection.hasNetworkCall,
        hasTest: projection.hasTest, hasErrorHandler: projection.hasErrorHandler },
      evidence_refs: projection.evidenceRefs, producer_revision: projection.producerRevision, input_digest: inputDigest,
      query_sha256: payload.querySha256, query_vector_sha256: payload.queryVectorSha256,
      feature_abi_revision: payload.featureAbiRevision, feature_mask_u16: payload.featureMaskU16,
      ordinal_epoch: payload.ordinalEpoch, ordinal_map_sha256: payload.ordinalMapSha256,
      feature_values: payload.featureValues, feature_provenance: payload.featureProvenance,
    },
    persistenceAuthorized: false as const,
  };
}

/** Prepare an insert-only statement for the existing ORF owner. The caller must
 * independently authorize the write, verify live membership and schema, and read
 * back the row in the same transaction. This helper never executes SQL. */
export function prepareQueryRankObservationInsertV1(
  bound: ReturnType<typeof bindQueryRankObservationToOrfV1>,
) {
  const columns = [
    'packet_key', 'feature_revision', 'row_ordinal', 'row_identity_checksum', 'source_ref', 'source_revision', 'registry_revision',
    'source_version_receipt_id', 'workspace_revision', 'representation_id', 'representation_revision',
    'tree_node_id', 'ontology_classes', 'ast_observation_kinds', 'langextract_classes', 'flattened_tags',
    'ontology_mask', 'ast_pattern_mask', 'structural_flags', 'evidence_refs', 'producer_revision', 'input_digest',
    'query_sha256', 'query_vector_sha256', 'feature_abi_revision', 'feature_mask_u16', 'ordinal_epoch',
    'ordinal_map_sha256', 'feature_values', 'feature_provenance',
  ] as const;
  return {
    insertSql: `INSERT INTO public.atlas_observation_feature_rows (${columns.join(', ')})
      SELECT ${columns.map((column) => `r.${column}`).join(', ')}
      FROM jsonb_populate_record(NULL::public.atlas_observation_feature_rows, $1::jsonb) AS r
      ON CONFLICT (packet_key, feature_revision) DO NOTHING RETURNING packet_key, feature_revision`,
    readbackSql: `SELECT to_jsonb(r) AS row FROM public.atlas_observation_feature_rows AS r
      WHERE packet_key = $1 AND feature_revision = $2`,
    insertParameters: [JSON.stringify(bound.values)],
    readbackParameters: [bound.values.packet_key, bound.values.feature_revision],
    expectedValues: bound.values,
    persistenceAuthorized: false as const,
  };
}

/** A conflict is acceptable only when every proposed persisted field agrees. */
export function assertQueryRankObservationReadbackV1(
  expected: ReturnType<typeof bindQueryRankObservationToOrfV1>['values'], actual: unknown,
) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) throw new Error('QUERY_FEATURE_READBACK_MISSING');
  const row = actual as Record<string, unknown>;
  for (const [key, value] of Object.entries(expected)) {
    if (!(key in row) || canonicalSha256V1(row[key]) !== canonicalSha256V1(value))
      throw new Error(`QUERY_FEATURE_READBACK_MISMATCH:${key}`);
  }
}
