/**
 * Modular, lane-parameterized ATLASBIT Feature-Dictionary & Jaccard/Hamming Lane (v1).
 *
 * Connects the existing 64-byte-aligned bitset engine (`aligned-bitset-blob-v1.ts`) to
 * versioned OBO/AST feature dictionaries for bounded structural retrieval scoring.
 * Never invents canonical identity or writes to datastores (`authority: 'PROPOSAL_ONLY'`).
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  bitwiseAnd,
  bitwiseOr,
  createAlignedBitsetBlob,
  jaccardSimilarity,
  popcount,
  setBit,
  toPostgresBytea,
  type AlignedBitsetBlobV1,
} from '../tensors/aligned-bitset-blob-v1.js';

export const ATLASBIT_FEATURE_DICTIONARY_SCHEMA_V1 = 'atlas.feature-dictionary.v1' as const;
export const ATLASBIT_LANE_RESULT_SCHEMA_V1 = 'atlas.atlasbit-lane-result.v1' as const;

export const AtlasBitMetricSchema = z.enum(['jaccard', 'hamming']);
export type AtlasBitMetricV1 = z.infer<typeof AtlasBitMetricSchema>;

export const VersionedFeatureDictionaryV1Schema = z.object({
  schema: z.literal(ATLASBIT_FEATURE_DICTIONARY_SCHEMA_V1),
  dictionaryId: z.string().min(1),
  revision: z.string().min(1),
  bitCount: z.number().int().positive(),
  features: z.array(z.string().min(1)).min(1),
  dictionaryChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  canonicalAuthority: z.literal(false),
}).strict();

export type VersionedFeatureDictionaryV1 = z.infer<typeof VersionedFeatureDictionaryV1Schema>;

export interface CompiledFeatureDictionaryV1 extends VersionedFeatureDictionaryV1 {
  readonly indexByFeature: ReadonlyMap<string, number>;
}

export interface EncodedFeatureMaskV1 {
  readonly dictionaryChecksum: string;
  readonly blob: AlignedBitsetBlobV1;
  readonly bytea: Buffer;
  readonly activeBitCount: number;
  readonly unknownFeatures: readonly string[];
}

export interface AtlasBitCandidateInputV1 {
  readonly candidateId: string;
  readonly features?: readonly string[];
  readonly blob?: AlignedBitsetBlobV1;
}

export interface AtlasBitScoredHitV1 {
  readonly candidateId: string;
  readonly score: number;
  readonly jaccardSimilarity: number;
  readonly jaccardDistance: number;
  readonly hammingDistance: number;
  readonly intersectionCount: number;
  readonly unionCount: number;
}

export interface AtlasBitLaneRequestV1 {
  readonly laneId: string;
  readonly metric: AtlasBitMetricV1;
  readonly dictionary: CompiledFeatureDictionaryV1;
  readonly queryFeatures: readonly string[];
  readonly candidates: readonly AtlasBitCandidateInputV1[];
  readonly minScore?: number;
  readonly topK?: number;
}

export interface AtlasBitLaneResultV1 {
  readonly schema: typeof ATLASBIT_LANE_RESULT_SCHEMA_V1;
  readonly laneId: string;
  readonly metric: AtlasBitMetricV1;
  readonly dictionaryId: string;
  readonly dictionaryRevision: string;
  readonly dictionaryChecksum: string;
  readonly authority: 'PROPOSAL_ONLY';
  readonly canonicalAuthority: false;
  readonly writesPerformed: false;
  readonly queryActiveBitCount: number;
  readonly unknownQueryFeatures: readonly string[];
  readonly evaluatedCandidates: number;
  readonly hits: readonly AtlasBitScoredHitV1[];
}

export function buildVersionedFeatureDictionaryV1(input: {
  dictionaryId: string;
  revision: string;
  features: readonly string[];
}): CompiledFeatureDictionaryV1 {
  if (!input.dictionaryId.trim()) throw new Error('ATLASBIT_DICTIONARY_ID_REQUIRED');
  if (!input.revision.trim()) throw new Error('ATLASBIT_DICTIONARY_REVISION_REQUIRED');
  if (!input.features.length) throw new Error('ATLASBIT_DICTIONARY_FEATURES_REQUIRED');

  const indexByFeature = new Map<string, number>();
  const ordered: string[] = [];
  for (const raw of input.features) {
    const feat = raw.trim();
    if (!feat) throw new Error('ATLASBIT_DICTIONARY_EMPTY_FEATURE');
    if (indexByFeature.has(feat)) throw new Error(`ATLASBIT_DICTIONARY_DUPLICATE_FEATURE:${feat}`);
    indexByFeature.set(feat, ordered.length);
    ordered.push(feat);
  }

  const canonical = JSON.stringify({
    schema: ATLASBIT_FEATURE_DICTIONARY_SCHEMA_V1,
    dictionaryId: input.dictionaryId,
    revision: input.revision,
    features: ordered,
  });
  const dictionaryChecksum = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;

  const validated = VersionedFeatureDictionaryV1Schema.parse({
    schema: ATLASBIT_FEATURE_DICTIONARY_SCHEMA_V1,
    dictionaryId: input.dictionaryId,
    revision: input.revision,
    bitCount: ordered.length,
    features: ordered,
    dictionaryChecksum,
    canonicalAuthority: false,
  });

  return Object.freeze({
    ...validated,
    indexByFeature,
  });
}

export function encodeFeatureMaskToAlignedBitsetV1(
  dictionary: CompiledFeatureDictionaryV1,
  activeFeatures: readonly string[],
): EncodedFeatureMaskV1 {
  const blob = createAlignedBitsetBlob(dictionary.bitCount);
  const unknownFeatures: string[] = [];
  const seen = new Set<number>();

  for (const raw of activeFeatures) {
    const feat = raw.trim();
    const idx = dictionary.indexByFeature.get(feat);
    if (idx === undefined) {
      unknownFeatures.push(feat);
      continue;
    }
    if (!seen.has(idx)) {
      setBit(blob, idx);
      seen.add(idx);
    }
  }

  return {
    dictionaryChecksum: dictionary.dictionaryChecksum,
    blob,
    bytea: toPostgresBytea(blob),
    activeBitCount: seen.size,
    unknownFeatures,
  };
}

export function hammingDistanceAlignedBitsetV1(a: AlignedBitsetBlobV1, b: AlignedBitsetBlobV1): number {
  if (a.bitCount !== b.bitCount) {
    throw new Error(`ATLASBIT_BITCOUNT_MISMATCH:${a.bitCount}!==${b.bitCount}`);
  }
  const inter = popcount(bitwiseAnd(a, b));
  const uni = popcount(bitwiseOr(a, b));
  return uni - inter;
}

export function scoreAtlasBitLaneV1(request: AtlasBitLaneRequestV1): AtlasBitLaneResultV1 {
  const metric = AtlasBitMetricSchema.parse(request.metric);
  const topK = Math.max(1, request.topK ?? 20);
  const minScore = request.minScore ?? 0;

  const encodedQuery = encodeFeatureMaskToAlignedBitsetV1(request.dictionary, request.queryFeatures);
  const scored: AtlasBitScoredHitV1[] = [];

  for (const cand of request.candidates) {
    const candBlob = cand.blob
      ?? encodeFeatureMaskToAlignedBitsetV1(request.dictionary, cand.features ?? []).blob;
    if (candBlob.bitCount !== request.dictionary.bitCount) {
      throw new Error(`ATLASBIT_CANDIDATE_BITCOUNT_MISMATCH:${cand.candidateId}`);
    }

    const intersectionCount = popcount(bitwiseAnd(encodedQuery.blob, candBlob));
    const unionCount = popcount(bitwiseOr(encodedQuery.blob, candBlob));
    const hammingDistance = unionCount - intersectionCount;
    const jaccardSim = unionCount === 0 ? 0 : jaccardSimilarity(encodedQuery.blob, candBlob);
    const jaccardDist = Number((1 - jaccardSim).toFixed(6));
    const normalizedHammingSim = 1 - hammingDistance / request.dictionary.bitCount;
    const score = metric === 'jaccard'
      ? Number(jaccardSim.toFixed(6))
      : Number(normalizedHammingSim.toFixed(6));

    if (score >= minScore) {
      scored.push({
        candidateId: cand.candidateId,
        score,
        jaccardSimilarity: Number(jaccardSim.toFixed(6)),
        jaccardDistance: jaccardDist,
        hammingDistance,
        intersectionCount,
        unionCount,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.hammingDistance - b.hammingDistance || a.candidateId.localeCompare(b.candidateId));

  return {
    schema: ATLASBIT_LANE_RESULT_SCHEMA_V1,
    laneId: request.laneId,
    metric,
    dictionaryId: request.dictionary.dictionaryId,
    dictionaryRevision: request.dictionary.revision,
    dictionaryChecksum: request.dictionary.dictionaryChecksum,
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    queryActiveBitCount: encodedQuery.activeBitCount,
    unknownQueryFeatures: encodedQuery.unknownFeatures,
    evaluatedCandidates: request.candidates.length,
    hits: scored.slice(0, topK),
  };
}
