import { z } from 'zod';

import {
  assertCandidateOrdinalMapIntegrityV1,
  candidateOrdinalMapChecksum,
  candidateOrdinalMapV1Schema,
  compareUtf8,
  externalDocCandidateOrdinalMapV1Schema,
  openSpecTaskOrdinalMapV1Schema,
  ordinalUniverseMapV1Schema,
  type CandidateOrdinalMapV1,
  type ExternalDocCandidateOrdinalMapV1,
  type ExternalDocLexicalOrdinalMapV1,
  type OpenSpecTaskOrdinalMapV1,
  type OrdinalUniverseMapV1,
} from '../features/canonical-candidate-v1.js';
import {
  candidateFeatureSnapshotChecksum,
  candidateFeatureSnapshotV1Schema,
} from '../features/candidate-feature-snapshot-v1.js';
import { CandidateFeatureRowV1Schema } from '../features/candidate-feature-row-v1.js';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const revisionSha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const selectedCandidateInputV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  canonicalId: z.string().min(1),
  packetKey: z.string().min(1),
  sourceRef: z.string().min(1),
  sourceRevision: revisionSha256,
  workspaceRevision: revisionSha256,
  score: z.number().finite(),
  evidenceRefs: z.array(z.string().min(1)),
}).strict();

const selectedCandidateV1Schema = selectedCandidateInputV1Schema;

export const searchRuntimeSelectedCandidateSetV1Schema = z.object({
  schema: z.literal('atlas.search-runtime-selected-candidate-set.v1'),
  requestId: z.string().min(1),
  queryDigest: sha256,
  workspaceRevision: revisionSha256,
  candidateSnapshotRevision: z.string().min(1),
  parentOrdinalMapChecksum: sha256,
  parentOrdinalMapRowCount: z.number().int().positive(),
  parentOrdinalMapProducerRevision: z.string().min(1),
  retrievalPolicyRevision: z.string().min(1),
  selectedCandidates: z.array(selectedCandidateV1Schema),
  selectedCount: z.number().int().positive(),
  selectionChecksum: sha256,
  identityAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();
export type SearchRuntimeSelectedCandidateSetV1 = z.infer<typeof searchRuntimeSelectedCandidateSetV1Schema>;

export const searchRuntimeSelectedFeatureRowsV1Schema = z.object({
  schema: z.literal('atlas.search-runtime-selected-feature-rows.v1'),
  requestId: z.string().min(1),
  candidateSnapshotRevision: z.string().min(1),
  parentOrdinalMapChecksum: sha256,
  parentOrdinalMapRowCount: z.number().int().positive(),
  featureRevision: z.string().min(1),
  featureSnapshotChecksum: sha256,
  selectionChecksum: sha256,
  selectedOrdinals: z.array(z.number().int().nonnegative()).min(1),
  rows: z.array(CandidateFeatureRowV1Schema).min(1),
  selectedRowsChecksum: sha256,
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();
export type SearchRuntimeSelectedFeatureRowsV1 = z.infer<typeof searchRuntimeSelectedFeatureRowsV1Schema>;

type SelectedCandidateSetBodyV1 = Omit<SearchRuntimeSelectedCandidateSetV1, 'selectionChecksum'>;

function checksumBody(body: SelectedCandidateSetBodyV1): string {
  return candidateOrdinalMapChecksum(body);
}

/**
 * Binds request-scoped SearchRuntime hits to the original coordinates and
 * identity in a sealed CandidateOrdinalMapV1. This receipt never assigns or
 * compacts ordinals; selected candidates retain their parent-map ordinals.
 */
export function buildSearchRuntimeSelectedCandidateSetV1(input: {
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  requestId: string;
  queryDigest: string;
  retrievalPolicyRevision: string;
  selectedCandidates: readonly z.input<typeof selectedCandidateInputV1Schema>[];
}): SearchRuntimeSelectedCandidateSetV1 {
  const ordinalMap: CandidateOrdinalMapV1 = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(ordinalMap);
  if (input.selectedCandidates.length === 0) throw new Error('SELECTED_CANDIDATE_SET_EMPTY');

  const seenOrdinals = new Set<number>();
  const seenCanonicalIds = new Set<string>();
  const selectedCandidates = input.selectedCandidates.map((raw) => {
    const selected = selectedCandidateInputV1Schema.parse(raw);
    if (seenOrdinals.has(selected.candidateOrdinal) || seenCanonicalIds.has(selected.canonicalId)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenCanonicalIds.add(selected.canonicalId);

    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (!parent || parent.candidateOrdinal !== selected.candidateOrdinal) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_ORDINAL_UNKNOWN:${selected.candidateOrdinal}`);
    }
    if (parent.canonicalId !== selected.canonicalId
      || parent.packetKey !== selected.packetKey
      || parent.sourceRef !== selected.sourceRef
      || parent.sourceRevision !== selected.sourceRevision
      || parent.workspaceRevision !== selected.workspaceRevision
      || selected.workspaceRevision !== ordinalMap.workspaceRevision) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }

    return {
      ...selected,
      evidenceRefs: [...new Set(selected.evidenceRefs)].sort(compareUtf8),
    };
  }).sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);

  const body: SelectedCandidateSetBodyV1 = {
    schema: 'atlas.search-runtime-selected-candidate-set.v1',
    requestId: input.requestId,
    queryDigest: input.queryDigest,
    workspaceRevision: ordinalMap.workspaceRevision,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    parentOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    parentOrdinalMapRowCount: ordinalMap.rowCount,
    parentOrdinalMapProducerRevision: ordinalMap.producerRevision,
    retrievalPolicyRevision: input.retrievalPolicyRevision,
    selectedCandidates,
    selectedCount: selectedCandidates.length,
    identityAuthority: false,
    writesPerformed: false,
  };
  const receipt = searchRuntimeSelectedCandidateSetV1Schema.parse({
    ...body,
    selectionChecksum: checksumBody(body),
  });
  verifySearchRuntimeSelectedCandidateSetV1(receipt, ordinalMap);
  return receipt;
}

export function verifySearchRuntimeSelectedCandidateSetV1(
  input: z.input<typeof searchRuntimeSelectedCandidateSetV1Schema>,
  ordinalMapInput: z.input<typeof candidateOrdinalMapV1Schema>,
): void {
  const receipt = searchRuntimeSelectedCandidateSetV1Schema.parse(input);
  const ordinalMap = candidateOrdinalMapV1Schema.parse(ordinalMapInput);
  assertCandidateOrdinalMapIntegrityV1(ordinalMap);
  if (receipt.parentOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum
    || receipt.workspaceRevision !== ordinalMap.workspaceRevision
    || receipt.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision
    || receipt.parentOrdinalMapRowCount !== ordinalMap.rowCount
    || receipt.parentOrdinalMapProducerRevision !== ordinalMap.producerRevision) {
    throw new Error('SELECTED_CANDIDATE_PARENT_MAP_BINDING_MISMATCH');
  }
  if (receipt.selectedCount !== receipt.selectedCandidates.length) {
    throw new Error('SELECTED_CANDIDATE_COUNT_MISMATCH');
  }
  const body: SelectedCandidateSetBodyV1 = {
    schema: receipt.schema,
    requestId: receipt.requestId,
    queryDigest: receipt.queryDigest,
    workspaceRevision: receipt.workspaceRevision,
    candidateSnapshotRevision: receipt.candidateSnapshotRevision,
    parentOrdinalMapChecksum: receipt.parentOrdinalMapChecksum,
    parentOrdinalMapRowCount: receipt.parentOrdinalMapRowCount,
    parentOrdinalMapProducerRevision: receipt.parentOrdinalMapProducerRevision,
    retrievalPolicyRevision: receipt.retrievalPolicyRevision,
    selectedCandidates: receipt.selectedCandidates,
    selectedCount: receipt.selectedCount,
    identityAuthority: receipt.identityAuthority,
    writesPerformed: receipt.writesPerformed,
  };
  if (checksumBody(body) !== receipt.selectionChecksum) {
    throw new Error('SELECTED_CANDIDATE_SELECTION_CHECKSUM_MISMATCH');
  }
  const seenOrdinals = new Set<number>();
  const seenCanonicalIds = new Set<string>();
  let previousOrdinal = -1;
  for (const selected of receipt.selectedCandidates) {
    if (seenOrdinals.has(selected.candidateOrdinal) || seenCanonicalIds.has(selected.canonicalId)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    if (selected.candidateOrdinal <= previousOrdinal) {
      throw new Error('SELECTED_CANDIDATE_SET_ORDER_INVALID');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenCanonicalIds.add(selected.canonicalId);
    previousOrdinal = selected.candidateOrdinal;
    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (!parent || parent.canonicalId !== selected.canonicalId
      || parent.packetKey !== selected.packetKey
      || parent.sourceRef !== selected.sourceRef
      || parent.sourceRevision !== selected.sourceRevision
      || parent.workspaceRevision !== selected.workspaceRevision) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }
  }
}

/**
 * Joins request-scoped retrieval hits to rows in the already-materialized full
 * feature snapshot. The snapshot remains full-cohort; the returned slice keeps
 * parent ordinals and binds both source checksums. No ordinal is reassigned.
 */
export function buildSearchRuntimeSelectedFeatureRowsV1(input: {
  selection: z.input<typeof searchRuntimeSelectedCandidateSetV1Schema>;
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  featureSnapshot: z.input<typeof candidateFeatureSnapshotV1Schema>;
}): SearchRuntimeSelectedFeatureRowsV1 {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  const featureSnapshot = candidateFeatureSnapshotV1Schema.parse(input.featureSnapshot);
  const selection = searchRuntimeSelectedCandidateSetV1Schema.parse(input.selection);
  verifySearchRuntimeSelectedCandidateSetV1(selection, ordinalMap);

  if (featureSnapshot.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision
    || featureSnapshot.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum
    || featureSnapshot.workspaceRevision !== ordinalMap.workspaceRevision
    || featureSnapshot.rowCount !== ordinalMap.rowCount
    || featureSnapshot.rows.length !== ordinalMap.rowCount) {
    throw new Error('SELECTED_FEATURE_SNAPSHOT_PARENT_BINDING_MISMATCH');
  }

  const snapshotPayload = {
    candidateSnapshotRevision: featureSnapshot.candidateSnapshotRevision,
    ordinalMapChecksum: featureSnapshot.ordinalMapChecksum,
    workspaceRevision: featureSnapshot.workspaceRevision,
    featureRevision: featureSnapshot.featureRevision,
    rows: featureSnapshot.rows,
  };
  const featureSnapshotChecksum = candidateFeatureSnapshotChecksum(snapshotPayload);
  if (featureSnapshot.snapshotChecksum !== featureSnapshotChecksum) {
    throw new Error('SELECTED_FEATURE_SNAPSHOT_CHECKSUM_MISMATCH');
  }

  const rows = selection.selectedCandidates.map((selected) => {
    const candidate = ordinalMap.candidates[selected.candidateOrdinal];
    const row = featureSnapshot.rows[selected.candidateOrdinal];
    if (!candidate || !row || row.candidateOrdinal !== selected.candidateOrdinal) {
      throw new Error(`SELECTED_FEATURE_ROW_ORDINAL_MISMATCH:${selected.candidateOrdinal}`);
    }
    if (row.canonicalId !== selected.canonicalId
      || row.packetKey !== selected.packetKey
      || row.sourceRef !== candidate.sourceRef
      || row.sourceRevision !== selected.sourceRevision
      || row.workspaceRevision !== selected.workspaceRevision
      || row.featureRevision !== featureSnapshot.featureRevision
      || row.treeNodeId !== candidate.treeNodeId
      || row.symbolVersionId !== candidate.symbolVersionId
      || row.graphRevision !== candidate.graphRevision
      || row.semanticRevision !== candidate.semanticRevision
      || candidateOrdinalMapChecksum(row.representationBindings) !== candidateOrdinalMapChecksum(candidate.representationBindings)
      || row.degradedIdentity !== candidate.degradedIdentity) {
      throw new Error(`SELECTED_FEATURE_ROW_IDENTITY_REVISION_MISMATCH:${selected.candidateOrdinal}`);
    }
    return CandidateFeatureRowV1Schema.parse(row);
  });
  const selectedOrdinals = rows.map((row) => row.candidateOrdinal);
  const selectedRowsChecksum = candidateFeatureSnapshotChecksum({
    schema: 'atlas.search-runtime-selected-feature-rows.v1',
    requestId: selection.requestId,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    parentOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    featureSnapshotChecksum,
    selectionChecksum: selection.selectionChecksum,
    rows,
  });
  return searchRuntimeSelectedFeatureRowsV1Schema.parse({
    schema: 'atlas.search-runtime-selected-feature-rows.v1',
    requestId: selection.requestId,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    parentOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    parentOrdinalMapRowCount: ordinalMap.rowCount,
    featureRevision: featureSnapshot.featureRevision,
    featureSnapshotChecksum,
    selectionChecksum: selection.selectionChecksum,
    selectedOrdinals,
    rows,
    selectedRowsChecksum,
    canonicalAuthority: false,
    writesPerformed: false,
  });
}

export function verifySearchRuntimeSelectedFeatureRowsV1(input: {
  receipt: z.input<typeof searchRuntimeSelectedFeatureRowsV1Schema>;
  selection: z.input<typeof searchRuntimeSelectedCandidateSetV1Schema>;
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  featureSnapshot: z.input<typeof candidateFeatureSnapshotV1Schema>;
}): void {
  const receipt = searchRuntimeSelectedFeatureRowsV1Schema.parse(input.receipt);
  const expected = buildSearchRuntimeSelectedFeatureRowsV1({
    selection: input.selection,
    ordinalMap: input.ordinalMap,
    featureSnapshot: input.featureSnapshot,
  });
  if (receipt.requestId !== expected.requestId
    || receipt.candidateSnapshotRevision !== expected.candidateSnapshotRevision
    || receipt.parentOrdinalMapChecksum !== expected.parentOrdinalMapChecksum
    || receipt.parentOrdinalMapRowCount !== expected.parentOrdinalMapRowCount
    || receipt.featureRevision !== expected.featureRevision
    || receipt.featureSnapshotChecksum !== expected.featureSnapshotChecksum
    || receipt.selectionChecksum !== expected.selectionChecksum
    || receipt.selectedRowsChecksum !== expected.selectedRowsChecksum) {
    throw new Error('SELECTED_FEATURE_ROWS_RECEIPT_BINDING_MISMATCH');
  }
}

const externalDocSelectedCandidateInputV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
  chunkId: z.string().min(1),
  pageId: z.string().min(1),
  sourceRevision: revisionSha256,
  chunkEvidenceRevision: revisionSha256,
  chunkChecksum: sha256,
  score: z.number().finite(),
  evidenceRefs: z.array(z.string().min(1)),
}).strict();

export const searchRuntimeExternalDocSelectedCandidateSetV1Schema = z.object({
  schema: z.literal('atlas.search-runtime-external-doc-selected-candidate-set.v1'),
  universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
  requestId: z.string().min(1),
  queryDigest: sha256,
  candidateSnapshotRevision: revisionSha256,
  parentOrdinalMapChecksum: sha256,
  parentOrdinalMapRowCount: z.number().int().positive(),
  retrievalPolicyRevision: z.string().min(1),
  selectedCandidates: z.array(externalDocSelectedCandidateInputV1Schema),
  selectedCount: z.number().int().positive(),
  selectionChecksum: sha256,
  identityAuthority: z.literal(false),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();
export type SearchRuntimeExternalDocSelectedCandidateSetV1 = z.infer<
  typeof searchRuntimeExternalDocSelectedCandidateSetV1Schema
>;

export const searchRuntimeUniverseSelectedCandidateSetV1Schema = z.discriminatedUnion('universeKind', [
  z.object({
    universeKind: z.literal('PACKET_CANDIDATE'),
    selection: searchRuntimeSelectedCandidateSetV1Schema,
  }).strict(),
  z.object({
    universeKind: z.literal('EXTERNAL_DOC_CHUNK'),
    selection: searchRuntimeExternalDocSelectedCandidateSetV1Schema,
  }).strict(),
  z.object({
    universeKind: z.literal('OPENSPEC_TASKCARD'),
    selection: z.lazy(() => searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema),
  }).strict(),
]);
export type SearchRuntimeUniverseSelectedCandidateSetV1 = z.infer<
  typeof searchRuntimeUniverseSelectedCandidateSetV1Schema
>;

const openSpecTaskSelectedCandidateInputV1Schema = z.object({
  candidateOrdinal: z.number().int().nonnegative(),
  universeKind: z.literal('OPENSPEC_TASKCARD'),
  taskStableKey: z.string().min(1),
  taskRevision: z.string().min(1),
  sourcePath: z.string().min(1),
  sourceFileRevision: revisionSha256,
  workspaceRevision: z.string().min(1),
  taskCardChecksum: sha256,
  score: z.number().finite(),
  evidenceRefs: z.array(z.string().min(1)),
}).strict();

export const searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema = z.object({
  schema: z.literal('atlas.search-runtime-openspec-task-selected-candidate-set.v1'),
  universeKind: z.literal('OPENSPEC_TASKCARD'),
  requestId: z.string().min(1),
  queryDigest: sha256,
  workspaceRevision: z.string().min(1),
  taskUniverseRevision: revisionSha256,
  candidateSnapshotRevision: revisionSha256,
  parentOrdinalMapChecksum: sha256,
  parentOrdinalMapRowCount: z.number().int().positive(),
  parentOrdinalMapProducerRevision: z.string().min(1),
  retrievalPolicyRevision: z.string().min(1),
  selectedCandidates: z.array(openSpecTaskSelectedCandidateInputV1Schema),
  selectedCount: z.number().int().positive(),
  selectionChecksum: sha256,
  identityAuthority: z.literal(false),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();
export type SearchRuntimeOpenSpecTaskSelectedCandidateSetV1 = z.infer<
  typeof searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema
>;

type OpenSpecTaskSelectedCandidateSetBodyV1 = Omit<
  SearchRuntimeOpenSpecTaskSelectedCandidateSetV1,
  'selectionChecksum'
>;

function buildOpenSpecTaskSelectedCandidateSetV1(input: {
  ordinalMap: OpenSpecTaskOrdinalMapV1;
  requestId: string;
  queryDigest: string;
  retrievalPolicyRevision: string;
  selectedCandidates: readonly z.input<typeof openSpecTaskSelectedCandidateInputV1Schema>[];
}): SearchRuntimeOpenSpecTaskSelectedCandidateSetV1 {
  const ordinalMap = openSpecTaskOrdinalMapV1Schema.parse(input.ordinalMap);
  if (input.selectedCandidates.length === 0) throw new Error('SELECTED_CANDIDATE_SET_EMPTY');

  const seenOrdinals = new Set<number>();
  const seenTaskKeys = new Set<string>();
  const selectedCandidates = input.selectedCandidates.map((raw) => {
    const selected = openSpecTaskSelectedCandidateInputV1Schema.parse(raw);
    if (seenOrdinals.has(selected.candidateOrdinal) || seenTaskKeys.has(selected.taskStableKey)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenTaskKeys.add(selected.taskStableKey);

    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (!parent || parent.candidateOrdinal !== selected.candidateOrdinal) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_ORDINAL_UNKNOWN:${selected.candidateOrdinal}`);
    }
    if (
      parent.taskStableKey !== selected.taskStableKey ||
      parent.taskRevision !== selected.taskRevision ||
      parent.sourcePath !== selected.sourcePath ||
      parent.sourceFileRevision !== selected.sourceFileRevision ||
      parent.workspaceRevision !== selected.workspaceRevision ||
      parent.taskCardChecksum !== selected.taskCardChecksum ||
      selected.workspaceRevision !== ordinalMap.workspaceRevision
    ) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }
    return {
      ...selected,
      evidenceRefs: [...new Set(selected.evidenceRefs)].sort(compareUtf8),
    };
  }).sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);

  const body: OpenSpecTaskSelectedCandidateSetBodyV1 = {
    schema: 'atlas.search-runtime-openspec-task-selected-candidate-set.v1',
    universeKind: 'OPENSPEC_TASKCARD',
    requestId: input.requestId,
    queryDigest: input.queryDigest,
    workspaceRevision: ordinalMap.workspaceRevision,
    taskUniverseRevision: ordinalMap.taskUniverseRevision,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    parentOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    parentOrdinalMapRowCount: ordinalMap.rowCount,
    parentOrdinalMapProducerRevision: ordinalMap.producerRevision,
    retrievalPolicyRevision: input.retrievalPolicyRevision,
    selectedCandidates,
    selectedCount: selectedCandidates.length,
    identityAuthority: false,
    canonicalAuthority: false,
    writesPerformed: false,
  };
  const receipt = searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema.parse({
    ...body,
    selectionChecksum: candidateOrdinalMapChecksum(body),
  });
  verifyOpenSpecTaskSelectedCandidateSetV1(receipt, ordinalMap);
  return receipt;
}

function verifyOpenSpecTaskSelectedCandidateSetV1(
  input: z.input<typeof searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema>,
  ordinalMapInput: z.input<typeof openSpecTaskOrdinalMapV1Schema>,
): void {
  const receipt = searchRuntimeOpenSpecTaskSelectedCandidateSetV1Schema.parse(input);
  const ordinalMap = openSpecTaskOrdinalMapV1Schema.parse(ordinalMapInput);
  if (
    receipt.parentOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum ||
    receipt.workspaceRevision !== ordinalMap.workspaceRevision ||
    receipt.taskUniverseRevision !== ordinalMap.taskUniverseRevision ||
    receipt.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision ||
    receipt.parentOrdinalMapRowCount !== ordinalMap.rowCount ||
    receipt.parentOrdinalMapProducerRevision !== ordinalMap.producerRevision
  ) {
    throw new Error('SELECTED_CANDIDATE_PARENT_MAP_BINDING_MISMATCH');
  }
  if (receipt.selectedCount !== receipt.selectedCandidates.length) {
    throw new Error('SELECTED_CANDIDATE_COUNT_MISMATCH');
  }
  const body: OpenSpecTaskSelectedCandidateSetBodyV1 = {
    schema: receipt.schema,
    universeKind: receipt.universeKind,
    requestId: receipt.requestId,
    queryDigest: receipt.queryDigest,
    workspaceRevision: receipt.workspaceRevision,
    taskUniverseRevision: receipt.taskUniverseRevision,
    candidateSnapshotRevision: receipt.candidateSnapshotRevision,
    parentOrdinalMapChecksum: receipt.parentOrdinalMapChecksum,
    parentOrdinalMapRowCount: receipt.parentOrdinalMapRowCount,
    parentOrdinalMapProducerRevision: receipt.parentOrdinalMapProducerRevision,
    retrievalPolicyRevision: receipt.retrievalPolicyRevision,
    selectedCandidates: receipt.selectedCandidates,
    selectedCount: receipt.selectedCount,
    identityAuthority: receipt.identityAuthority,
    canonicalAuthority: receipt.canonicalAuthority,
    writesPerformed: receipt.writesPerformed,
  };
  if (candidateOrdinalMapChecksum(body) !== receipt.selectionChecksum) {
    throw new Error('SELECTED_CANDIDATE_SELECTION_CHECKSUM_MISMATCH');
  }
  const seenOrdinals = new Set<number>();
  const seenTaskKeys = new Set<string>();
  let previousOrdinal = -1;
  for (const selected of receipt.selectedCandidates) {
    if (seenOrdinals.has(selected.candidateOrdinal) || seenTaskKeys.has(selected.taskStableKey)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    if (selected.candidateOrdinal <= previousOrdinal) {
      throw new Error('SELECTED_CANDIDATE_SET_ORDER_INVALID');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenTaskKeys.add(selected.taskStableKey);
    previousOrdinal = selected.candidateOrdinal;
    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (
      !parent ||
      parent.taskStableKey !== selected.taskStableKey ||
      parent.taskRevision !== selected.taskRevision ||
      parent.sourcePath !== selected.sourcePath ||
      parent.sourceFileRevision !== selected.sourceFileRevision ||
      parent.workspaceRevision !== selected.workspaceRevision ||
      parent.taskCardChecksum !== selected.taskCardChecksum
    ) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }
  }
}

type ExternalDocSelectedCandidateSetBodyV1 = Omit<
  SearchRuntimeExternalDocSelectedCandidateSetV1,
  'selectionChecksum'
>;

function buildExternalDocSelectedCandidateSetV1(input: {
  ordinalMap: ExternalDocCandidateOrdinalMapV1 | ExternalDocLexicalOrdinalMapV1;
  requestId: string;
  queryDigest: string;
  retrievalPolicyRevision: string;
  selectedCandidates: readonly z.input<typeof externalDocSelectedCandidateInputV1Schema>[];
}): SearchRuntimeExternalDocSelectedCandidateSetV1 {
  const ordinalMap = externalDocCandidateOrdinalMapV1Schema.parse(input.ordinalMap);
  if (input.selectedCandidates.length === 0) throw new Error('SELECTED_CANDIDATE_SET_EMPTY');

  const seenOrdinals = new Set<number>();
  const seenChunkIds = new Set<string>();
  const selectedCandidates = input.selectedCandidates.map((raw) => {
    const selected = externalDocSelectedCandidateInputV1Schema.parse(raw);
    if (seenOrdinals.has(selected.candidateOrdinal) || seenChunkIds.has(selected.chunkId)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenChunkIds.add(selected.chunkId);

    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (!parent || parent.candidateOrdinal !== selected.candidateOrdinal) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_ORDINAL_UNKNOWN:${selected.candidateOrdinal}`);
    }
    if (
      parent.chunkId !== selected.chunkId ||
      parent.pageId !== selected.pageId ||
      parent.sourceRevision !== selected.sourceRevision ||
      parent.chunkEvidenceRevision !== selected.chunkEvidenceRevision ||
      parent.chunkChecksum !== selected.chunkChecksum
    ) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }

    return {
      ...selected,
      evidenceRefs: [...new Set(selected.evidenceRefs)].sort(compareUtf8),
    };
  }).sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);

  const body: ExternalDocSelectedCandidateSetBodyV1 = {
    schema: 'atlas.search-runtime-external-doc-selected-candidate-set.v1',
    universeKind: 'EXTERNAL_DOC_CHUNK',
    requestId: input.requestId,
    queryDigest: input.queryDigest,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    parentOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    parentOrdinalMapRowCount: ordinalMap.rowCount,
    retrievalPolicyRevision: input.retrievalPolicyRevision,
    selectedCandidates,
    selectedCount: selectedCandidates.length,
    identityAuthority: false,
    canonicalAuthority: false,
    writesPerformed: false,
  };
  const receipt = searchRuntimeExternalDocSelectedCandidateSetV1Schema.parse({
    ...body,
    selectionChecksum: candidateOrdinalMapChecksum(body),
  });
  verifyExternalDocSelectedCandidateSetV1(receipt, ordinalMap);
  return receipt;
}

function verifyExternalDocSelectedCandidateSetV1(
  input: z.input<typeof searchRuntimeExternalDocSelectedCandidateSetV1Schema>,
  ordinalMapInput: z.input<typeof externalDocCandidateOrdinalMapV1Schema>,
): void {
  const receipt = searchRuntimeExternalDocSelectedCandidateSetV1Schema.parse(input);
  const ordinalMap = externalDocCandidateOrdinalMapV1Schema.parse(ordinalMapInput);
  if (
    receipt.parentOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum ||
    receipt.candidateSnapshotRevision !== ordinalMap.candidateSnapshotRevision ||
    receipt.parentOrdinalMapRowCount !== ordinalMap.rowCount
  ) {
    throw new Error('SELECTED_CANDIDATE_PARENT_MAP_BINDING_MISMATCH');
  }
  if (receipt.selectedCount !== receipt.selectedCandidates.length) {
    throw new Error('SELECTED_CANDIDATE_COUNT_MISMATCH');
  }
  const body: ExternalDocSelectedCandidateSetBodyV1 = {
    schema: receipt.schema,
    universeKind: receipt.universeKind,
    requestId: receipt.requestId,
    queryDigest: receipt.queryDigest,
    candidateSnapshotRevision: receipt.candidateSnapshotRevision,
    parentOrdinalMapChecksum: receipt.parentOrdinalMapChecksum,
    parentOrdinalMapRowCount: receipt.parentOrdinalMapRowCount,
    retrievalPolicyRevision: receipt.retrievalPolicyRevision,
    selectedCandidates: receipt.selectedCandidates,
    selectedCount: receipt.selectedCount,
    identityAuthority: receipt.identityAuthority,
    canonicalAuthority: receipt.canonicalAuthority,
    writesPerformed: receipt.writesPerformed,
  };
  if (candidateOrdinalMapChecksum(body) !== receipt.selectionChecksum) {
    throw new Error('SELECTED_CANDIDATE_SELECTION_CHECKSUM_MISMATCH');
  }
  const seenOrdinals = new Set<number>();
  const seenChunkIds = new Set<string>();
  let previousOrdinal = -1;
  for (const selected of receipt.selectedCandidates) {
    if (seenOrdinals.has(selected.candidateOrdinal) || seenChunkIds.has(selected.chunkId)) {
      throw new Error('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    }
    if (selected.candidateOrdinal <= previousOrdinal) {
      throw new Error('SELECTED_CANDIDATE_SET_ORDER_INVALID');
    }
    seenOrdinals.add(selected.candidateOrdinal);
    seenChunkIds.add(selected.chunkId);
    previousOrdinal = selected.candidateOrdinal;
    const parent = ordinalMap.candidates[selected.candidateOrdinal];
    if (
      !parent ||
      parent.chunkId !== selected.chunkId ||
      parent.pageId !== selected.pageId ||
      parent.sourceRevision !== selected.sourceRevision ||
      parent.chunkEvidenceRevision !== selected.chunkEvidenceRevision ||
      parent.chunkChecksum !== selected.chunkChecksum
    ) {
      throw new Error(`SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:${selected.candidateOrdinal}`);
    }
  }
}

/**
 * Corpus-aware SearchRuntime selection over `OrdinalUniverseMapV1`: keeps
 * `PACKET_CANDIDATE` (CODEBASE) and `EXTERNAL_DOC_CHUNK` strictly separated so
 * document chunks never get coerced into `packetKey` / `workspaceRevision`.
 */
export function buildSearchRuntimeUniverseSelectedCandidateSetV1(
  input:
    | {
        universeMap: Extract<OrdinalUniverseMapV1, { universeKind: 'PACKET_CANDIDATE' }>;
        requestId: string;
        queryDigest: string;
        retrievalPolicyRevision: string;
        selectedCandidates: readonly z.input<typeof selectedCandidateInputV1Schema>[];
      }
    | {
        universeMap: Extract<OrdinalUniverseMapV1, { universeKind: 'EXTERNAL_DOC_CHUNK' }>;
        requestId: string;
        queryDigest: string;
        retrievalPolicyRevision: string;
        selectedCandidates: readonly z.input<typeof externalDocSelectedCandidateInputV1Schema>[];
      }
    | {
        universeMap: Extract<OrdinalUniverseMapV1, { universeKind: 'OPENSPEC_TASKCARD' }>;
        requestId: string;
        queryDigest: string;
        retrievalPolicyRevision: string;
        selectedCandidates: readonly z.input<typeof openSpecTaskSelectedCandidateInputV1Schema>[];
      },
): SearchRuntimeUniverseSelectedCandidateSetV1 {
  const universeMap = ordinalUniverseMapV1Schema.parse(input.universeMap);
  if (universeMap.universeKind === 'PACKET_CANDIDATE') {
    const selection = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap: universeMap.ordinalMap,
      requestId: input.requestId,
      queryDigest: input.queryDigest,
      retrievalPolicyRevision: input.retrievalPolicyRevision,
      selectedCandidates: input.selectedCandidates as readonly z.input<typeof selectedCandidateInputV1Schema>[],
    });
    return { universeKind: 'PACKET_CANDIDATE', selection };
  }
  if (universeMap.universeKind === 'EXTERNAL_DOC_CHUNK') {
    const selection = buildExternalDocSelectedCandidateSetV1({
      ordinalMap: universeMap.ordinalMap,
      requestId: input.requestId,
      queryDigest: input.queryDigest,
      retrievalPolicyRevision: input.retrievalPolicyRevision,
      selectedCandidates: input.selectedCandidates as readonly z.input<typeof externalDocSelectedCandidateInputV1Schema>[],
    });
    return { universeKind: 'EXTERNAL_DOC_CHUNK', selection };
  }
  const selection = buildOpenSpecTaskSelectedCandidateSetV1({
    ordinalMap: universeMap.ordinalMap,
    requestId: input.requestId,
    queryDigest: input.queryDigest,
    retrievalPolicyRevision: input.retrievalPolicyRevision,
    selectedCandidates: input.selectedCandidates as readonly z.input<typeof openSpecTaskSelectedCandidateInputV1Schema>[],
  });
  return { universeKind: 'OPENSPEC_TASKCARD', selection };
}

export function verifySearchRuntimeUniverseSelectedCandidateSetV1(
  universeSelection: z.input<typeof searchRuntimeUniverseSelectedCandidateSetV1Schema>,
  universeMapInput: z.input<typeof ordinalUniverseMapV1Schema>,
): void {
  const parsedSelection = searchRuntimeUniverseSelectedCandidateSetV1Schema.parse(universeSelection);
  const parsedMap = ordinalUniverseMapV1Schema.parse(universeMapInput);
  if (parsedSelection.universeKind !== parsedMap.universeKind) {
    throw new Error('SELECTED_CANDIDATE_UNIVERSE_MISMATCH');
  }
  if (parsedSelection.universeKind === 'PACKET_CANDIDATE' && parsedMap.universeKind === 'PACKET_CANDIDATE') {
    verifySearchRuntimeSelectedCandidateSetV1(parsedSelection.selection, parsedMap.ordinalMap);
    return;
  }
  if (parsedSelection.universeKind === 'EXTERNAL_DOC_CHUNK' && parsedMap.universeKind === 'EXTERNAL_DOC_CHUNK') {
    verifyExternalDocSelectedCandidateSetV1(parsedSelection.selection, parsedMap.ordinalMap);
    return;
  }
  if (parsedSelection.universeKind === 'OPENSPEC_TASKCARD' && parsedMap.universeKind === 'OPENSPEC_TASKCARD') {
    verifyOpenSpecTaskSelectedCandidateSetV1(parsedSelection.selection, parsedMap.ordinalMap);
    return;
  }
}

export const crossCorpusFusedCandidateV1Schema = z.object({
  universeKind: z.enum(['PACKET_CANDIDATE', 'EXTERNAL_DOC_CHUNK', 'OPENSPEC_TASKCARD']),
  universeKey: z.string().min(1),
  canonicalId: z.string().min(1),
  candidateOrdinal: z.number().int().nonnegative(),
  rrfScore: z.number().finite().positive(),
  rawScore: z.number().finite(),
  laneCount: z.number().int().positive(),
  evidenceRefs: z.array(z.string().min(1)),
}).strict();
export type CrossCorpusFusedCandidateV1 = z.infer<typeof crossCorpusFusedCandidateV1Schema>;

export const crossCorpusFusionResultV1Schema = z.object({
  schema: z.literal('atlas.cross-corpus-rrf-fusion.v1'),
  requestId: z.string().min(1),
  rrfK: z.number().int().positive(),
  fused: z.array(crossCorpusFusedCandidateV1Schema),
  fusionChecksum: sha256,
  identityAuthority: z.literal(false),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();
export type CrossCorpusFusionResultV1 = z.infer<typeof crossCorpusFusionResultV1Schema>;

/**
 * Single cross-corpus RRF fusion over verified `OrdinalUniverseMapV1` selections
 * (`PACKET_CANDIDATE`, `EXTERNAL_DOC_CHUNK`, `OPENSPEC_TASKCARD`), keying each
 * candidate by `${universeKind}:${identity}` so external-doc chunks and OpenSpec
 * tasks are never coerced into `packetKey`.
 */
export function fuseCrossCorpusUniverseSelectionsV1(input: {
  requestId: string;
  lanes: readonly SearchRuntimeUniverseSelectedCandidateSetV1[];
  /** One logical retrieval lane per selection, aligned with lanes. */
  logicalLanes?: readonly ('LEXICAL' | 'SEMANTIC' | undefined)[];
  rrfK?: number;
}): CrossCorpusFusionResultV1 {
  const rrfK = input.rrfK ?? 60;
  if (!Number.isInteger(rrfK) || rrfK <= 0) throw new Error('CROSS_CORPUS_RRF_K_INVALID');
  if (!input.lanes.length) throw new Error('CROSS_CORPUS_LANES_EMPTY');
  if (input.logicalLanes && (input.logicalLanes.length !== input.lanes.length ||
    input.logicalLanes.some(lane => lane !== undefined && lane !== 'LEXICAL' && lane !== 'SEMANTIC'))) {
    throw new Error('CROSS_CORPUS_LOGICAL_LANES_INVALID');
  }

  const acc = new Map<
    string,
    {
      universeKind: 'PACKET_CANDIDATE' | 'EXTERNAL_DOC_CHUNK' | 'OPENSPEC_TASKCARD';
      universeKey: string;
      canonicalId: string;
      candidateOrdinal: number;
      rrfScore: number;
      rawScore: number;
      laneCount: number;
      evidenceRefs: Set<string>;
    }
  >();

  let queryDigest: string | undefined;
  let retrievalPolicyRevision: string | undefined;
  const seenSelections = new Set<string>();
  const votesByIdentity = new Map<string, Set<string>>();
  const parentByIdentity = new Map<string, string>();
  for (const [laneIndex, lane] of input.lanes.entries()) {
    const parsed = searchRuntimeUniverseSelectedCandidateSetV1Schema.parse(lane);
    if (parsed.selection.requestId !== input.requestId) {
      throw new Error('CROSS_CORPUS_REQUEST_MISMATCH');
    }
    if (queryDigest !== undefined && queryDigest !== parsed.selection.queryDigest) {
      throw new Error('CROSS_CORPUS_QUERY_MISMATCH');
    }
    queryDigest = parsed.selection.queryDigest;
    if (retrievalPolicyRevision !== undefined && retrievalPolicyRevision !== parsed.selection.retrievalPolicyRevision) {
      throw new Error('CROSS_CORPUS_POLICY_MISMATCH');
    }
    retrievalPolicyRevision = parsed.selection.retrievalPolicyRevision;
    const { selectionChecksum, ...selectionBody } = parsed.selection;
    if (candidateOrdinalMapChecksum(selectionBody) !== selectionChecksum
      || parsed.selection.selectedCount !== parsed.selection.selectedCandidates.length) {
      throw new Error('CROSS_CORPUS_SELECTION_INTEGRITY_MISMATCH');
    }
    if (seenSelections.has(selectionChecksum)) throw new Error('CROSS_CORPUS_DUPLICATE_SELECTION');
    seenSelections.add(selectionChecksum);
    const ordinals = new Set<number>();
    const identities = new Set<string>();
    for (const candidate of parsed.selection.selectedCandidates) {
      const identity = 'canonicalId' in candidate ? candidate.canonicalId
        : 'chunkId' in candidate ? candidate.chunkId : candidate.taskStableKey;
      if (candidate.candidateOrdinal >= parsed.selection.parentOrdinalMapRowCount ||
        ordinals.has(candidate.candidateOrdinal) || identities.has(identity)) {
        throw new Error('CROSS_CORPUS_SELECTION_IDENTITY_INVALID');
      }
      ordinals.add(candidate.candidateOrdinal);
      identities.add(identity);
    }
    const ranked = [...parsed.selection.selectedCandidates].sort((a, b) =>
      b.score !== a.score ? b.score - a.score : a.candidateOrdinal - b.candidateOrdinal,
    );
    ranked.forEach((cand, idx) => {
      const rank = idx + 1;
      const canonicalId =
        parsed.universeKind === 'PACKET_CANDIDATE'
          ? (cand as z.infer<typeof selectedCandidateInputV1Schema>).canonicalId
          : parsed.universeKind === 'EXTERNAL_DOC_CHUNK'
            ? (cand as z.infer<typeof externalDocSelectedCandidateInputV1Schema>).chunkId
            : (cand as z.infer<typeof openSpecTaskSelectedCandidateInputV1Schema>).taskStableKey;
      const universeKey = `${parsed.universeKind}:${canonicalId}`;
      const votes = votesByIdentity.get(universeKey) ?? new Set<string>();
      const logicalLane = input.logicalLanes?.[laneIndex];
      if (votes.size && (!logicalLane || votes.has('UNSPECIFIED') || votes.has(logicalLane))) {
        throw new Error('CROSS_CORPUS_DUPLICATE_LOGICAL_VOTE');
      }
      votes.add(logicalLane ?? 'UNSPECIFIED');
      votesByIdentity.set(universeKey, votes);
      // Document lexical and dense maps have distinct query-bound checksums.
      // Their shared vote identity requires the same source coordinates.
      const parentBinding = 'chunkId' in cand
        ? JSON.stringify([cand.chunkId, cand.pageId, cand.sourceRevision, cand.chunkEvidenceRevision, cand.chunkChecksum])
        : `${parsed.selection.parentOrdinalMapChecksum}:${cand.candidateOrdinal}`;
      const previousBinding = parentByIdentity.get(universeKey);
      if (previousBinding !== undefined && previousBinding !== parentBinding) {
        throw new Error('CROSS_CORPUS_PARENT_BINDING_MISMATCH');
      }
      parentByIdentity.set(universeKey, parentBinding);
      const existing = acc.get(universeKey);
      const contrib = 1 / (rrfK + rank);
      if (existing) {
        existing.rrfScore += contrib;
        existing.rawScore = Math.max(existing.rawScore, cand.score);
        existing.laneCount += 1;
        for (const ref of cand.evidenceRefs) existing.evidenceRefs.add(ref);
      } else {
        acc.set(universeKey, {
          universeKind: parsed.universeKind,
          universeKey,
          canonicalId,
          candidateOrdinal: cand.candidateOrdinal,
          rrfScore: contrib,
          rawScore: cand.score,
          laneCount: 1,
          evidenceRefs: new Set(cand.evidenceRefs),
        });
      }
    });
  }

  const fused = [...acc.values()]
    .map((row) => ({
      universeKind: row.universeKind,
      universeKey: row.universeKey,
      canonicalId: row.canonicalId,
      candidateOrdinal: row.candidateOrdinal,
      rrfScore: row.rrfScore,
      rawScore: row.rawScore,
      laneCount: row.laneCount,
      evidenceRefs: [...row.evidenceRefs].sort(compareUtf8),
    }))
    .sort((a, b) =>
      b.rrfScore !== a.rrfScore ? b.rrfScore - a.rrfScore : compareUtf8(a.universeKey, b.universeKey),
    );

  const body = {
    schema: 'atlas.cross-corpus-rrf-fusion.v1' as const,
    requestId: input.requestId,
    rrfK,
    fused,
    identityAuthority: false as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
  };
  return crossCorpusFusionResultV1Schema.parse({
    ...body,
    fusionChecksum: candidateOrdinalMapChecksum(body),
  });
}
