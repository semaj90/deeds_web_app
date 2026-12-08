import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalEncodeV1, sha256HexSchema } from '../prefill/canonical-hash-v1.js';

const revision = z.string().min(1);

export const VerifiedTrainingTupleEligibilityV1Schema = z.object({
  schema: z.literal('atlas.verified-training-tuple-eligibility.v1'),
  tupleId: z.string().min(1),
  queryChecksum: sha256HexSchema,
  labelChecksum: sha256HexSchema,
  labelKind: z.enum(['HUMAN_DECISION', 'VALIDATED_EXECUTION', 'STRUCTURED_ANNOTATION']),
  /** Resolved source-family identity from the admitted lineage owner; never a caller guess. */
  sourceFamilyId: z.string().min(1),
  sourceRef: z.string().min(1),
  sourceRevision: revision,
  packetKey: z.string().min(1),
  workspaceRevision: revision,
  representationId: z.string().min(1),
  representationRevision: revision,
  modelRevision: revision,
  adapterRevision: revision.nullable(),
  executionReceiptChecksum: sha256HexSchema,
  validationReceiptChecksum: sha256HexSchema,
  executionStatus: z.literal('PROVEN'),
  validationStatus: z.literal('PROVEN'),
  datasetRevision: revision,
  split: z.enum(['TRAIN', 'HELD_OUT']),
  groundTruthVerified: z.literal(true),
  generatedTextOnly: z.literal(false),
  offlineOnly: z.literal(true),
  onlineWeightMutationAllowed: z.literal(false),
  canonicalWritesAllowed: z.literal(false),
  checksumSha256: sha256HexSchema,
}).strict();

export type VerifiedTrainingTupleEligibilityV1 = z.infer<typeof VerifiedTrainingTupleEligibilityV1Schema>;

function hashPayload(payload: unknown): string {
  return createHash('sha256').update(canonicalEncodeV1(payload), 'utf8').digest('hex');
}

export function buildVerifiedTrainingTupleEligibilityV1(
  input: Omit<VerifiedTrainingTupleEligibilityV1, 'schema' | 'checksumSha256'>,
): VerifiedTrainingTupleEligibilityV1 {
  if (!input.groundTruthVerified) throw new Error('TRAINING_GROUND_TRUTH_UNVERIFIED');
  if (input.generatedTextOnly) throw new Error('GENERATED_TEXT_CANNOT_BE_SOLE_GROUND_TRUTH');
  const payload = { schema: 'atlas.verified-training-tuple-eligibility.v1' as const, ...input };
  return VerifiedTrainingTupleEligibilityV1Schema.parse({ ...payload, checksumSha256: hashPayload(payload) });
}

/** Checks serialized integrity only; receipts and source bindings still require independent readback. */
export function assertTrainingTupleIntegrityV1(input: unknown): VerifiedTrainingTupleEligibilityV1 {
  const tuple = VerifiedTrainingTupleEligibilityV1Schema.parse(input);
  const { checksumSha256, ...payload } = tuple;
  if (hashPayload(payload) !== checksumSha256) throw new Error('TRAINING_TUPLE_CHECKSUM_MISMATCH');
  return tuple;
}

/** Reject obvious split leakage; matching source refs are conservatively treated as one family. */
export function assertDisjointTrainingTupleSourcesV1(input: {
  train: readonly unknown[];
  heldOut: readonly unknown[];
}): void {
  if (input.train.length === 0 || input.heldOut.length === 0) throw new Error('TRAINING_SPLIT_LINEAGE_REQUIRED');
  const train = input.train.map(assertTrainingTupleIntegrityV1);
  const heldOut = input.heldOut.map(assertTrainingTupleIntegrityV1);
  if (train.some((tuple) => tuple.split !== 'TRAIN') || heldOut.some((tuple) => tuple.split !== 'HELD_OUT')) {
    throw new Error('TRAINING_SPLIT_ASSIGNMENT_MISMATCH');
  }
  const dataset = train[0].datasetRevision;
  if ([...train, ...heldOut].some((tuple) => tuple.datasetRevision !== dataset)) throw new Error('TRAINING_DATASET_REVISION_MISMATCH');
  assertDisjointTrainingSourceRevisionsV1({
    trainSourceRevisions: train.map((tuple) => tuple.sourceRevision),
    heldOutSourceRevisions: heldOut.map((tuple) => tuple.sourceRevision),
  });
  const heldOutRefs = new Set(heldOut.map((tuple) => tuple.sourceRef));
  if (train.some((tuple) => heldOutRefs.has(tuple.sourceRef))) throw new Error('TRAIN_HELD_OUT_SOURCE_REF_OVERLAP');
  const heldOutFamilies = new Set(heldOut.map((tuple) => tuple.sourceFamilyId));
  if (train.some((tuple) => heldOutFamilies.has(tuple.sourceFamilyId))) {
    throw new Error('TRAIN_HELD_OUT_SOURCE_FAMILY_OVERLAP');
  }
}

export function assertDisjointTrainingSourceRevisionsV1(input: {
  trainSourceRevisions: readonly string[];
  heldOutSourceRevisions: readonly string[];
}): void {
  if (input.trainSourceRevisions.length === 0 || input.heldOutSourceRevisions.length === 0
    || [...input.trainSourceRevisions, ...input.heldOutSourceRevisions].some((value) => !value.trim())) {
    throw new Error('TRAINING_SPLIT_LINEAGE_REQUIRED');
  }
  const heldOut = new Set(input.heldOutSourceRevisions);
  const overlap = input.trainSourceRevisions.filter((revisionValue) => heldOut.has(revisionValue));
  if (overlap.length > 0) throw new Error(`TRAIN_HELD_OUT_SOURCE_REVISION_OVERLAP:${overlap.join(',')}`);
}
