import {
  materializeXgboostSidecarFeatureProjectionV1,
} from './xgboost-sidecar-feature-projection-v1.js';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import { verifyServerFeatureBundleV1, type ServerFeatureBundleV1 } from '../features/server-feature-bundle-v1.js';
import { candidateFeatureSnapshotOrdinalMapBindingErrorV1 } from '../features/candidate-feature-snapshot-v1.js';
import { materializeXgboostFeatureProjectionV2, xgboostFeatureProjectionV2Schema } from './xgboost-feature-projection-v2.js';
import { xgboostSidecarFeatureSchemaRevision } from './xgboost-sidecar-feature-admission-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { xgboostSidecarFeatureProjectionV1Schema } from './xgboost-sidecar-feature-projection-v1.js';
import { candidateFeatureSnapshotIntegrityErrorV1 } from '../features/candidate-feature-snapshot-v1.js';
import {
  candidateFeatureSnapshotV1Schema,
  type CandidateFeatureSnapshotV1,
} from '../features/candidate-feature-snapshot-v1.js';

export type XgboostScoreRowV1 = Record<(typeof XGBOOST_SIDECAR_FEATURES)[number], number>;

/** Request-bound envelope for passing projected rows to the canonical executor. */
export interface BoundXgboostScoreRowsV1 {
  requestId: string;
  workspaceRevision: string;
  candidateSnapshotRevision: string;
  ordinalMapChecksum: string;
  snapshotChecksum: string;
  projectionRevision: string;
  candidates: Array<{ packetKey: string; sourceRef: string; sourceRevision: string; workspaceRevision: string }>;
  rows: XgboostScoreRowV1[];
  checksum: string;
}

export function verifyBoundXgboostScoreRowsV1(input: {
  bound: BoundXgboostScoreRowsV1;
  workspaceRevision: string;
  candidateSnapshotRevision: string;
  candidates: ReadonlyArray<{ packetKey?: string | null; sourceRef?: string | null; sourceRevision?: string | null; workspaceRevision?: string | null }>;
}): boolean {
  const { bound, candidates } = input;
  const { checksum, ...payload } = bound;
  if (!bound.requestId || !bound.snapshotChecksum || !bound.ordinalMapChecksum || !bound.projectionRevision ||
      bound.workspaceRevision !== input.workspaceRevision || bound.candidateSnapshotRevision !== input.candidateSnapshotRevision ||
      bound.rows.length !== candidates.length || bound.candidates.length !== candidates.length ||
      new Set(bound.candidates.map((c) => c.packetKey)).size !== candidates.length ||
      !checksum) return false;
  try {
    if (canonicalSha256V1(payload) !== checksum) return false;
  } catch {
    return false;
  }
  return candidates.every((c, i) => {
    const b = bound.candidates[i];
    const row = bound.rows[i];
    return !!b && !!row && !!c.packetKey && !!c.sourceRef && !!c.sourceRevision && !!c.workspaceRevision &&
      b.packetKey === c.packetKey && b.sourceRef === c.sourceRef && b.sourceRevision === c.sourceRevision &&
      b.workspaceRevision === c.workspaceRevision && c.workspaceRevision === input.workspaceRevision &&
      XGBOOST_SIDECAR_FEATURES.every((name) => Number.isFinite(row[name]));
  });
}

export function bindXgboostScoreRowsForBundleV1(input: Parameters<typeof buildXgboostScoreRowsForBundleV1>[0]):
  BoundXgboostScoreRowsV1 | null {
  const result = buildXgboostScoreRowsForBundleV1(input);
  if (result.status !== 'ADMITTED') return null;
  const payload = {
    requestId: input.requestId, workspaceRevision: input.workspaceRevision,
    candidateSnapshotRevision: input.bundle.candidateSnapshotRevision,
    ordinalMapChecksum: input.bundle.ordinalMapChecksum,
    snapshotChecksum: input.bundle.snapshot.snapshotChecksum,
    projectionRevision: result.projectionRevision,
    candidates: input.candidates.map((c) => ({
      packetKey: c.packetKey!, sourceRef: c.sourceRef!, sourceRevision: c.sourceRevision!, workspaceRevision: c.workspaceRevision!,
    })),
    rows: result.scoreRows,
  };
  return { ...payload, checksum: canonicalSha256V1(payload) };
}

/** Project only a sealed, request-bound snapshot matching the hydrated candidates. */
export function buildXgboostScoreRowsForBundleV1(input: {
  bundle: ServerFeatureBundleV1;
  manifest: unknown;
  requestId: string;
  workspaceRevision: string;
      candidates: ReadonlyArray<{
    packetKey: string | null | undefined;
    sourceRef: string | null | undefined;
    sourceRevision: string | null | undefined;
    workspaceRevision: string | null | undefined;
  }>;
}): XgboostScoreRowsResultV1 {
  const blocked = (reason: string): XgboostScoreRowsResultV1 => ({
    status: 'BLOCKED', scoreRows: null, reason: 'CANDIDATE_REJECTED',
    rejections: [{ packetKey: '', reason }],
  });
  try {
    verifyServerFeatureBundleV1(input.bundle);
    const bindingError = candidateFeatureSnapshotOrdinalMapBindingErrorV1({
      snapshot: input.bundle.snapshot, ordinalMap: input.bundle.ordinalMap,
    });
    if (bindingError) return blocked(bindingError);
    if (!input.requestId || input.bundle.requestId !== input.requestId ||
        !input.workspaceRevision || input.bundle.workspaceRevision !== input.workspaceRevision) {
      return blocked('BUNDLE_REQUEST_OR_WORKSPACE_MISMATCH');
    }
    const manifest = xgboostFeatureProjectionV2Schema.safeParse(input.manifest);
    if (!manifest.success || manifest.data.sourceFeatureRevision !== input.bundle.featureRevision ||
        manifest.data.modelAbiRevision !== xgboostSidecarFeatureSchemaRevision() ||
        JSON.stringify(manifest.data.targetFeatureNames) !== JSON.stringify(XGBOOST_SIDECAR_FEATURES)) {
      return blocked('BUNDLE_FEATURE_REVISION_MISMATCH');
    }
    const rows = [...input.bundle.snapshot.rows].sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);
    if (!rows.length || rows.length !== input.candidates.length) return blocked('BUNDLE_CANDIDATE_COUNT_MISMATCH');
    const byKey = new Map(rows.map((row, index) => [row.packetKey, { row, index }]));
    if (byKey.has(null) || byKey.size !== rows.length) return blocked('BUNDLE_PACKET_IDENTITY_INVALID');
    const seen = new Set<string>();
    const indices: number[] = [];
    for (const candidate of input.candidates) {
      const match = candidate.packetKey ? byKey.get(candidate.packetKey) : undefined;
      if (!match || !candidate.packetKey || seen.has(candidate.packetKey) ||
          !candidate.sourceRef || !candidate.sourceRevision || !candidate.workspaceRevision ||
          match.row.sourceRef !== candidate.sourceRef || match.row.sourceRevision !== candidate.sourceRevision ||
          match.row.workspaceRevision !== candidate.workspaceRevision ||
          candidate.workspaceRevision !== input.workspaceRevision) return blocked('BUNDLE_CANDIDATE_IDENTITY_MISMATCH');
      seen.add(candidate.packetKey);
      indices.push(match.index);
    }
    const projected = materializeXgboostFeatureProjectionV2({
      manifest: manifest.data, snapshot: input.bundle.snapshot, ordinalMap: input.bundle.ordinalMap,
    });
    if (projected.status !== 'ADMITTED') return blocked(projected.reason);
    return {
      status: 'ADMITTED', projectionRevision: projected.projectionRevision,
      scoreRows: indices.map((index) => Object.fromEntries(
        projected.featureNames.map((name, column) => [name, projected.rows[index]!.values[column]!]),
      ) as XgboostScoreRowV1),
    };
  } catch {
    return blocked('BUNDLE_INTEGRITY_INVALID');
  }
}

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
  const integrityError = candidateFeatureSnapshotIntegrityErrorV1(parsed);
  const manifest = xgboostSidecarFeatureProjectionV1Schema.safeParse(input.manifest);
  if (integrityError || !manifest.success || manifest.data.sourceFeatureRevision !== parsed.featureRevision) {
    return { status: 'BLOCKED', scoreRows: null, reason: 'CANDIDATE_REJECTED',
      rejections: [{ packetKey: '', reason: integrityError ?? 'SOURCE_FEATURE_REVISION_MISMATCH' }] };
  }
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
