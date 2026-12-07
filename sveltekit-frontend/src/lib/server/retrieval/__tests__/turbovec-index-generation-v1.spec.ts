import { describe, expect, it } from 'vitest';
import {
  assertEg2TurboVecGenerationCompatibilityV1,
  assertRevisionFenceV1,
  computeOrdinalMapChecksumV1,
  OrdinalMapGenerationV1,
  qualifyTurboVecHitV1,
  validateTurboVecGenerationConsistencyV1,
  type TurboVecIndexGenerationV1,
  type TurboVecOrdinalBindingV1,
} from '../turbovec-index-generation-v1.js';

const SHA_A = 'sha256:' + 'a'.repeat(64);
const SHA_B = 'sha256:' + 'b'.repeat(64);
const SHA_C = 'sha256:' + 'c'.repeat(64);

function makeBinding(ordinal: number): TurboVecOrdinalBindingV1 {
  return {
    candidateOrdinal: ordinal,
    executorId: 'turbovec-grpc-50062',
    canonicalChunkId: `chunk-${ordinal}`,
    sourceId: `src-${ordinal}`,
    symbolVersionId: null,
    packetKey: `packet:${String(ordinal).padStart(12, '0')}`,
    sourceRevision: SHA_A,
    sourceRef: `src/lib/file_${ordinal}.ts`,
    contentHash: SHA_B,
    inputSha256: SHA_C,
    projectionPointId: `qdrant-uuid-${ordinal}`,
  };
}

function makeGeneration(bindings: TurboVecOrdinalBindingV1[]): TurboVecIndexGenerationV1 {
  return {
    schema: 'atlas.turbovec-index-generation.v1',
    indexGenerationId: 'gen-2026-12-04-01',
    workspaceRevision: SHA_A,
    sourceManifestSha256: SHA_B,
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    representationRevision: 1,
    modelRevision: 'eg2-trt-epcontext',
    dimensions: 768,
    distanceMetric: 'Cosine',
    encodingRecipeId: 'eg2-512-v1',
    vectorCount: bindings.length,
    ordinalMapChecksum: computeOrdinalMapChecksumV1(bindings),
    vectorArtifactChecksum: SHA_C,
    projectionManifestChecksum: SHA_A,
    canonicalAuthority: false,
  };
}

describe('turbovec-index-generation-v1 (RF6 Pass 2-3)', () => {
  it('accepts consistent generation + ordinal bindings and qualifies valid hits', () => {
    const bindings = [makeBinding(0), makeBinding(1)];
    const gen = makeGeneration(bindings);
    expect(validateTurboVecGenerationConsistencyV1(gen, bindings)).toEqual({ ok: true, errors: [] });

    const byOrd = new Map(bindings.map((b) => [b.candidateOrdinal, b]));
    const res = qualifyTurboVecHitV1(
      {
        candidateOrdinal: 1,
        indexGenerationId: gen.indexGenerationId,
        ordinalMapChecksum: gen.ordinalMapChecksum,
        score: 0.91,
        rank: 1,
        identity: bindings[1],
      },
      gen,
      byOrd
    );
    expect(res.qualified).toBe(true);
    expect(res.binding?.canonicalChunkId).toBe('chunk-1');
  });

  it('rejects projection UUID promoted as canonicalChunkId and ordinal count mismatch', () => {
    const bad = { ...makeBinding(0), canonicalChunkId: 'qdrant-uuid-0', projectionPointId: 'qdrant-uuid-0' };
    const gen = makeGeneration([bad]);
    const check = validateTurboVecGenerationConsistencyV1({ ...gen, vectorCount: 2 }, [bad]);
    expect(check.ok).toBe(false);
    expect(check.errors).toContain('VECTOR_BINDING_COUNT_MISMATCH:2!=1');
    expect(check.errors).toContain('PROJECTION_ID_PROMOTED_TO_CANONICAL:qdrant-uuid-0');
  });

  it('rejects stale generation, forged identity, mismatched checksum, and non-finite scores', () => {
    const bindings = [makeBinding(0)];
    const gen = makeGeneration(bindings);
    const byOrd = new Map(bindings.map((b) => [b.candidateOrdinal, b]));

    expect(
      qualifyTurboVecHitV1(
        { candidateOrdinal: 0, indexGenerationId: 'stale-gen', ordinalMapChecksum: gen.ordinalMapChecksum, score: 0.9, rank: 1, identity: null },
        gen,
        byOrd
      ).reason
    ).toBe('STALE_OR_MISMATCHED_GENERATION');

    expect(
      qualifyTurboVecHitV1(
        { candidateOrdinal: 0, indexGenerationId: gen.indexGenerationId, ordinalMapChecksum: SHA_A, score: 0.9, rank: 1, identity: null },
        gen,
        byOrd
      ).reason
    ).toBe('ORDINAL_MAP_CHECKSUM_MISMATCH');

    expect(
      qualifyTurboVecHitV1(
        {
          candidateOrdinal: 0,
          indexGenerationId: gen.indexGenerationId,
          ordinalMapChecksum: gen.ordinalMapChecksum,
          score: 0.9,
          rank: 1,
          identity: { ...bindings[0], canonicalChunkId: 'forged-id' },
        },
        gen,
        byOrd
      ).reason
    ).toBe('FORGED_OR_CONFLICTING_IDENTITY');

    expect(
      qualifyTurboVecHitV1(
        { candidateOrdinal: 0, indexGenerationId: gen.indexGenerationId, ordinalMapChecksum: gen.ordinalMapChecksum, score: Number.NaN, rank: 1, identity: null },
        gen,
        byOrd
      ).reason
    ).toBe('NON_FINITE_SCORE');
  });

  it('enforces OrdinalMapGenerationV1 + RevisionFenceV1 gather, permutation, and candidate union', () => {
    const bindings = [makeBinding(0), makeBinding(1), makeBinding(2)];
    const gen = makeGeneration(bindings);
    const mapGen = new OrdinalMapGenerationV1(gen, bindings);

    expect(mapGen.entityToOrdinal('chunk-2')).toBe(2);
    expect(mapGen.ordinalToEntity(1)?.canonicalChunkId).toBe('chunk-1');
    expect(mapGen.checkedGather(Uint32Array.from([2, 0]), mapGen.fence).map((b) => b.canonicalChunkId)).toEqual([
      'chunk-2',
      'chunk-0',
    ]);
    expect(mapGen.candidateUnion([1], mapGen.fence, [0, 1])).toEqual(['chunk-0', 'chunk-1']);

    expect(() =>
      assertRevisionFenceV1(mapGen.fence, { ...mapGen.fence, indexGenerationId: 'stale-gen' })
    ).toThrow(/REVISION_FENCE_MISMATCH:indexGenerationId/);
    expect(mapGen.validatePermutation([0, 0]).error).toBe('DUPLICATE_PERMUTATION_ORDINAL:0');
    expect(() => mapGen.checkedGather([99], mapGen.fence)).toThrow(/OUT_OF_RANGE_ORDINAL:99/);
  });

  it('enforces EG2 TurboVec representation, MRL dimension, and modelRevision boundaries', () => {
    const bindings = [makeBinding(0)];
    const eg1Gen = { ...makeGeneration(bindings), representationId: 'semantic_768' };
    expect(() => assertEg2TurboVecGenerationCompatibilityV1(eg1Gen)).toThrow(/TURBOVEC_EG2_FAMILY_MISMATCH:semantic_768/);

    const eg2Gen = {
      ...eg1Gen,
      representationId: 'semantic_768_eg2_mrl_128',
      dimensions: 128,
      modelRevision: 'eg2-trt-epcontext@sha256:abc',
    };
    expect(() => assertEg2TurboVecGenerationCompatibilityV1(eg2Gen, { dimensions: 128, modelRevision: 'eg2-trt-epcontext@sha256:abc' })).not.toThrow();
    expect(() => assertEg2TurboVecGenerationCompatibilityV1(eg2Gen, { dimensions: 768 })).toThrow(/TURBOVEC_EG2_DIM_MISMATCH:128!=768/);
    expect(() => assertEg2TurboVecGenerationCompatibilityV1({ ...eg2Gen, modelRevision: 'embeddinggemma:latest' })).toThrow(/TURBOVEC_EG2_MODEL_REVISION_INVALID/);
  });
});
