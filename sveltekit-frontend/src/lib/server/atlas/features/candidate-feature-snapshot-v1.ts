import { createHash } from 'node:crypto';
import { z } from 'zod';

import {
  candidateOrdinalMapV1Schema,
  assertCandidateOrdinalMapIntegrityV1,
  candidateOrdinalMapChecksum,
  externalDocCandidateOrdinalMapV1Schema,
  ordinalUniverseMapV1Schema,
  type OrdinalUniverseMapV1,
  type CandidateOrdinalMapV1,
} from './canonical-candidate-v1.js';
import {
  CandidateFeatureRowV1Schema,
  type CandidateFeatureRowV1,
} from './candidate-feature-row-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from '$lib/server/retrieval/trusted-workspace-authority-v1.js';
import type { ExternalDocLexicalOrdinalMapV1 } from '../docs/external-doc-context-manifest-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';

export type { CandidateFeatureRowV1 } from './candidate-feature-row-v1.js';

export const CANDIDATE_FEATURE_SNAPSHOT_SCHEMA = 'atlas.candidate-feature-snapshot.v1' as const;

const revision = z.string().min(1);

export const candidateFeatureSnapshotV1Schema = z.object({
  schema: z.literal(CANDIDATE_FEATURE_SNAPSHOT_SCHEMA),
  candidateSnapshotRevision: revision,
  ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceRevision: revision,
  featureRevision: revision,
  rowCount: z.number().int().nonnegative(),
  rows: z.array(CandidateFeatureRowV1Schema),
  snapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  identityAuthority: z.literal(false),
  canonicalOwnerChanged: z.literal(false),
  producerRevision: revision,
}).strict();
export type CandidateFeatureSnapshotV1 = z.infer<typeof candidateFeatureSnapshotV1Schema>;

const externalDocFeatureRowV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  identity: z.object({
    universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
    corpusId: z.literal('atlas_external_doc_chunks'),
    chunkId: z.string().min(1),
    pageId: z.string().min(1),
    url: z.string().url(),
    sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    evidenceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    startByte: z.number().int().nonnegative(),
    endByte: z.number().int().positive(),
    chunkChecksum: z.string().regex(/^[a-f0-9]{64}$/),
    sourceAuthority: z.literal('OFFICIAL'),
    canonicalAuthority: z.literal(false),
  }).strict().superRefine((identity, ctx) => {
    if (identity.endByte <= identity.startByte) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endByte'], message: 'EXTERNAL_DOC_BYTE_SPAN_INVALID' });
    }
  }),
  retrievalRank: z.number().int().positive(),
  featureAvailability: z.object({
    lexicalRank: z.literal(true),
    lexicalScore: z.literal(false),
    semanticScore: z.literal(false),
    astEvidence: z.literal(false),
    graphEvidence: z.literal(false),
  }).strict(),
}).strict();

export const externalDocCandidateFeatureSnapshotV1Schema = z.object({
  schema: z.literal('atlas.external-doc-candidate-feature-snapshot.v1'),
  universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
  candidateSnapshotRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  queryChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  sourceRevisionSetChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  featureRevision: z.literal('external-doc-fts-rank-only-v1'),
  rowCount: z.number().int().nonnegative(),
  rows: z.array(externalDocFeatureRowV1Schema),
  snapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  identityAuthority: z.literal(false),
  writesPerformed: z.literal(false),
  producerRevision: z.string().min(1),
}).strict().superRefine((snapshot, ctx) => {
  if (snapshot.rowCount !== snapshot.rows.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rowCount'], message: 'EXTERNAL_DOC_FEATURE_ROW_COUNT_MISMATCH' });
  }
  snapshot.rows.forEach((row, index) => {
    if (row.candidateOrdinal !== index || row.retrievalRank !== index + 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rows', index], message: 'EXTERNAL_DOC_FEATURE_ORDINAL_ORDER_INVALID' });
    }
  });
});
export type ExternalDocCandidateFeatureSnapshotV1 = z.infer<typeof externalDocCandidateFeatureSnapshotV1Schema>;

/** Dense diagnostic scores remain separate from the code 13D ABI and FTS-only snapshots. */
const externalDocDenseFeatureRowV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  identity: externalDocFeatureRowV1Schema.shape.identity,
  retrievalRank: z.number().int().positive(),
  cosine: z.number().finite().min(-1.000001).max(1.000001),
}).strict();

export const externalDocDenseFeatureSnapshotV1Schema = z.object({
  schema: z.literal('atlas.external-doc-dense-feature-snapshot.v1'),
  universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
  candidateSnapshotRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  queryVectorChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  queryRecipeRevision: z.string().min(1),
  representationRevision: z.string().min(1),
  representationAdmission: z.literal('PARITY_UNPROVEN'),
  sourceRevisionSetChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  featureRevision: z.literal('external-doc-dense-cosine-diagnostic-v1'),
  rowCount: z.number().int().positive(),
  rows: z.array(externalDocDenseFeatureRowV1Schema),
  snapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  producerRevision: z.string().min(1),
  identityAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict().superRefine((snapshot, ctx) => {
  if (snapshot.rowCount !== snapshot.rows.length || snapshot.rows.some((row, i) =>
    row.candidateOrdinal !== i || row.retrievalRank !== i + 1)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'EXTERNAL_DOC_DENSE_ORDINAL_INVALID' });
  }
});
export type ExternalDocDenseFeatureSnapshotV1 = z.infer<typeof externalDocDenseFeatureSnapshotV1Schema>;

/** One shared envelope preserves corpus identity while keeping each corpus' revision grains distinct. */
export const candidateFeatureSnapshotEnvelopeV1Schema = z.discriminatedUnion('universeKind', [
  z.object({ universeKind: z.literal('CODE_CHUNK'), snapshot: candidateFeatureSnapshotV1Schema }).strict(),
  z.object({ universeKind: z.literal('EXTERNAL_DOC_CHUNK'), snapshot: z.union([externalDocCandidateFeatureSnapshotV1Schema, externalDocDenseFeatureSnapshotV1Schema]) }).strict(),
]);
export type CandidateFeatureSnapshotEnvelopeV1 = z.infer<typeof candidateFeatureSnapshotEnvelopeV1Schema>;

/** Bind independently computed diagnostic cosines to the dense ordinal map by chunk identity. */
export function buildExternalDocDenseFeatureSnapshotV1(input: {
  ordinalMap: unknown;
  scores: readonly { chunkId: string; sourceRevision: string; chunkChecksum: string; cosine: number }[];
  representationRevision: string;
  producerRevision: string;
}): CandidateFeatureSnapshotEnvelopeV1 | null {
  const parsed = externalDocCandidateOrdinalMapV1Schema.safeParse(input.ordinalMap);
  if (!parsed.success || parsed.data.schema !== 'atlas.external-doc-candidate-ordinal-map.v1') return null;
  const map = parsed.data;
  if (!map.queryRecipeRevision || !map.rowCount || input.scores.length !== map.rowCount
    || !input.representationRevision.trim() || !input.producerRevision.trim()) return null;
  const identityRows = map.candidates.map(({ candidateOrdinal: _ordinal, retrievalRank: _rank, ...identity }) => identity);
  if (canonicalSha256V1(identityRows) !== map.ordinalMapChecksum) return null;
  const expectedSnapshot = 'sha256:' + canonicalSha256V1({
    schema: 'atlas.external-doc-candidate-snapshot.v1',
    queryVectorChecksum: map.queryVectorChecksum, queryRecipeRevision: map.queryRecipeRevision,
    ordinalMapChecksum: map.ordinalMapChecksum,
  });
  if (map.candidateSnapshotRevision !== expectedSnapshot) return null;
  const scores = new Map(input.scores.map(score => [score.chunkId, score]));
  if (scores.size !== map.rowCount) return null;
  const rows = [];
  for (const candidate of map.candidates) {
    const score = scores.get(candidate.chunkId);
    if (!score || score.sourceRevision !== candidate.sourceRevision || score.chunkChecksum !== candidate.chunkChecksum
      || !Number.isFinite(score.cosine) || Math.abs(score.cosine) > 1.000001) return null;
    rows.push({
      candidateOrdinal: candidate.candidateOrdinal, retrievalRank: candidate.retrievalRank,
      identity: {
        universeKind: 'EXTERNAL_DOC_CHUNK' as const, corpusId: 'atlas_external_doc_chunks' as const,
        chunkId: candidate.chunkId, pageId: candidate.pageId, url: candidate.url,
        sourceRevision: candidate.sourceRevision, evidenceRevision: candidate.chunkEvidenceRevision,
        startByte: candidate.startByte, endByte: candidate.endByte, chunkChecksum: candidate.chunkChecksum,
        sourceAuthority: candidate.sourceAuthority, canonicalAuthority: candidate.canonicalAuthority,
      },
      cosine: score.cosine,
    });
  }
  const payload = {
    schema: 'atlas.external-doc-dense-feature-snapshot.v1' as const, universeKind: 'EXTERNAL_DOC_CHUNK' as const,
    candidateSnapshotRevision: map.candidateSnapshotRevision, ordinalMapChecksum: map.ordinalMapChecksum,
    queryVectorChecksum: map.queryVectorChecksum, queryRecipeRevision: map.queryRecipeRevision,
    representationRevision: input.representationRevision,
    representationAdmission: 'PARITY_UNPROVEN' as const,
    sourceRevisionSetChecksum: canonicalSha256V1([...new Set(map.candidates.map(c => c.sourceRevision))].sort()),
    featureRevision: 'external-doc-dense-cosine-diagnostic-v1' as const, rows,
  };
  const snapshot = externalDocDenseFeatureSnapshotV1Schema.safeParse({
    ...payload, rowCount: rows.length, snapshotChecksum: candidateFeatureSnapshotChecksum(payload),
    producerRevision: input.producerRevision, identityAuthority: false, writesPerformed: false,
  });
  if (!snapshot.success) return null;
  return candidateFeatureSnapshotEnvelopeV1Schema.parse({ universeKind: 'EXTERNAL_DOC_CHUNK', snapshot: snapshot.data });
}

/** Verify a dense diagnostic snapshot against its independently supplied ordinal map. */
export function verifyExternalDocDenseFeatureSnapshotV1(input: {
  ordinalMap: unknown;
  featureSnapshot: unknown;
  expectedRepresentationRevision: string;
  expectedProducerRevision: string;
}): boolean {
  const envelope = candidateFeatureSnapshotEnvelopeV1Schema.safeParse(input.featureSnapshot);
  if (!envelope.success || envelope.data.universeKind !== 'EXTERNAL_DOC_CHUNK'
    || envelope.data.snapshot.schema !== 'atlas.external-doc-dense-feature-snapshot.v1') return false;
  const snapshot = envelope.data.snapshot;
  const rebuilt = buildExternalDocDenseFeatureSnapshotV1({
    ordinalMap: input.ordinalMap,
    representationRevision: input.expectedRepresentationRevision,
    producerRevision: input.expectedProducerRevision,
    scores: snapshot.rows.map(row => ({
      chunkId: row.identity.chunkId, sourceRevision: row.identity.sourceRevision,
      chunkChecksum: row.identity.chunkChecksum, cosine: row.cosine,
    })),
  });
  return rebuilt !== null && canonicalSha256V1(rebuilt) === canonicalSha256V1(envelope.data);
}

/** Materialize only the FTS rank and verified citation identity; no dense score is inferred. */
export function buildExternalDocLexicalFeatureSnapshotV1(input: {
  ordinalMap: ExternalDocLexicalOrdinalMapV1 | OrdinalUniverseMapV1 | null | undefined;
  producerRevision: string;
}): CandidateFeatureSnapshotEnvelopeV1 | null {
  const suppliedMap = input.ordinalMap;
  let map: ExternalDocLexicalOrdinalMapV1 | null = null;
  if (suppliedMap) {
    const envelope = ordinalUniverseMapV1Schema.safeParse(suppliedMap);
    if (envelope.success) {
      if (envelope.data.universeKind === 'EXTERNAL_DOC_CHUNK'
        && envelope.data.ordinalMap.schema === 'atlas.external-doc-lexical-ordinal-map.v1') {
        map = envelope.data.ordinalMap;
      }
    }
    if (!map) {
      const rawMap = externalDocCandidateOrdinalMapV1Schema.safeParse(suppliedMap);
      if (rawMap.success && rawMap.data.schema === 'atlas.external-doc-lexical-ordinal-map.v1') {
        map = rawMap.data;
      }
    }
  }
  if (!map
    || map.rankingOwner !== 'POSTGRES_FTS_ORDER_ONLY'
    || !/^sha256:[a-f0-9]{64}$/.test(map.candidateSnapshotRevision)
    || !/^sha256:[a-f0-9]{64}$/.test(map.queryChecksum)
    || !/^[a-f0-9]{64}$/.test(map.ordinalMapChecksum)
    || !input.producerRevision.trim()) return null;

  const seen = new Set<string>();
  const rows = map.candidates.map((candidate, candidateOrdinal) => {
    if (candidate.candidateOrdinal !== candidateOrdinal || candidate.retrievalRank !== candidateOrdinal + 1
      || seen.has(candidate.chunkId) || candidate.sourceAuthority !== 'OFFICIAL' || candidate.canonicalAuthority !== false
      || !/^sha256:[a-f0-9]{64}$/.test(candidate.sourceRevision)
      || !/^sha256:[a-f0-9]{64}$/.test(candidate.chunkEvidenceRevision)
      || !/^[a-f0-9]{64}$/.test(candidate.chunkChecksum)
      || !Number.isSafeInteger(candidate.startByte) || !Number.isSafeInteger(candidate.endByte)
      || candidate.startByte < 0 || candidate.endByte <= candidate.startByte) return null;
    seen.add(candidate.chunkId);
    return {
      candidateOrdinal,
      identity: {
        universeKind: 'EXTERNAL_DOC_CHUNK' as const,
        corpusId: 'atlas_external_doc_chunks' as const,
        chunkId: candidate.chunkId,
        pageId: candidate.pageId,
        url: candidate.url,
        sourceRevision: candidate.sourceRevision,
        evidenceRevision: candidate.chunkEvidenceRevision,
        startByte: candidate.startByte,
        endByte: candidate.endByte,
        chunkChecksum: candidate.chunkChecksum,
        sourceAuthority: candidate.sourceAuthority,
        canonicalAuthority: candidate.canonicalAuthority,
      },
      retrievalRank: candidate.retrievalRank,
      featureAvailability: {
        lexicalRank: true as const,
        lexicalScore: false as const,
        semanticScore: false as const,
        astEvidence: false as const,
        graphEvidence: false as const,
      },
    };
  });
  if (rows.some((row) => row === null)) return null;

  const identityRows = map.candidates.map(({ candidateOrdinal: _ordinal, retrievalRank: _rank, ...identity }) => identity);
  if (canonicalSha256V1(identityRows) !== map.ordinalMapChecksum) return null;
  const sourceRevisionSetChecksum = canonicalSha256V1([...new Set(map.candidates.map((candidate) => candidate.sourceRevision))].sort());
  const payload = {
    candidateSnapshotRevision: map.candidateSnapshotRevision,
    ordinalMapChecksum: map.ordinalMapChecksum,
    queryChecksum: map.queryChecksum,
    sourceRevisionSetChecksum,
    featureRevision: 'external-doc-fts-rank-only-v1' as const,
    rows,
  };
  const snapshot = externalDocCandidateFeatureSnapshotV1Schema.safeParse({
    schema: 'atlas.external-doc-candidate-feature-snapshot.v1',
    universeKind: 'EXTERNAL_DOC_CHUNK',
    ...payload,
    rowCount: rows.length,
    snapshotChecksum: candidateFeatureSnapshotChecksum(payload),
    identityAuthority: false,
    writesPerformed: false,
    producerRevision: input.producerRevision,
  });
  if (!snapshot.success) return null;
  return candidateFeatureSnapshotEnvelopeV1Schema.parse({ universeKind: 'EXTERNAL_DOC_CHUNK', snapshot: snapshot.data });
}

export const currentCandidateFeatureAdmissionV1Schema = z.object({
  schema: z.literal('atlas.current-candidate-feature-admission.v1'),
  status: z.enum(['ADMITTED', 'BLOCKED_LINEAGE', 'BLOCKED_SEMANTIC', 'BLOCKED_GRAPH', 'BLOCKED_CURRENTNESS']),
  candidateSnapshotRevision: revision,
  workspaceRevision: revision,
  featureRevision: revision,
  ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  sourceRevisionSetChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  candidateSetChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  rowCount: z.number().int().nonnegative(),
  snapshot: candidateFeatureSnapshotV1Schema.nullable(),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
  reason: z.string().min(1).nullable(),
}).strict().superRefine((admission, ctx) => {
  if (admission.status === 'ADMITTED' && admission.snapshot === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['snapshot'], message: 'ADMITTED_FEATURE_SNAPSHOT_REQUIRED' });
  }
  if (admission.status !== 'ADMITTED' && admission.snapshot !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['snapshot'], message: 'BLOCKED_FEATURE_SNAPSHOT_FORBIDDEN' });
  }
  if (admission.status === 'ADMITTED' && admission.reason !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'ADMITTED_FEATURE_REASON_FORBIDDEN' });
  }
  if (admission.status !== 'ADMITTED' && admission.reason === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'BLOCKED_FEATURE_REASON_REQUIRED' });
  }
});
export type CurrentCandidateFeatureAdmissionV1 = z.infer<typeof currentCandidateFeatureAdmissionV1Schema>;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
    .join(',')}}`;
}

export function candidateFeatureSnapshotChecksum(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** Checks internal integrity only; admission and ordinal-map identity remain separate gates. */
export function candidateFeatureSnapshotIntegrityErrorV1(snapshot: CandidateFeatureSnapshotV1): string | null {
  if (snapshot.rowCount !== snapshot.rows.length) return 'SNAPSHOT_ROW_COUNT_MISMATCH';
  if (snapshot.rows.some((row, index) => row.candidateOrdinal !== index)) return 'SNAPSHOT_ORDINAL_SEQUENCE_INVALID';
  if (snapshot.rows.some((row) => row.workspaceRevision !== snapshot.workspaceRevision || row.featureRevision !== snapshot.featureRevision)) return 'SNAPSHOT_ROW_REVISION_MISMATCH';
  const payload = {
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    rows: snapshot.rows,
  };
  return candidateFeatureSnapshotChecksum(payload) === snapshot.snapshotChecksum ? null : 'SNAPSHOT_CHECKSUM_MISMATCH';
}

function assertRowMatchesCandidate(row: CandidateFeatureRowV1, map: CandidateOrdinalMapV1): void {
  const candidate = map.candidates[row.candidateOrdinal];
  if (!candidate) throw new Error(`FEATURE_ROW_ORDINAL_NOT_IN_MAP:${row.candidateOrdinal}`);

  const identityPairs: Array<[string, unknown, unknown]> = [
    ['canonicalId', row.canonicalId, candidate.canonicalId],
    ['packetKey', row.packetKey, candidate.packetKey],
    ['sourceRef', row.sourceRef, candidate.sourceRef],
    ['treeNodeId', row.treeNodeId, candidate.treeNodeId],
    ['symbolVersionId', row.symbolVersionId, candidate.symbolVersionId],
    ['workspaceRevision', row.workspaceRevision, candidate.workspaceRevision],
    ['sourceRevision', row.sourceRevision, candidate.sourceRevision],
    ['graphRevision', row.graphRevision, candidate.graphRevision],
    ['semanticRevision', row.semanticRevision, candidate.semanticRevision],
    ['degradedIdentity', row.degradedIdentity, candidate.degradedIdentity],
    ['representationBindings', candidateOrdinalMapChecksum(row.representationBindings), candidateOrdinalMapChecksum(candidate.representationBindings)],
  ];

  for (const [field, actual, expected] of identityPairs) {
    if (actual !== expected) {
      throw new Error(`FEATURE_ROW_IDENTITY_REVISION_MISMATCH:${row.candidateOrdinal}:${field}`);
    }
  }
}

/**
 * Independently binds a feature snapshot to its caller-supplied candidate map.
 * Snapshot checksums cover the snapshot payload only; they cannot establish that
 * its opaque ordinal-map checksum names the same ordered canonical candidates.
 */
export function candidateFeatureSnapshotOrdinalMapBindingErrorV1(input: {
  snapshot: unknown;
  ordinalMap: unknown;
}): string | null {
  const parsedSnapshot = candidateFeatureSnapshotV1Schema.safeParse(input.snapshot);
  if (!parsedSnapshot.success) return 'SNAPSHOT_INVALID';
  const parsedMap = candidateOrdinalMapV1Schema.safeParse(input.ordinalMap);
  if (!parsedMap.success) return 'ORDINAL_MAP_INVALID';
  const snapshot = parsedSnapshot.data;
  const ordinalMap = parsedMap.data;

  const snapshotIntegrityError = candidateFeatureSnapshotIntegrityErrorV1(snapshot);
  if (snapshotIntegrityError) return snapshotIntegrityError;
  try {
    assertCandidateOrdinalMapIntegrityV1(ordinalMap);
  } catch (error) {
    return error instanceof Error ? `ORDINAL_MAP_INTEGRITY_INVALID:${error.message}` : 'ORDINAL_MAP_INTEGRITY_INVALID';
  }

  if (snapshot.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum) return 'ORDINAL_MAP_CHECKSUM_MISMATCH';
  if (snapshot.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision) return 'CANDIDATE_SNAPSHOT_REVISION_MISMATCH';
  if (snapshot.workspaceRevision !== ordinalMap.workspaceRevision) return 'WORKSPACE_REVISION_MISMATCH';
  if (snapshot.rowCount !== ordinalMap.rowCount) return 'ORDINAL_MAP_ROW_COUNT_MISMATCH';

  for (const row of snapshot.rows) {
    try {
      assertRowMatchesCandidate(row, ordinalMap);
    } catch (error) {
      return error instanceof Error ? error.message : `ORDINAL_MAP_ROW_BINDING_MISMATCH:${row.candidateOrdinal}`;
    }
  }
  return null;
}

/**
 * FEAT-01/02 reference materializer. It only joins already-produced lane
 * features by CandidateOrdinal. It does not query stores, synthesize missing
 * scores, or create identity.
 */
export function materializeCandidateFeatureSnapshot(input: {
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  rows: readonly z.input<typeof CandidateFeatureRowV1Schema>[];
  featureRevision: string;
  producerRevision: string;
}): CandidateFeatureSnapshotV1 {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  const rows = input.rows.map((row) => CandidateFeatureRowV1Schema.parse(row));

  if (rows.length !== ordinalMap.rowCount) {
    throw new Error(`FEATURE_SNAPSHOT_ROW_COUNT_MISMATCH:rows=${rows.length}:ordinals=${ordinalMap.rowCount}`);
  }

  const seen = new Set<number>();
  for (const row of rows) {
    if (seen.has(row.candidateOrdinal)) {
      throw new Error(`FEATURE_ROW_DUPLICATE_ORDINAL:${row.candidateOrdinal}`);
    }
    seen.add(row.candidateOrdinal);
    if (row.featureRevision !== input.featureRevision) {
      throw new Error(`FEATURE_REVISION_MISMATCH:${row.candidateOrdinal}`);
    }
    assertRowMatchesCandidate(row, ordinalMap);
  }

  for (let ordinal = 0; ordinal < ordinalMap.rowCount; ordinal++) {
    if (!seen.has(ordinal)) throw new Error(`FEATURE_ROW_MISSING_ORDINAL:${ordinal}`);
  }

  const orderedRows = [...rows].sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);
  const payload = {
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
    workspaceRevision: ordinalMap.workspaceRevision,
    featureRevision: input.featureRevision,
    rows: orderedRows,
  };

  return candidateFeatureSnapshotV1Schema.parse({
    schema: CANDIDATE_FEATURE_SNAPSHOT_SCHEMA,
    ...payload,
    rowCount: orderedRows.length,
    snapshotChecksum: candidateFeatureSnapshotChecksum(payload),
    identityAuthority: false,
    canonicalOwnerChanged: false,
    producerRevision: input.producerRevision,
  });
}

/**
 * Stage 8 admission boundary. The matrix is materialized only after all
 * upstream identity gates are explicitly admitted; blocked results carry no
 * fabricated rows, scores, revisions, or snapshot checksum.
 */
export function admitCurrentCandidateFeatureSnapshotV1(input: {
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  rows: readonly z.input<typeof CandidateFeatureRowV1Schema>[];
  featureRevision: string;
  producerRevision: string;
  sourceRevisionSetChecksum: string;
  candidateSetChecksum: string;
  sourceChunkCohortStatus: 'REVISION_QUALIFIED' | 'BLOCKED' | 'UNAVAILABLE';
  semanticCohortStatus: 'ADMITTED' | 'BLOCKED' | 'UNAVAILABLE';
  graphFeatureStatus: 'ADMITTED' | 'BLOCKED' | 'UNAVAILABLE';
}): CurrentCandidateFeatureAdmissionV1 {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  const blockedStatus = input.sourceChunkCohortStatus !== 'REVISION_QUALIFIED'
    ? 'BLOCKED_LINEAGE' as const
    : input.semanticCohortStatus !== 'ADMITTED'
      ? 'BLOCKED_SEMANTIC' as const
      : input.graphFeatureStatus !== 'ADMITTED'
        ? 'BLOCKED_GRAPH' as const
        : null;

  if (blockedStatus) {
    return currentCandidateFeatureAdmissionV1Schema.parse({
      schema: 'atlas.current-candidate-feature-admission.v1',
      status: blockedStatus,
      candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
      workspaceRevision: ordinalMap.workspaceRevision,
      featureRevision: input.featureRevision,
      ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
      sourceRevisionSetChecksum: input.sourceRevisionSetChecksum,
      candidateSetChecksum: input.candidateSetChecksum,
      rowCount: 0,
      snapshot: null,
      canonicalAuthority: false,
      writesPerformed: false,
      reason: blockedStatus,
    });
  }

  const snapshot = materializeCandidateFeatureSnapshot({
    ordinalMap,
    rows: input.rows,
    featureRevision: input.featureRevision,
    producerRevision: input.producerRevision,
  });
  return currentCandidateFeatureAdmissionV1Schema.parse({
    schema: 'atlas.current-candidate-feature-admission.v1',
    status: 'ADMITTED',
    candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    workspaceRevision: snapshot.workspaceRevision,
    featureRevision: snapshot.featureRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum,
    sourceRevisionSetChecksum: input.sourceRevisionSetChecksum,
    candidateSetChecksum: input.candidateSetChecksum,
    rowCount: snapshot.rowCount,
    snapshot,
    canonicalAuthority: false,
    writesPerformed: false,
    reason: null,
  });
}

export function selectCandidateFeatureRows(
  snapshotInput: z.input<typeof candidateFeatureSnapshotV1Schema>,
  allowedOrdinals: readonly number[],
): CandidateFeatureRowV1[] {
  const snapshot = candidateFeatureSnapshotV1Schema.parse(snapshotInput);
  const unique = [...new Set(allowedOrdinals)];
  return unique.map((ordinal) => {
    if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= snapshot.rowCount) {
      throw new Error(`FEATURE_SELECTION_ORDINAL_OUT_OF_RANGE:${ordinal}`);
    }
    const row = snapshot.rows[ordinal];
    if (!row || row.candidateOrdinal !== ordinal) {
      throw new Error(`FEATURE_SNAPSHOT_ORDINAL_CORRUPT:${ordinal}`);
    }
    return row;
  });
}

/**
 * Currentness-gated admission. Workspace authority is resolved internally and never accepted from
 * the request or caller. A missing or mismatched authority is refused before cohort fields are read.
 */
export async function admitCurrentCandidateFeatureSnapshotFromReadbackV1(
  input: Parameters<typeof admitCurrentCandidateFeatureSnapshotV1>[0],
): Promise<CurrentCandidateFeatureAdmissionV1> {
  const authority = await resolveTrustedWorkspaceAuthorityV1();
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  if (authority.status !== 'TRUSTED' || authority.workspaceRevision !== ordinalMap.workspaceRevision) {
    const reason = authority.status === 'TRUSTED'
      ? 'TRUSTED_WORKSPACE_REVISION_MISMATCH'
      : authority.reason;
    return currentCandidateFeatureAdmissionV1Schema.parse({
      schema: 'atlas.current-candidate-feature-admission.v1',
      status: 'BLOCKED_CURRENTNESS',
      candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
      workspaceRevision: ordinalMap.workspaceRevision,
      featureRevision: input.featureRevision,
      ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
      sourceRevisionSetChecksum: input.sourceRevisionSetChecksum,
      candidateSetChecksum: input.candidateSetChecksum,
      rowCount: 0,
      snapshot: null,
      canonicalAuthority: false,
      writesPerformed: false,
      reason: `BLOCKED_CURRENTNESS:${reason}`,
    });
  }
  return admitCurrentCandidateFeatureSnapshotV1(input);
}
