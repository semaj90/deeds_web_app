import { z } from 'zod';

/**
 * QLoRA is a later-stage model adaptation path. It consumes validated Atlas
 * execution evidence; it never trains directly from approximate retrieval or
 * unvalidated DAG mutations.
 */
export const QloraTrainingStateSchema = z.enum([
  'DEFERRED',
  'DATASET_INSUFFICIENT',
  'EVAL_BASELINE_MISSING',
  'READY_FOR_SHADOW_TRAINING',
  'SHADOW_VALIDATED',
  'REJECTED',
]);
export type QloraTrainingState = z.infer<typeof QloraTrainingStateSchema>;

export const QloraTrainingGateV1Schema = z.object({
  schema: z.literal('atlas.qlora-training-gate.v1'),
  state: QloraTrainingStateSchema,
  baseModelRevision: z.string().min(1),
  datasetRevision: z.string().min(1).nullable(),
  policyRevision: z.string().min(1),
  evidenceReceiptCount: z.number().int().nonnegative(),
  minimumEvidenceReceipts: z.number().int().positive(),
  reviewedLabelCount: z.number().int().nonnegative(),
  minimumReviewedLabelCount: z.number().int().positive(),
  reviewedLabelGradeCounts: z.object({
    0: z.number().int().nonnegative(),
    1: z.number().int().nonnegative(),
    2: z.number().int().nonnegative(),
    3: z.number().int().nonnegative(),
  }).strict(),
  minimumReviewedLabelsPerGrade: z.number().int().positive(),
  reviewedLabelCorpusChecksum: z.string().regex(/^sha256:[0-9a-f]{64}$/).nullable(),
  reviewedLabelsRevisionBound: z.boolean(),
  datasetReceiptReadbackProven: z.boolean(),
  reviewedLabelReadbackProven: z.boolean(),
  sourceFamilySplitVerified: z.boolean(),
  representationLineageVerified: z.boolean(),
  validatedExecutionRate: z.number().min(0).max(1),
  minimumValidatedExecutionRate: z.number().min(0).max(1),
  exactPromotionCoverage: z.number().min(0).max(1),
  minimumExactPromotionCoverage: z.number().min(0).max(1),
  baselineRevision: z.string().min(1).nullable(),
  quantizationMode: z.literal('NF4_4BIT'),
  adapterMethod: z.literal('QLORA'),
  targetPolicy: z.literal('ALL_LINEAR_CANDIDATE'),
  trainableBaseWeights: z.literal(false),
  onlineTrainingAllowed: z.literal(false),
  canonicalWritesAllowed: z.literal(false),
  shadowEvaluationRequired: z.literal(true),
  reasonCodes: z.array(z.string().min(1)).min(1).max(16),
  producerRevision: z.string().min(1),
}).strict();
export type QloraTrainingGateV1 = z.infer<typeof QloraTrainingGateV1Schema>;

export interface QloraTrainingEvidenceSummary {
  datasetRevision?: string | null;
  evidenceReceiptCount: number;
  reviewedLabelCount: number;
  reviewedLabelGradeCounts: Record<0 | 1 | 2 | 3, number>;
  reviewedLabelCorpusChecksum?: string | null;
  reviewedLabelsRevisionBound: boolean;
  datasetReceiptReadbackProven?: boolean;
  reviewedLabelReadbackProven?: boolean;
  sourceFamilySplitVerified?: boolean;
  representationLineageVerified?: boolean;
  validatedExecutionRate: number;
  exactPromotionCoverage: number;
  baselineRevision?: string | null;
  shadowMetricsPassed?: boolean;
}

/**
 * Conservative gate: the QLoRA adapter only becomes eligible after the graph/
 * retrieval/search path has produced enough exact-promoted, validator-backed
 * receipts. This avoids using PCA/SVD/greedy/A* heuristics as labels.
 */
export function evaluateQloraTrainingGate(input: {
  baseModelRevision: string;
  policyRevision: string;
  evidence: QloraTrainingEvidenceSummary;
  minimumEvidenceReceipts?: number;
  minimumValidatedExecutionRate?: number;
  minimumExactPromotionCoverage?: number;
  producerRevision: string;
}): QloraTrainingGateV1 {
  const minimumEvidenceReceipts = input.minimumEvidenceReceipts ?? 1000;
  const minimumReviewedLabelCount = 200;
  const minimumReviewedLabelsPerGrade = 30;
  const minimumValidatedExecutionRate = input.minimumValidatedExecutionRate ?? 0.95;
  const minimumExactPromotionCoverage = input.minimumExactPromotionCoverage ?? 0.99;
  const reasonCodes: string[] = [];

  // Counts and checksums supplied by a caller are not proof that the backing
  // dataset, labels, source-family split, or representation were read back.
  // Require the independent audit receipt before any shadow-training state.
  const datasetReceiptReadbackProven = input.evidence.datasetReceiptReadbackProven === true;
  const reviewedLabelReadbackProven = input.evidence.reviewedLabelReadbackProven === true;
  const sourceFamilySplitVerified = input.evidence.sourceFamilySplitVerified === true;
  const representationLineageVerified = input.evidence.representationLineageVerified === true;

  let state: QloraTrainingState = 'DEFERRED';
  const gradeFloorMet = [0, 1, 2, 3].every((grade) =>
    input.evidence.reviewedLabelGradeCounts[grade as 0 | 1 | 2 | 3] >= minimumReviewedLabelsPerGrade);
  if (!datasetReceiptReadbackProven || !reviewedLabelReadbackProven
    || !sourceFamilySplitVerified || !representationLineageVerified) {
    state = 'DATASET_INSUFFICIENT';
    if (!datasetReceiptReadbackProven) reasonCodes.push('DATASET_RECEIPT_READBACK_REQUIRED');
    if (!reviewedLabelReadbackProven) reasonCodes.push('REVIEWED_LABEL_READBACK_REQUIRED');
    if (!sourceFamilySplitVerified) reasonCodes.push('SOURCE_FAMILY_SPLIT_PROOF_REQUIRED');
    if (!representationLineageVerified) reasonCodes.push('REPRESENTATION_LINEAGE_PROOF_REQUIRED');
  } else if (input.evidence.reviewedLabelCount < minimumReviewedLabelCount || !gradeFloorMet) {
    state = 'DATASET_INSUFFICIENT';
    reasonCodes.push('REVIEWED_LABEL_TRUST_FLOOR_NOT_MET');
  } else if (!input.evidence.reviewedLabelCorpusChecksum || !input.evidence.reviewedLabelsRevisionBound) {
    state = 'DATASET_INSUFFICIENT';
    reasonCodes.push(!input.evidence.reviewedLabelCorpusChecksum
      ? 'REVIEWED_LABEL_CORPUS_CHECKSUM_REQUIRED' : 'REVIEWED_LABELS_REVISION_UNQUALIFIED');
  } else if (!input.evidence.datasetRevision || input.evidence.evidenceReceiptCount < minimumEvidenceReceipts) {
    state = 'DATASET_INSUFFICIENT';
    reasonCodes.push('INSUFFICIENT_VALIDATED_RECEIPTS');
  } else if (!input.evidence.baselineRevision) {
    state = 'EVAL_BASELINE_MISSING';
    reasonCodes.push('EVALUATION_BASELINE_REQUIRED');
  } else if (input.evidence.validatedExecutionRate < minimumValidatedExecutionRate) {
    state = 'DATASET_INSUFFICIENT';
    reasonCodes.push('VALIDATED_EXECUTION_RATE_TOO_LOW');
  } else if (input.evidence.exactPromotionCoverage < minimumExactPromotionCoverage) {
    state = 'DATASET_INSUFFICIENT';
    reasonCodes.push('EXACT_PROMOTION_COVERAGE_TOO_LOW');
  } else if (input.evidence.shadowMetricsPassed === true) {
    state = 'SHADOW_VALIDATED';
    reasonCodes.push('SHADOW_METRICS_PASSED');
  } else {
    state = 'READY_FOR_SHADOW_TRAINING';
    reasonCodes.push('VALIDATED_DATASET_READY');
    reasonCodes.push('SHADOW_TRAINING_ONLY');
  }

  return QloraTrainingGateV1Schema.parse({
    schema: 'atlas.qlora-training-gate.v1',
    state,
    baseModelRevision: input.baseModelRevision,
    datasetRevision: input.evidence.datasetRevision ?? null,
    policyRevision: input.policyRevision,
    evidenceReceiptCount: input.evidence.evidenceReceiptCount,
    minimumEvidenceReceipts,
    reviewedLabelCount: input.evidence.reviewedLabelCount,
    minimumReviewedLabelCount,
    reviewedLabelGradeCounts: input.evidence.reviewedLabelGradeCounts,
    minimumReviewedLabelsPerGrade,
    reviewedLabelCorpusChecksum: input.evidence.reviewedLabelCorpusChecksum ?? null,
    reviewedLabelsRevisionBound: input.evidence.reviewedLabelsRevisionBound,
    datasetReceiptReadbackProven,
    reviewedLabelReadbackProven,
    sourceFamilySplitVerified,
    representationLineageVerified,
    validatedExecutionRate: input.evidence.validatedExecutionRate,
    minimumValidatedExecutionRate,
    exactPromotionCoverage: input.evidence.exactPromotionCoverage,
    minimumExactPromotionCoverage,
    baselineRevision: input.evidence.baselineRevision ?? null,
    quantizationMode: 'NF4_4BIT',
    adapterMethod: 'QLORA',
    targetPolicy: 'ALL_LINEAR_CANDIDATE',
    trainableBaseWeights: false,
    onlineTrainingAllowed: false,
    canonicalWritesAllowed: false,
    shadowEvaluationRequired: true,
    reasonCodes,
    producerRevision: input.producerRevision,
  });
}
