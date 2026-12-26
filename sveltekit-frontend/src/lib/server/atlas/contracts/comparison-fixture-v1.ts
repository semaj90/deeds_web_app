import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalExecutionJson } from '../runtime/canonical-execution-json.js';

const revision = z.string().min(1);

const ComparisonFixturePayloadV1Schema = z.object({
  schema: z.literal('atlas.comparison-fixture.v1'),
  fixtureId: z.string().min(1),
  canonicalId: z.string().min(1),
  packetKey: z.string().min(1),
  identityKind: z.enum(['SYMBOL', 'NON_SYMBOL_PACKET']),
  symbolVersionId: z.string().min(1).nullable(),
  workspaceRevision: revision,
  sourceRevision: revision,
  representationRevision: revision,
  modelRevisions: z.array(revision).min(1),
  tokenizerRevisions: z.array(revision).min(1),
  promptUtf8Bytes: z.array(z.number().int().min(0).max(255)).min(1),
  promptTokenIds: z.array(z.number().int().nonnegative()).min(1),
  attentionMask: z.array(z.union([z.literal(0), z.literal(1)])).min(1),
  dtype: z.enum(['float16', 'float32', 'int64', 'uint32']),
  shape: z.array(z.number().int().positive()).min(1),
  decodingConfig: z.record(z.string(), z.unknown()),
  expectedTaskType: z.string().min(1),
  comparisonClass: z.enum([
    'SAME_MODEL_BACKEND_NUMERICAL_PARITY',
    'CROSS_MODEL_QUALITY',
  ]),
  fixtureOnly: z.literal(true),
  canonicalAuthority: z.literal(false),
  productionAdmission: z.literal(false),
}).strict();

export const ComparisonFixtureV1Schema = ComparisonFixturePayloadV1Schema.extend({
  fixtureSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type ComparisonFixtureV1 = z.infer<typeof ComparisonFixtureV1Schema>;
export type ComparisonFixturePayloadV1 = z.infer<typeof ComparisonFixturePayloadV1Schema>;

const DOMAIN = 'PARENT_ATLAS_COMPARISON_FIXTURE_V1\0';

function checksum(payload: ComparisonFixturePayloadV1): string {
  return createHash('sha256')
    .update(DOMAIN, 'utf8')
    .update(canonicalExecutionJson(payload), 'utf8')
    .digest('hex');
}

/** Build a frozen, non-authoritative comparison input descriptor. */
export function buildComparisonFixtureV1(input: ComparisonFixturePayloadV1): ComparisonFixtureV1 {
  const payload = ComparisonFixturePayloadV1Schema.parse(input);
  if ((payload.identityKind === 'SYMBOL') !== (payload.symbolVersionId !== null)) {
    throw new Error('COMPARISON_FIXTURE_SYMBOL_VERSION_IDENTITY_MISMATCH');
  }
  if (payload.promptTokenIds.length !== payload.attentionMask.length) {
    throw new Error('COMPARISON_FIXTURE_TOKEN_MASK_LENGTH_MISMATCH');
  }
  if (payload.shape.reduce((size, dimension) => size * dimension, 1) !== payload.promptTokenIds.length) {
    throw new Error('COMPARISON_FIXTURE_PROMPT_SHAPE_MISMATCH');
  }
  if (payload.modelRevisions.length !== payload.tokenizerRevisions.length) {
    throw new Error('COMPARISON_FIXTURE_MODEL_TOKENIZER_COUNT_MISMATCH');
  }
  if (new Set(payload.modelRevisions).size !== payload.modelRevisions.length) {
    throw new Error('COMPARISON_FIXTURE_DUPLICATE_MODEL_REVISION');
  }
  if (payload.comparisonClass === 'SAME_MODEL_BACKEND_NUMERICAL_PARITY' && payload.modelRevisions.length !== 1) {
    throw new Error('COMPARISON_FIXTURE_SAME_MODEL_REQUIRES_ONE_MODEL');
  }
  if (payload.comparisonClass === 'CROSS_MODEL_QUALITY' && payload.modelRevisions.length < 2) {
    throw new Error('COMPARISON_FIXTURE_CROSS_MODEL_REQUIRES_TWO_MODELS');
  }
  return ComparisonFixtureV1Schema.parse({ ...payload, fixtureSha256: checksum(payload) });
}

/** Recompute and verify a fixture digest; this proves integrity, not source authority. */
export function verifyComparisonFixtureV1(input: unknown): ComparisonFixtureV1 {
  const fixture = ComparisonFixtureV1Schema.parse(input);
  const { fixtureSha256, ...payload } = fixture;
  if (checksum(payload) !== fixtureSha256) throw new Error('COMPARISON_FIXTURE_CHECKSUM_MISMATCH');
  return fixture;
}
