import { createHash } from 'node:crypto';
import { z } from 'zod';

const SHA256_PREFIXED_RE = /^sha256:[0-9a-f]{64}$/i;

export const TurboVecIndexGenerationV1Schema = z.object({
  schema: z.literal('atlas.turbovec-index-generation.v1'),
  indexGenerationId: z.string().min(1),
  workspaceRevision: z.string().min(1),
  sourceManifestSha256: z.string().regex(SHA256_PREFIXED_RE),
  representationId: z.string().min(1),
  representationRevision: z.number().int().positive(),
  modelRevision: z.string().min(1),
  dimensions: z.number().int().positive(),
  distanceMetric: z.enum(['Cosine', 'Dot', 'Euclid']),
  encodingRecipeId: z.string().min(1),
  vectorCount: z.number().int().nonnegative(),
  ordinalMapChecksum: z.string().regex(SHA256_PREFIXED_RE),
  vectorArtifactChecksum: z.string().regex(SHA256_PREFIXED_RE).nullable(),
  projectionManifestChecksum: z.string().regex(SHA256_PREFIXED_RE),
  canonicalAuthority: z.literal(false),
});
export type TurboVecIndexGenerationV1 = z.infer<typeof TurboVecIndexGenerationV1Schema>;

export const TurboVecOrdinalBindingV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  executorId: z.string().min(1),
  canonicalChunkId: z.string().min(1),
  sourceId: z.string().min(1),
  symbolVersionId: z.string().min(1).nullable(),
  packetKey: z.string().min(1).nullable(),
  sourceRevision: z.string().min(1),
  sourceRef: z.string().min(1),
  contentHash: z.string().min(1),
  inputSha256: z.string().min(1),
  projectionPointId: z.string().min(1).nullable(),
});
export type TurboVecOrdinalBindingV1 = z.infer<typeof TurboVecOrdinalBindingV1Schema>;

export interface TurboVecQualifiedHitV1 {
  candidateOrdinal: number;
  indexGenerationId: string;
  ordinalMapChecksum: string;
  score: number;
  rank: number;
  identity: TurboVecOrdinalBindingV1 | null;
}

export function computeOrdinalMapChecksumV1(bindings: readonly TurboVecOrdinalBindingV1[]): string {
  const ordered = [...bindings]
    .sort((a, b) => a.candidateOrdinal - b.candidateOrdinal)
    .map((b) => ({
      o: b.candidateOrdinal,
      c: b.canonicalChunkId,
      s: b.sourceRevision,
      i: b.inputSha256,
    }));
  const digest = createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  return `sha256:${digest}`;
}

export function validateTurboVecGenerationConsistencyV1(
  generation: TurboVecIndexGenerationV1,
  bindings: readonly TurboVecOrdinalBindingV1[]
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const parsedGen = TurboVecIndexGenerationV1Schema.safeParse(generation);
  if (!parsedGen.success) {
    return { ok: false, errors: ['INVALID_GENERATION_DESCRIPTOR'] };
  }
  if (bindings.length !== generation.vectorCount) {
    errors.push(`VECTOR_BINDING_COUNT_MISMATCH:${generation.vectorCount}!=${bindings.length}`);
  }
  const seenOrdinals = new Set<number>();
  const seenChunks = new Set<string>();
  for (const b of bindings) {
    const parsedB = TurboVecOrdinalBindingV1Schema.safeParse(b);
    if (!parsedB.success) {
      errors.push(`INVALID_BINDING_AT_ORDINAL:${b?.candidateOrdinal}`);
      continue;
    }
    if (seenOrdinals.has(b.candidateOrdinal)) {
      errors.push(`DUPLICATE_ORDINAL:${b.candidateOrdinal}`);
    }
    seenOrdinals.add(b.candidateOrdinal);
    if (seenChunks.has(b.canonicalChunkId)) {
      errors.push(`DUPLICATE_CANONICAL_CHUNK:${b.canonicalChunkId}`);
    }
    seenChunks.add(b.canonicalChunkId);
    if (b.projectionPointId && b.canonicalChunkId === b.projectionPointId) {
      errors.push(`PROJECTION_ID_PROMOTED_TO_CANONICAL:${b.canonicalChunkId}`);
    }
  }
  const actualChecksum = computeOrdinalMapChecksumV1(bindings);
  if (actualChecksum !== generation.ordinalMapChecksum) {
    errors.push('ORDINAL_MAP_CHECKSUM_MISMATCH');
  }
  return { ok: errors.length === 0, errors };
}

export function qualifyTurboVecHitV1(
  hit: TurboVecQualifiedHitV1,
  expectedGeneration: TurboVecIndexGenerationV1,
  bindingByOrdinal: ReadonlyMap<number, TurboVecOrdinalBindingV1>
): { qualified: boolean; reason: string | null; binding: TurboVecOrdinalBindingV1 | null } {
  if (!Number.isFinite(hit.score)) {
    return { qualified: false, reason: 'NON_FINITE_SCORE', binding: null };
  }
  if (hit.indexGenerationId !== expectedGeneration.indexGenerationId) {
    return { qualified: false, reason: 'STALE_OR_MISMATCHED_GENERATION', binding: null };
  }
  if (hit.ordinalMapChecksum !== expectedGeneration.ordinalMapChecksum) {
    return { qualified: false, reason: 'ORDINAL_MAP_CHECKSUM_MISMATCH', binding: null };
  }
  const binding = bindingByOrdinal.get(hit.candidateOrdinal) ?? null;
  if (!binding) {
    return { qualified: false, reason: 'UNBOUND_ORDINAL', binding: null };
  }
  if (
    hit.identity &&
    (hit.identity.canonicalChunkId !== binding.canonicalChunkId ||
      hit.identity.sourceRevision !== binding.sourceRevision)
  ) {
    return { qualified: false, reason: 'FORGED_OR_CONFLICTING_IDENTITY', binding: null };
  }
  return { qualified: true, reason: null, binding };
}

export interface RevisionFenceV1 {
  workspaceRevision: string;
  sourceRevision: string;
  representationId: string;
  representationRevision: number;
  indexGenerationId: string;
  ordinalMapChecksum: string;
}

export function assertRevisionFenceV1(expected: RevisionFenceV1, actual: RevisionFenceV1): void {
  if (actual.workspaceRevision !== expected.workspaceRevision) {
    throw new Error('REVISION_FENCE_MISMATCH:workspaceRevision');
  }
  if (actual.sourceRevision !== expected.sourceRevision) {
    throw new Error('REVISION_FENCE_MISMATCH:sourceRevision');
  }
  if (actual.representationId !== expected.representationId || actual.representationRevision !== expected.representationRevision) {
    throw new Error('REVISION_FENCE_MISMATCH:representation');
  }
  if (actual.indexGenerationId !== expected.indexGenerationId) {
    throw new Error('REVISION_FENCE_MISMATCH:indexGenerationId');
  }
  if (actual.ordinalMapChecksum !== expected.ordinalMapChecksum) {
    throw new Error('REVISION_FENCE_MISMATCH:ordinalMapChecksum');
  }
}

export class OrdinalMapGenerationV1 {
  readonly generation: TurboVecIndexGenerationV1;
  readonly fence: RevisionFenceV1;
  readonly byOrdinal: ReadonlyMap<number, TurboVecOrdinalBindingV1>;
  readonly byChunkId: ReadonlyMap<string, number>;

  constructor(generation: TurboVecIndexGenerationV1, bindings: readonly TurboVecOrdinalBindingV1[]) {
    const check = validateTurboVecGenerationConsistencyV1(generation, bindings);
    if (!check.ok) {
      throw new Error(`ORDINAL_MAP_GENERATION_INVALID:${check.errors.join(',')}`);
    }
    this.generation = generation;
    this.fence = {
      workspaceRevision: generation.workspaceRevision,
      sourceRevision: bindings[0]?.sourceRevision ?? generation.workspaceRevision,
      representationId: generation.representationId,
      representationRevision: generation.representationRevision,
      indexGenerationId: generation.indexGenerationId,
      ordinalMapChecksum: generation.ordinalMapChecksum,
    };
    const ordMap = new Map<number, TurboVecOrdinalBindingV1>();
    const chunkMap = new Map<string, number>();
    for (const b of bindings) {
      ordMap.set(b.candidateOrdinal, b);
      chunkMap.set(b.canonicalChunkId, b.candidateOrdinal);
    }
    this.byOrdinal = ordMap;
    this.byChunkId = chunkMap;
  }

  ordinalToEntity(ordinal: number): TurboVecOrdinalBindingV1 | null {
    return this.byOrdinal.get(ordinal) ?? null;
  }

  entityToOrdinal(canonicalChunkId: string): number | null {
    return this.byChunkId.get(canonicalChunkId) ?? null;
  }

  validatePermutation(ordinals: ArrayLike<number>): { ok: boolean; error: string | null } {
    if (ordinals.length > this.generation.vectorCount) {
      return { ok: false, error: 'PERMUTATION_EXCEEDS_VECTOR_COUNT' };
    }
    const seen = new Set<number>();
    for (let i = 0; i < ordinals.length; i++) {
      const ord = ordinals[i];
      if (!Number.isInteger(ord) || !this.byOrdinal.has(ord)) {
        return { ok: false, error: `OUT_OF_RANGE_ORDINAL:${ord}` };
      }
      if (seen.has(ord)) {
        return { ok: false, error: `DUPLICATE_PERMUTATION_ORDINAL:${ord}` };
      }
      seen.add(ord);
    }
    return { ok: true, error: null };
  }

  checkedGather(ordinals: ArrayLike<number>, fence: RevisionFenceV1): TurboVecOrdinalBindingV1[] {
    assertRevisionFenceV1(this.fence, fence);
    const perm = this.validatePermutation(ordinals);
    if (!perm.ok) {
      throw new Error(`CHECKED_GATHER_FAILED:${perm.error}`);
    }
    const out: TurboVecOrdinalBindingV1[] = [];
    for (let i = 0; i < ordinals.length; i++) {
      out.push(this.byOrdinal.get(ordinals[i])!);
    }
    return out;
  }

  candidateUnion(otherOrdinals: ArrayLike<number>, otherFence: RevisionFenceV1, localOrdinals: ArrayLike<number>): string[] {
    assertRevisionFenceV1(this.fence, otherFence);
    const merged = new Set<string>();
    for (const b of this.checkedGather(localOrdinals, this.fence)) merged.add(b.canonicalChunkId);
    for (const b of this.checkedGather(otherOrdinals, otherFence)) merged.add(b.canonicalChunkId);
    return [...merged];
  }
}

export const EG2_TURBOVEC_REPRESENTATION_IDS = [
  'semantic_768_eg2_trt_rtx_v1',
  'semantic_768_eg2_mrl_512',
  'semantic_768_eg2_mrl_256',
  'semantic_768_eg2_mrl_128',
  'embeddinggemma2-q8-challenger',
] as const;

export const EG2_TURBOVEC_MRL_DIMS = [768, 512, 256, 128] as const;

/**
 * Fails closed if a TurboVec generation mixes EG1 (semantic_768 / legacy_384) or mismatched
 * MRL dimensions / modelRevision with an EG2 query or projection lane.
 */
export function assertEg2TurboVecGenerationCompatibilityV1(
  generation: TurboVecIndexGenerationV1,
  expected: { dimensions?: number; modelRevision?: string } = {}
): void {
  if (!(EG2_TURBOVEC_REPRESENTATION_IDS as readonly string[]).includes(generation.representationId)) {
    throw new Error(`TURBOVEC_EG2_FAMILY_MISMATCH:${generation.representationId}`);
  }
  if (!(EG2_TURBOVEC_MRL_DIMS as readonly number[]).includes(generation.dimensions)) {
    throw new Error(`TURBOVEC_EG2_DIM_UNSUPPORTED:${generation.dimensions}`);
  }
  if (expected.dimensions !== undefined && generation.dimensions !== expected.dimensions) {
    throw new Error(`TURBOVEC_EG2_DIM_MISMATCH:${generation.dimensions}!=${expected.dimensions}`);
  }
  const rev = generation.modelRevision.toLowerCase();
  if (!rev.includes('eg2') && !rev.includes('embeddinggemma-2') && !rev.includes('embeddinggemma2')) {
    throw new Error(`TURBOVEC_EG2_MODEL_REVISION_INVALID:${generation.modelRevision}`);
  }
  if (expected.modelRevision !== undefined && generation.modelRevision !== expected.modelRevision) {
    throw new Error(`TURBOVEC_EG2_MODEL_REVISION_MISMATCH:${generation.modelRevision}!=${expected.modelRevision}`);
  }
}
