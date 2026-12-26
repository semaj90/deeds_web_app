import { describe, expect, it } from 'vitest';
import {
  buildComparisonFixtureV1,
  verifyComparisonFixtureV1,
  type ComparisonFixturePayloadV1,
} from './comparison-fixture-v1.js';

const base: ComparisonFixturePayloadV1 = {
  schema: 'atlas.comparison-fixture.v1',
  fixtureId: 'fixture:comparison:synthetic-001',
  canonicalId: 'fixture:packet:001',
  packetKey: 'fixture:packet-key:001',
  identityKind: 'NON_SYMBOL_PACKET',
  symbolVersionId: null,
  workspaceRevision: 'sha256:fixture-workspace-v1',
  sourceRevision: 'sha256:fixture-source-v1',
  representationRevision: 'fixture:representation-v1',
  modelRevisions: ['model:fixture-a-v1'],
  tokenizerRevisions: ['tokenizer:fixture-a-v1'],
  promptUtf8Bytes: [102, 105, 120, 116, 117, 114, 101],
  promptTokenIds: [101, 202, 303],
  attentionMask: [1, 1, 1],
  dtype: 'int64',
  shape: [1, 3],
  decodingConfig: { temperature: 0, maxTokens: 64, stream: false },
  expectedTaskType: 'STRUCTURED_CLASSIFICATION',
  comparisonClass: 'SAME_MODEL_BACKEND_NUMERICAL_PARITY',
  fixtureOnly: true,
  canonicalAuthority: false,
  productionAdmission: false,
};

describe('ComparisonFixtureV1', () => {
  it('uses a stable domain-separated checksum independent of object key order', () => {
    const first = buildComparisonFixtureV1(base);
    const second = buildComparisonFixtureV1({ ...base, decodingConfig: { stream: false, maxTokens: 64, temperature: 0 } });
    expect(first.fixtureSha256).toBe(second.fixtureSha256);
    expect(first.fixtureSha256).toBe('8f40da34b85f75cdfbc97fc1aa49bcfcdb983b27238df2cf442a635526048cfa');
    expect(first.fixtureSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyComparisonFixtureV1(first)).toEqual(first);
  });

  it('binds revisions, prompt bytes, token IDs, masks, shape and decoding config', () => {
    const original = buildComparisonFixtureV1(base);
    for (const changed of [
      { ...base, sourceRevision: 'sha256:fixture-source-v2' },
      { ...base, promptUtf8Bytes: [...base.promptUtf8Bytes, 33] },
      { ...base, promptTokenIds: [101, 202, 304] },
      { ...base, attentionMask: [1, 1, 0] as const },
      { ...base, shape: [3] },
      { ...base, decodingConfig: { ...base.decodingConfig, temperature: 0.2 } },
    ]) expect(buildComparisonFixtureV1(changed).fixtureSha256).not.toBe(original.fixtureSha256);
  });

  it('rejects token-mask and model-tokenizer cardinality mismatches', () => {
    expect(() => buildComparisonFixtureV1({ ...base, attentionMask: [1, 1] })).toThrow('COMPARISON_FIXTURE_TOKEN_MASK_LENGTH_MISMATCH');
    expect(() => buildComparisonFixtureV1({
      ...base,
      modelRevisions: ['model:fixture-a-v1', 'model:fixture-b-v1'],
      tokenizerRevisions: ['tokenizer:fixture-a-v1'],
    })).toThrow('COMPARISON_FIXTURE_MODEL_TOKENIZER_COUNT_MISMATCH');
  });

  it('requires symbol-version identity to agree with the explicit identity kind', () => {
    expect(() => buildComparisonFixtureV1({ ...base, identityKind: 'SYMBOL' })).toThrow('COMPARISON_FIXTURE_SYMBOL_VERSION_IDENTITY_MISMATCH');
    expect(() => buildComparisonFixtureV1({ ...base, identityKind: 'SYMBOL', symbolVersionId: 'symbol-version:fixture-1' })).not.toThrow();
  });

  it('requires the declared prompt tensor shape to match token count', () => {
    expect(() => buildComparisonFixtureV1({ ...base, shape: [1, 4] })).toThrow('COMPARISON_FIXTURE_PROMPT_SHAPE_MISMATCH');
  });

  it('distinguishes cross-model quality comparison from same-model backend parity', () => {
    expect(() => buildComparisonFixtureV1({
      ...base,
      comparisonClass: 'CROSS_MODEL_QUALITY',
    })).toThrow('COMPARISON_FIXTURE_CROSS_MODEL_REQUIRES_TWO_MODELS');
    const crossModel = buildComparisonFixtureV1({
      ...base,
      comparisonClass: 'CROSS_MODEL_QUALITY',
      modelRevisions: ['model:fixture-a-v1', 'model:fixture-b-v1'],
      tokenizerRevisions: ['tokenizer:fixture-a-v1', 'tokenizer:fixture-b-v1'],
    });
    expect(crossModel.fixtureSha256).not.toBe(buildComparisonFixtureV1(base).fixtureSha256);
  });

  it('rejects tampering and never claims authority or admission', () => {
    const fixture = buildComparisonFixtureV1(base);
    expect(() => verifyComparisonFixtureV1({ ...fixture, promptTokenIds: [9, 9, 9] })).toThrow('COMPARISON_FIXTURE_CHECKSUM_MISMATCH');
    expect(fixture).toMatchObject({ fixtureOnly: true, canonicalAuthority: false, productionAdmission: false });
  });
});
