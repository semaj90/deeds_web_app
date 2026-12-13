import {
  materializeXgboostSidecarFeatureProjectionV1,
} from './xgboost-sidecar-feature-projection-v1.js';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import {
  candidateFeatureSnapshotV1Schema,
  type CandidateFeatureSnapshotV1,
} from '../features/candidate-feature-snapshot-v1.js';

export type XgboostScoreRowV1 = Record<(typeof XGBOOST_SIDECAR_FEATURES)[number], number>;

export type XgboostScoreRowsResultV1 =
  | { status: 'ADMITTED'; scoreRows: XgboostScoreRowV1[]; projectionRevision: string }
  | {
      status: 'BLOCKED';
      scoreRows: null;
      reason: 'NO_PROJECTION_MANIFEST' | 'NO_CANDIDATES' | 'DUPLICATE_PACKET_KEY' | 'CANDIDATE_REJECTED';
      rejections: Array<{ packetKey: string; reason: string }>;
    };

/**
 * Producer for the `scoreRows` option of rerankCanonicalFeatureEnvelopes.
 * All-or-nothing and row-aligned with `candidates`: one rejected candidate blocks
 * the whole batch, so the scorer never sees imputed, zero-filled or reordered rows.
 * `sourceValues` must come from a qualified candidate feature snapshot; a missing
 * value stays missing (null/undefined) and is rejected by the projection.
 */
export function buildXgboostScoreRowsV1(input: {
  manifest: unknown | null | undefined;
  candidates: ReadonlyArray<{
    packetKey: string;
    sourceValues: Readonly<Record<string, number | null | undefined>>;
  }>;
}): XgboostScoreRowsResultV1 {
  const blocked = (
    reason: Extract<XgboostScoreRowsResultV1, { status: 'BLOCKED' }>['reason'],
    rejections: Array<{ packetKey: string; reason: string }> = [],
  ): XgboostScoreRowsResultV1 => ({ status: 'BLOCKED', scoreRows: null, reason, rejections });

  if (!input.manifest) return blocked('NO_PROJECTION_MANIFEST');
  if (input.candidates.length === 0) return blocked('NO_CANDIDATES');
  const keys = new Set(input.candidates.map((c) => c.packetKey));
  if (keys.size !== input.candidates.length) return blocked('DUPLICATE_PACKET_KEY');

  const rows: XgboostScoreRowV1[] = [];
  const rejections: Array<{ packetKey: string; reason: string }> = [];
  let projectionRevision = '';
  for (const candidate of input.candidates) {
    const projected = materializeXgboostSidecarFeatureProjectionV1({
      manifest: input.manifest,
      sourceValues: candidate.sourceValues,
    });
    if (projected.status === 'REJECTED') {
      rejections.push({ packetKey: candidate.packetKey, reason: projected.reason });
      continue;
    }
    projectionRevision = projected.projectionRevision;
    rows.push(projected.values as XgboostScoreRowV1);
  }
  if (rejections.length > 0) return blocked('CANDIDATE_REJECTED', rejections);
  return { status: 'ADMITTED', scoreRows: rows, projectionRevision };
}

/**
 * Bridge from a verified CandidateFeatureSnapshotV1 to buildXgboostScoreRowsV1.
 * Preserves every nullable snapshot score as null (no zero-filling) so any
 * missing feature blocks the batch unless an explicit admitted projection
 * manifest + server-side supplement supplies all required mapped fields.
 */
export function buildXgboostScoreRowsFromSnapshotV1(input: {
  manifest: unknown | null | undefined;
  snapshot: CandidateFeatureSnapshotV1;
  supplementsByPacketKey?: Readonly<Record<string, Readonly<Record<string, number | null | undefined>>>>;
}): XgboostScoreRowsResultV1 {
  const parsed = candidateFeatureSnapshotV1Schema.parse(input.snapshot);
  const candidates = [...parsed.rows]
    .sort((a, b) => a.candidateOrdinal - b.candidateOrdinal)
    .map((row) => {
      const key = row.packetKey ?? row.canonicalId;
      const supplement = input.supplementsByPacketKey?.[key] ?? {};
      return {
        packetKey: key,
        sourceValues: {
          ...supplement,
          semanticRelevance: row.semanticRelevance,
          lexicalRelevance: row.lexicalRelevance,
          astAffinity: row.astAffinity,
          graphAuthority: row.graphAuthority,
          personalizedPageRank: row.personalizedPageRank,
          communityAffinity: row.communityAffinity,
          manifold4OrientationSimilarity: row.manifold4OrientationSimilarity,
          crossEncoderRawScore: row.crossEncoderRawScore,
          crossEncoderCalibratedScore: row.crossEncoderCalibratedScore,
          domainAffinity: row.domainAffinity,
          executionUtility: row.executionUtility,
          memoryUtility: row.memoryUtility,
        },
      };
    });
  return buildXgboostScoreRowsV1({ manifest: input.manifest, candidates });
}
