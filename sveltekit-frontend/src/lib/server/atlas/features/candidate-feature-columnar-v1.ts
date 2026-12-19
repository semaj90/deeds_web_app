import { createHash } from 'node:crypto';
import { z } from 'zod';

import {
  candidateFeatureSnapshotIntegrityErrorV1,
  candidateFeatureSnapshotV1Schema,
  materializeCandidateFeatureSnapshot,
  type CandidateFeatureSnapshotV1,
} from './candidate-feature-snapshot-v1.js';
import {
  candidateOrdinalMapV1Schema,
  type CandidateOrdinalMapV1,
} from './canonical-candidate-v1.js';

export const CANDIDATE_FEATURE_COLUMNAR_SCHEMA = 'atlas.candidate-feature-columnar.v1' as const;

export const CANDIDATE_SCALAR_FEATURES = Object.freeze([
  'semanticRelevance',
  'lexicalRelevance',
  'astAffinity',
  'graphAuthority',
  'personalizedPageRank',
  'communityAffinity',
  'manifold4OrientationSimilarity',
  'crossEncoderRawScore',
  'crossEncoderCalibratedScore',
  'domainAffinity',
  'executionUtility',
  'memoryUtility',
] as const);

export const CANDIDATE_LANE_BITS = Object.freeze({
  semantic: 1 << 0,
  lexical: 1 << 1,
  ast: 1 << 2,
  graph: 1 << 3,
  manifold4: 1 << 4,
  cross_encoder: 1 << 5,
  domain: 1 << 6,
  execution: 1 << 7,
  memory: 1 << 8,
} as const);

export type CandidateScalarFeatureName = typeof CANDIDATE_SCALAR_FEATURES[number];

/** Coverage is measured from the presence mask, including measured zero values. */
export function assessCandidateFeatureCoverageV1(columnar: CandidateFeatureColumnarV1, minimum = 0.8) {
  const checked = candidateFeatureColumnarV1Schema.parse(columnar);
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > 1 ||
      checked.featurePresence.length !== checked.rowCount * checked.featureCount ||
      checked.featureValues.length !== checked.featurePresence.length)
    throw new Error('FEATURE_COVERAGE_INPUT_INVALID');
  if (sha256(Uint8Array.from(checked.featurePresence)) !== checked.featurePresenceChecksum ||
      sha256(encodeF32LE(checked.featureValues)) !== checked.featureValuesChecksum ||
      sha256(encodeU32LE(checked.candidateOrdinals)) !== checked.candidateOrdinalsChecksum ||
      sha256(JSON.stringify(checked.candidateOrdinals.map((candidateOrdinal, i) => ({
        candidateOrdinal, canonicalId: checked.canonicalIds[i], packetKey: checked.packetKeys[i],
        treeNodeId: checked.treeNodeIds[i], symbolVersionId: checked.symbolVersionIds[i],
        sourceRevision: checked.sourceRevisions[i], graphRevision: checked.graphRevisions[i],
        semanticRevision: checked.semanticRevisions[i], degradedIdentity: checked.degradedIdentity[i] === 1,
      })))) !== checked.rowIdentityChecksum ||
      sha256(JSON.stringify({ candidateSnapshotRevision: checked.candidateSnapshotRevision,
        ordinalMapChecksum: checked.ordinalMapChecksum, featureSnapshotChecksum: checked.featureSnapshotChecksum,
        candidateOrdinalsChecksum: checked.candidateOrdinalsChecksum, featureValuesChecksum: checked.featureValuesChecksum,
        featurePresenceChecksum: checked.featurePresenceChecksum, rowIdentityChecksum: checked.rowIdentityChecksum,
        featureNames: checked.featureNames })) !== checked.columnarChecksum)
    throw new Error('FEATURE_COVERAGE_CHECKSUM_MISMATCH');
  if (checked.candidateOrdinals.some((ordinal, i) => ordinal !== i) ||
      new Set(checked.canonicalIds).size !== checked.rowCount ||
      checked.featureValues.some((value, i) => !Number.isFinite(Math.fround(value)) || (!checked.featurePresence[i] && value !== 0)))
    throw new Error('FEATURE_COVERAGE_INPUT_INVALID');
  const rows = checked.candidateOrdinals.map((ordinal, i) => {
    const offset = i * checked.featureCount;
    const present = checked.featurePresence.slice(offset, offset + checked.featureCount).reduce<number>((a, b) => a + b, 0);
    const coverage = present / checked.featureCount;
    return { ordinal, present, coverage, eligible: coverage >= minimum };
  });
  if (rows.length !== checked.rowCount) throw new Error('FEATURE_COVERAGE_INPUT_INVALID');
  return { minimum, rows, eligible: rows.length > 0 && rows.every((row) => row.eligible) };
}

export const CANDIDATE_FEATURE_NULL_DISPOSITION_SCHEMA = 'atlas.candidate-feature-null-disposition.v1' as const;
const nullCauseSchema = z.enum([
  'PRODUCER_ABSENT', 'SOURCE_NULL', 'EXACT_JOIN_FAILED', 'REVISION_STALE', 'NOT_APPLICABLE', 'CAUSE_UNATTRIBUTED',
]);
const featureDispositionSchema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  canonicalId: z.string().min(1),
  featureName: z.enum(CANDIDATE_SCALAR_FEATURES),
  disposition: z.enum(['OBSERVED_ZERO', 'OBSERVED_VALUE', 'NULL']),
  value: z.number().finite().nullable(),
  nullCause: nullCauseSchema.nullable(),
}).strict();
export const candidateFeatureNullDispositionV1Schema = z.object({
  schema: z.literal(CANDIDATE_FEATURE_NULL_DISPOSITION_SCHEMA),
  candidateSnapshotRevision: z.string().min(1),
  ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  featureSnapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceRevision: z.string().min(1),
  featureRevision: z.string().min(1),
  candidateDenominator: z.number().int().nonnegative(),
  featureDenominator: z.number().int().nonnegative(),
  rows: z.array(featureDispositionSchema),
  features: z.array(z.object({
    featureName: z.enum(CANDIDATE_SCALAR_FEATURES),
    candidateDenominator: z.number().int().nonnegative(),
    observedValueCount: z.number().int().nonnegative(),
    observedZeroCount: z.number().int().nonnegative(),
    nullCount: z.number().int().nonnegative(),
    nullCauseCounts: z.record(nullCauseSchema, z.number().int().nonnegative()),
  }).strict()).length(CANDIDATE_SCALAR_FEATURES.length),
  dispositionChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  identityAuthority: z.literal(false),
  writesPerformed: z.literal(false),
  producerRevision: z.string().min(1),
}).strict();
export type CandidateFeatureNullDispositionV1 = z.infer<typeof candidateFeatureNullDispositionV1Schema>;

const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.string().min(1);
const scalarFeatureNameSchema = z.enum(CANDIDATE_SCALAR_FEATURES);

export const candidateFeatureColumnarV1Schema = z.object({
  schema: z.literal(CANDIDATE_FEATURE_COLUMNAR_SCHEMA),
  candidateSnapshotRevision: revision,
  ordinalMapChecksum: checksum,
  featureSnapshotChecksum: checksum,
  workspaceRevision: revision,
  featureRevision: revision,
  rowCount: z.number().int().nonnegative(),
  featureCount: z.literal(CANDIDATE_SCALAR_FEATURES.length),
  candidateOrdinals: z.array(z.number().int().nonnegative()),
  canonicalIds: z.array(z.string().min(1)),
  packetKeys: z.array(z.string().min(1).nullable()),
  treeNodeIds: z.array(z.string().min(1).nullable()),
  symbolVersionIds: z.array(z.string().min(1).nullable()),
  sourceRevisions: z.array(z.string().min(1)),
  graphRevisions: z.array(z.string().min(1).nullable()),
  semanticRevisions: z.array(z.string().min(1).nullable()),
  degradedIdentity: z.array(z.union([z.literal(0), z.literal(1)])),
  laneMaskU16: z.array(z.number().int().min(0).max(0xffff)),
  featureNames: z.array(scalarFeatureNameSchema).length(CANDIDATE_SCALAR_FEATURES.length),
  featureValues: z.array(z.number().finite()),
  featurePresence: z.array(z.union([z.literal(0), z.literal(1)])),
  candidateOrdinalsChecksum: checksum,
  featureValuesChecksum: checksum,
  featurePresenceChecksum: checksum,
  rowIdentityChecksum: checksum,
  columnarChecksum: checksum,
  byteOrder: z.literal('little-endian'),
  featureDtype: z.literal('float32'),
  presenceDtype: z.literal('uint8'),
  ordinalDtype: z.literal('uint32'),
  laneMaskDtype: z.literal('uint16'),
  logicalRowsOnly: z.literal(true),
  identityAuthority: z.literal(false),
  canonicalOwnerChanged: z.literal(false),
  producerRevision: revision,
}).strict().superRefine((value, ctx) => {
  if (JSON.stringify(value.featureNames) !== JSON.stringify(CANDIDATE_SCALAR_FEATURES)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['featureNames'],
      message: 'CANDIDATE_FEATURE_COLUMN_ORDER_MISMATCH',
    });
  }
  const rowColumns = [
    value.candidateOrdinals,
    value.canonicalIds,
    value.packetKeys,
    value.treeNodeIds,
    value.symbolVersionIds,
    value.sourceRevisions,
    value.graphRevisions,
    value.semanticRevisions,
    value.degradedIdentity,
    value.laneMaskU16,
  ];
  if (rowColumns.some((column) => column.length !== value.rowCount)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['rowCount'],
      message: 'CANDIDATE_FEATURE_COLUMNAR_ROW_COLUMN_LENGTH_MISMATCH',
    });
  }
  const cells = value.rowCount * value.featureCount;
  if (value.featureValues.length !== cells || value.featurePresence.length !== cells) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['featureValues'],
      message: 'CANDIDATE_FEATURE_COLUMNAR_CELL_COUNT_MISMATCH',
    });
  }
});

export type CandidateFeatureColumnarV1 = z.infer<typeof candidateFeatureColumnarV1Schema>;

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Derives observed-zero/value/null counts on a snapshot that has been rebound to
 * the supplied ordinal map. Null causes are caller evidence; absent causes stay
 * explicitly unattributed instead of being guessed from lane masks or values.
 */
export function deriveCandidateFeatureNullDispositionV1(input: {
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  snapshot: z.input<typeof candidateFeatureSnapshotV1Schema>;
  nullCausesByOrdinalFeature?: Readonly<Record<string,
    'PRODUCER_ABSENT' | 'SOURCE_NULL' | 'EXACT_JOIN_FAILED' | 'REVISION_STALE' | 'NOT_APPLICABLE' | 'CAUSE_UNATTRIBUTED'>>;
  producerRevision: string;
}): CandidateFeatureNullDispositionV1 {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  const snapshot = candidateFeatureSnapshotV1Schema.parse(input.snapshot);
  const integrityError = candidateFeatureSnapshotIntegrityErrorV1(snapshot);
  if (integrityError) throw new Error(`FEATURE_NULL_REPORT_SNAPSHOT_INVALID:${integrityError}`);
  if (snapshot.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision
    || snapshot.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum
    || snapshot.workspaceRevision !== ordinalMap.workspaceRevision
    || snapshot.rowCount !== ordinalMap.rowCount) {
    throw new Error('FEATURE_NULL_REPORT_ORDINAL_MAP_BINDING_MISMATCH');
  }

  // Re-materialization independently checks every row identity/revision against the map.
  const rebound = materializeCandidateFeatureSnapshot({
    ordinalMap,
    rows: snapshot.rows,
    featureRevision: snapshot.featureRevision,
    producerRevision: snapshot.producerRevision,
  });
  if (rebound.snapshotChecksum !== snapshot.snapshotChecksum) {
    throw new Error('FEATURE_NULL_REPORT_REBOUND_CHECKSUM_MISMATCH');
  }

  const suppliedCauses = input.nullCausesByOrdinalFeature ?? {};
  const usedCauseKeys = new Set<string>();
  const rows: CandidateFeatureNullDispositionV1['rows'] = [];
  const features = CANDIDATE_SCALAR_FEATURES.map((featureName) => {
    const nullCauseCounts: Record<
      'PRODUCER_ABSENT' | 'SOURCE_NULL' | 'EXACT_JOIN_FAILED' | 'REVISION_STALE' | 'NOT_APPLICABLE' | 'CAUSE_UNATTRIBUTED', number
    > = {
      PRODUCER_ABSENT: 0,
      SOURCE_NULL: 0,
      EXACT_JOIN_FAILED: 0,
      REVISION_STALE: 0,
      NOT_APPLICABLE: 0,
      CAUSE_UNATTRIBUTED: 0,
    };
    let observedValueCount = 0;
    let observedZeroCount = 0;
    let nullCount = 0;

    for (const row of snapshot.rows) {
      const value = row[featureName];
      const key = `${row.candidateOrdinal}:${featureName}`;
      if (value === null) {
        nullCount += 1;
        const nullCause = suppliedCauses[key] ?? 'CAUSE_UNATTRIBUTED';
        usedCauseKeys.add(key);
        nullCauseCounts[nullCause] += 1;
        rows.push({ candidateOrdinal: row.candidateOrdinal, canonicalId: row.canonicalId, featureName,
          disposition: 'NULL', value: null, nullCause });
      } else if (value === 0) {
        observedZeroCount += 1;
        rows.push({ candidateOrdinal: row.candidateOrdinal, canonicalId: row.canonicalId, featureName,
          disposition: 'OBSERVED_ZERO', value, nullCause: null });
      } else {
        observedValueCount += 1;
        rows.push({ candidateOrdinal: row.candidateOrdinal, canonicalId: row.canonicalId, featureName,
          disposition: 'OBSERVED_VALUE', value, nullCause: null });
      }
    }

    return { featureName, candidateDenominator: snapshot.rowCount, observedValueCount,
      observedZeroCount, nullCount, nullCauseCounts };
  });
  const unusedCause = Object.keys(suppliedCauses).find((key) => !usedCauseKeys.has(key));
  if (unusedCause) throw new Error(`FEATURE_NULL_REPORT_CAUSE_NOT_FOR_NULL_CELL:${unusedCause}`);

  const checksumPayload = {
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    featureSnapshotChecksum: snapshot.snapshotChecksum,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    rows,
    features,
  };
  return candidateFeatureNullDispositionV1Schema.parse({
    schema: CANDIDATE_FEATURE_NULL_DISPOSITION_SCHEMA,
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    featureSnapshotChecksum: snapshot.snapshotChecksum,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    candidateDenominator: snapshot.rowCount,
    featureDenominator: CANDIDATE_SCALAR_FEATURES.length,
    rows,
    features,
    dispositionChecksum: sha256(JSON.stringify(checksumPayload)),
    identityAuthority: false,
    writesPerformed: false,
    producerRevision: input.producerRevision,
  });
}

function encodeU32LE(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  values.forEach((value, index) => view.setUint32(index * 4, value, true));
  return bytes;
}

function encodeF32LE(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  values.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return bytes;
}

function stableIdentityJson(snapshot: CandidateFeatureSnapshotV1): string {
  return JSON.stringify(snapshot.rows.map((row) => ({
    candidateOrdinal: row.candidateOrdinal,
    canonicalId: row.canonicalId,
    packetKey: row.packetKey,
    treeNodeId: row.treeNodeId,
    symbolVersionId: row.symbolVersionId,
    sourceRevision: row.sourceRevision,
    graphRevision: row.graphRevision,
    semanticRevision: row.semanticRevision,
    degradedIdentity: row.degradedIdentity,
  })));
}

function laneMask(row: CandidateFeatureSnapshotV1['rows'][number]): number {
  let mask = 0;
  for (const lane of row.laneMask) mask |= CANDIDATE_LANE_BITS[lane];
  return mask;
}

export function verifyCandidateFeatureSnapshotChecksum(snapshot: CandidateFeatureSnapshotV1): void {
  // The snapshot materializer already canonicalizes row ordering. Rebuild the same payload
  // rather than trusting a caller-provided checksum before producing physical bytes.
  const payload = {
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    rows: snapshot.rows,
  };
  const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonicalize(child)]));
    }
    return value;
  };
  const actual = sha256(JSON.stringify(canonicalize(payload)));
  if (actual !== snapshot.snapshotChecksum) {
    throw new Error(`FEATURE_SNAPSHOT_CHECKSUM_MISMATCH:${actual}:${snapshot.snapshotChecksum}`);
  }
}

/**
 * FEAT-03A CPU reference materializer.
 *
 * The logical snapshot remains authoritative for candidate membership. This function
 * only compiles it into portable columnar execution buffers. Missing scalar values are
 * encoded as value=0 + presence=0; an actual numeric zero is value=0 + presence=1.
 */
export function materializeCandidateFeatureColumnar(input: {
  snapshot: z.input<typeof candidateFeatureSnapshotV1Schema>;
  producerRevision: string;
}): CandidateFeatureColumnarV1 {
  const snapshot = candidateFeatureSnapshotV1Schema.parse(input.snapshot);
  verifyCandidateFeatureSnapshotChecksum(snapshot);

  for (let ordinal = 0; ordinal < snapshot.rowCount; ordinal += 1) {
    const row = snapshot.rows[ordinal];
    if (!row || row.candidateOrdinal !== ordinal) {
      throw new Error(`FEATURE_COLUMNAR_NON_DENSE_ORDINAL:${ordinal}`);
    }
  }

  const candidateOrdinals = snapshot.rows.map((row) => row.candidateOrdinal);
  const featureValues: number[] = [];
  const featurePresence: Array<0 | 1> = [];

  for (const row of snapshot.rows) {
    for (const featureName of CANDIDATE_SCALAR_FEATURES) {
      const value = row[featureName];
      if (value === null) {
        featureValues.push(0);
        featurePresence.push(0);
      } else {
        if (!Number.isFinite(value)) throw new Error(`FEATURE_COLUMNAR_NON_FINITE:${row.candidateOrdinal}:${featureName}`);
        featureValues.push(Math.fround(value));
        featurePresence.push(1);
      }
    }
  }

  const candidateOrdinalsChecksum = sha256(encodeU32LE(candidateOrdinals));
  const featureValuesChecksum = sha256(encodeF32LE(featureValues));
  const featurePresenceChecksum = sha256(Uint8Array.from(featurePresence));
  const rowIdentityChecksum = sha256(stableIdentityJson(snapshot));
  const columnarChecksum = sha256(JSON.stringify({
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    featureSnapshotChecksum: snapshot.snapshotChecksum,
    candidateOrdinalsChecksum,
    featureValuesChecksum,
    featurePresenceChecksum,
    rowIdentityChecksum,
    featureNames: CANDIDATE_SCALAR_FEATURES,
  }));

  return candidateFeatureColumnarV1Schema.parse({
    schema: CANDIDATE_FEATURE_COLUMNAR_SCHEMA,
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    featureSnapshotChecksum: snapshot.snapshotChecksum,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    rowCount: snapshot.rowCount,
    featureCount: CANDIDATE_SCALAR_FEATURES.length,
    candidateOrdinals,
    canonicalIds: snapshot.rows.map((row) => row.canonicalId),
    packetKeys: snapshot.rows.map((row) => row.packetKey),
    treeNodeIds: snapshot.rows.map((row) => row.treeNodeId),
    symbolVersionIds: snapshot.rows.map((row) => row.symbolVersionId),
    sourceRevisions: snapshot.rows.map((row) => row.sourceRevision),
    graphRevisions: snapshot.rows.map((row) => row.graphRevision),
    semanticRevisions: snapshot.rows.map((row) => row.semanticRevision),
    degradedIdentity: snapshot.rows.map((row) => row.degradedIdentity ? 1 : 0),
    laneMaskU16: snapshot.rows.map(laneMask),
    featureNames: [...CANDIDATE_SCALAR_FEATURES],
    featureValues,
    featurePresence,
    candidateOrdinalsChecksum,
    featureValuesChecksum,
    featurePresenceChecksum,
    rowIdentityChecksum,
    columnarChecksum,
    byteOrder: 'little-endian',
    featureDtype: 'float32',
    presenceDtype: 'uint8',
    ordinalDtype: 'uint32',
    laneMaskDtype: 'uint16',
    logicalRowsOnly: true,
    identityAuthority: false,
    canonicalOwnerChanged: false,
    producerRevision: input.producerRevision,
  });
}
