import { z } from 'zod';

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const byteSpan = z.object({ startByte: z.number().int().nonnegative(), endByte: z.number().int().positive() }).strict().refine(({ startByte, endByte }) => endByte > startByte, 'span must be non-empty');

/** The ledger is a typed explanation of absence; absent values remain null, never synthetic zeroes. */
export const GapDispositionV1 = {
  MISSING_CANONICAL_SOURCE: { mask: { chunk: 0, eg2: 0 }, action: 'QUEUE_SOURCE_INGESTION' },
  SOURCE_CONTENT_CHANGED: { mask: { chunk: 0, eg2: 0 }, action: 'INVALIDATE_AND_RECHUNK_DELTA' },
  MISSING_EG2_REPRESENTATION: { mask: { chunk: 1, eg2: 0 }, action: 'QUEUE_EG2_BACKFILL' },
  UNRESOLVED_CANONICAL_SYMBOL: { mask: { canonical: 0 }, action: 'KEEP_ADVISORY' },
  MISSING_FEATURE_ID: { mask: { canonical: 0 }, action: 'KEEP_ADVISORY' },
  SEMANTIC_LANE_NOT_QUERIED: { mask: { eg2: 0 }, action: 'REQUIRE_EG2_OWNER_READBACK' },
  GRAPH_LANE_NOT_QUERIED: { mask: { graph: 0 }, action: 'REQUIRE_GRAPH_OWNER_READBACK' },
  FEATURE_MAPPING_NOT_REVIEWED: { mask: { canonical: 0 }, action: 'KEEP_ADVISORY' },
  ADVISORY_PENDING_REVIEW: { mask: { promoted: 0 }, action: 'REQUIRE_REVIEW_RECEIPT' },
  TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW: { mask: { promoted: 0 }, action: 'REQUIRE_REVIEW_RECEIPT' },
} as const;
export const GapCodeV1Schema = z.enum(Object.keys(GapDispositionV1) as [keyof typeof GapDispositionV1, ...(keyof typeof GapDispositionV1)[]]);

export const GapLedgerEntryV1Schema = z.object({
  schema: z.literal('atlas.gap-ledger-entry.v1'),
  gapCode: GapCodeV1Schema,
  repoId: z.string().min(1).nullable(),
  sourceRef: z.string().min(1),
  expectedContentSha256: sha256.nullable(),
  observedContentSha256: sha256.nullable(),
  taskRef: z.string().min(1).nullable(),
  canonicalFeatureId: z.string().min(1).nullable(),
  availabilityMask: z.object({ chunk: z.union([z.literal(0), z.literal(1)]).optional(), eg2: z.union([z.literal(0), z.literal(1)]).optional(), graph: z.union([z.literal(0), z.literal(1)]).optional(), canonical: z.union([z.literal(0), z.literal(1)]).optional(), promoted: z.union([z.literal(0), z.literal(1)]).optional() }).strict(),
  permittedAction: z.string().min(1),
  resolvedByReceiptId: z.string().min(1).nullable(),
}).strict().superRefine((entry, ctx) => {
  const expected = GapDispositionV1[entry.gapCode];
  for (const [key, value] of Object.entries(expected.mask)) {
    if (entry.availabilityMask[key as keyof typeof entry.availabilityMask] !== value) ctx.addIssue({ code: 'custom', path: ['availabilityMask', key], message: `mask conflicts with ${entry.gapCode}` });
  }
  if (entry.permittedAction !== expected.action) ctx.addIssue({ code: 'custom', path: ['permittedAction'], message: 'action conflicts with gap disposition' });
  if (entry.gapCode === 'SOURCE_CONTENT_CHANGED' && entry.expectedContentSha256 === entry.observedContentSha256) ctx.addIssue({ code: 'custom', path: ['observedContentSha256'], message: 'freshness gap requires differing hashes' });
  if (entry.gapCode === 'MISSING_FEATURE_ID' && entry.canonicalFeatureId !== null) ctx.addIssue({ code: 'custom', path: ['canonicalFeatureId'], message: 'unresolved feature identity must remain null' });
  if (['ADVISORY_PENDING_REVIEW', 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW'].includes(entry.gapCode) && entry.resolvedByReceiptId !== null) ctx.addIssue({ code: 'custom', path: ['resolvedByReceiptId'], message: 'pending review cannot carry a resolving receipt' });
});
export type GapLedgerEntryV1 = z.infer<typeof GapLedgerEntryV1Schema>;

const laneNames = ['lexical', 'eg2', 'ast', 'okf', 'ppr', 'engram'] as const;
const laneWeights = z.object(Object.fromEntries(laneNames.map((name) => [name, z.number().finite().min(0).max(1)])) as Record<(typeof laneNames)[number], z.ZodNumber>).strict().superRefine((weights, ctx) => {
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 1e-6) ctx.addIssue({ code: 'custom', message: 'available lane weights must sum to one' });
});
const revisionFence = z.object({ workboardSha256: sha256, okfPlanSha256: sha256, pg18GenerationId: z.number().int().positive().nullable(), sourceManifestSha256: sha256 }).strict();

/** Proposal bundle consumed by the existing ContextManifest compiler; this is not a ContextManifest/admission. */
export const MultiDocumentAceProposalV1Schema = z.object({
  schema: z.literal('atlas.multi-document-ace-proposal.v1'),
  revisionFence,
  queryContext: z.object({ taskRef: z.string().min(1).nullable(), intentState: z.enum(['UNCLASSIFIED', 'RESEARCH', 'STRUCTURAL_ANALYSIS', 'IMPLEMENTATION_REQUEST', 'VERIFICATION', 'CONTEXT_RECOVERY']), routingStatus: z.enum(['READY', 'ABSTAIN_NO_AVAILABLE_LANES']), laneWeights: laneWeights.nullable(), activeConstraints: z.array(z.string().min(1)).max(32) }).strict().superRefine((context, ctx) => {
    if (context.routingStatus === 'READY' && context.laneWeights === null) ctx.addIssue({ code: 'custom', path: ['laneWeights'], message: 'ready route requires normalized active weights' });
    if (context.routingStatus === 'ABSTAIN_NO_AVAILABLE_LANES' && context.laneWeights !== null) ctx.addIssue({ code: 'custom', path: ['laneWeights'], message: 'all unavailable lanes must abstain with null weights' });
  }),
  canonicalEvidence: z.array(z.object({ sourceRef: z.string().min(1), repoId: z.string().min(1), sourceSha256: sha256, sourceRevision: z.string().min(1), byteSpan, contentExcerpt: z.string().min(1).max(12000), tokenCount: z.number().int().positive().max(4096), symbolVersionId: z.string().min(1).nullable(), featureId: z.string().min(1).nullable(), availabilityMask: z.record(z.string(), z.union([z.literal(0), z.literal(1)])), gapCodes: z.array(GapCodeV1Schema) }).strict()).max(64),
  advisoryEvidence: z.array(z.object({ sourceRef: z.string().min(1), sourceSha256: sha256.nullable(), byteSpan: byteSpan.nullable(), contentExcerpt: z.string().max(4000), tokenCount: z.number().int().nonnegative().max(1024).nullable(), tokenizationStatus: z.enum(['NOT_RUN', 'MODEL_TOKENIZER_VERIFIED']), topicCandidates: z.array(z.string().min(1)).max(32), classifier12Candidates: z.array(z.string().min(1)).max(32), productTaxonomy21Candidates: z.array(z.string().min(1)).max(32), featureRegistry189Candidates: z.array(z.string().min(1)).max(64), featureLabelProposal: z.null(), canonicalAuthority: z.literal(false) }).strict()).max(128),
  episodicPriors: z.array(z.object({ episodeType: z.string().min(1), sourceSha256: sha256.nullable(), relevance: z.number().finite().min(0).max(1), verified: z.boolean() }).strict()).max(32),
  authority: z.literal('PROPOSAL_ONLY'),
  canonicalAuthority: z.literal(false),
  contextManifestV2IdentityChecksum: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
}).strict();
export type MultiDocumentAceProposalV1 = z.infer<typeof MultiDocumentAceProposalV1Schema>;

export const ROUTING_FEATURES_V1 = ['taskIdPresent', 'researchIntent', 'implementationIntent', 'verificationIntent', 'historyReference', 'symbolMention', 'apiDocsMention', 'graphMention', 'memoryAvailable', 'reviewedPreferenceAvailable', 'previousRecommendationRejected', 'sourceQualified', 'eg2Available', 'astAvailable', 'graphAvailable', 'remainingBudget'] as const;
export const ContextualRoutingInputV1Schema = z.object(Object.fromEntries(ROUTING_FEATURES_V1.map((key) => [key, z.number().finite().min(0).max(1)])) as Record<(typeof ROUTING_FEATURES_V1)[number], z.ZodNumber>).strict();
export const ContextualLaneAvailabilityV1Schema = z.object(Object.fromEntries(laneNames.map((key) => [key, z.boolean()])) as Record<(typeof laneNames)[number], z.ZodBoolean>).strict();
export function normalizeAvailableLaneWeightsV1(
  baseWeights: z.infer<typeof laneWeights>,
  availability: z.infer<typeof ContextualLaneAvailabilityV1Schema>,
): { status: 'READY'; weights: Record<(typeof laneNames)[number], number> } | { status: 'ABSTAIN_NO_AVAILABLE_LANES'; weights: null } {
  const activeTotal = laneNames.reduce((sum, lane) => sum + (availability[lane] ? baseWeights[lane] : 0), 0);
  if (!Number.isFinite(activeTotal) || activeTotal <= 0) return { status: 'ABSTAIN_NO_AVAILABLE_LANES', weights: null };
  return {
    status: 'READY',
    weights: Object.fromEntries(laneNames.map((lane) => [lane, availability[lane] ? baseWeights[lane] / activeTotal : 0])) as Record<(typeof laneNames)[number], number>,
  };
}
export const ContextualRoutingDecisionV1Schema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('READY'), weights: laneWeights, availability: ContextualLaneAvailabilityV1Schema }).strict(),
  z.object({ status: z.literal('ABSTAIN_NO_AVAILABLE_LANES'), weights: z.null(), availability: ContextualLaneAvailabilityV1Schema }).strict(),
]);

/** A separately versioned challenger descriptor: never concatenated into the established 145D ABI. */
export const HiddenStateBottleneckDescriptorV1Schema = z.object({
  schema: z.literal('atlas.hidden-state-bottleneck-descriptor.v1'),
  inputDimensions: z.literal(4096), outputDimensions: z.literal(64),
  modelRevision: z.string().min(1), adapterRevision: z.string().min(1).nullable(),
  artifactSha256: sha256, executionBackend: z.enum(['CPU', 'CUDA', 'TENSORRT_RTX']),
  challengerOnly: z.literal(true), rawHiddenStatePersisted: z.literal(false),
  existing145dAbiModified: z.literal(false),
}).strict();
export type HiddenStateBottleneckDescriptorV1 = z.infer<typeof HiddenStateBottleneckDescriptorV1Schema>;

/** Crosswalk rows bind distinct vocabularies to the existing revisioned identity owner. */
export const FeatureVocabularyCrosswalkCandidateV1Schema = z.object({
  schema: z.literal('atlas.feature-vocabulary-crosswalk-candidate.v1'),
  sourceNamespace: z.enum(['classifier_12', 'product_taxonomy_21', 'feature_registry_189', 'okf_topic']),
  localFeatureId: z.string().min(1), crosswalkRevision: z.number().int().positive(),
  canonicalFeatureId: z.string().min(1).nullable(),
  crosswalkStatus: z.enum(['PROPOSED', 'REVIEWED', 'WITHDRAWN', 'SUPERSEDED']),
  sourceRef: z.string().min(1), sourceRevision: z.string().min(1), contentSha256: sha256,
  evidenceSpan: byteSpan, reviewReceiptId: z.string().min(1).nullable(),
  targetFeatureRegistryRevision: z.string().min(1).nullable(),
}).strict().superRefine((row, ctx) => {
  if (row.crosswalkStatus === 'REVIEWED' && (!row.canonicalFeatureId || !row.reviewReceiptId)) ctx.addIssue({ code: 'custom', path: ['reviewReceiptId'], message: 'reviewed mapping requires canonical target and review receipt' });
  if (row.crosswalkStatus === 'PROPOSED' && row.reviewReceiptId !== null) ctx.addIssue({ code: 'custom', path: ['reviewReceiptId'], message: 'proposal cannot claim a review receipt' });
});
export type FeatureVocabularyCrosswalkCandidateV1 = z.infer<typeof FeatureVocabularyCrosswalkCandidateV1Schema>;
