import { createHash } from 'node:crypto';
import path from 'node:path';
import type pg from 'pg';
import { resolveExactChunkByteSpanV1 } from './exact-chunk-source-byte-span-v1.mjs';
export { resolveExactChunkByteSpanV1 };
import { createLiveSourceFetchPortV1 } from '../execution/live-source-fetch-port-v1.js';
import { scoreQualifiedEg2CandidatesV1, type QualifiedEg2QueryForCandidatesV1 } from './qualified-eg2-candidate-scores-v1.js';
import { readOpenSpecTaskReceiptView } from './task-receipt-view-v1.js';
import { buildAcpErrorFixProposalWithReceiptV1 } from './error-fix-task-receipt-v1.js';
import { classifyDomainTaxonomy } from '../domain-taxonomy.js';
import { buildOkfDomainClassificationBatchV1 } from '../domain-classification-adapter-v1.js';
import { materializeCandidateOrdinalMap, type CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import type { CandidateFeatureLaneV1 } from '../features/retrieval-router-to-candidate-feature-snapshot-v1.js';
import {
  admitCurrentGraphFeatureSnapshotV1,
  graphFeatureSnapshotAdmissionV1Schema,
  type GraphFeatureSnapshotAdmissionV1,
} from '../graph/graph-feature-snapshot-contract-v1.js';
import { admitCurrentCandidateFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { admitCurrentAceContextManifestV1 } from '../context/ace-context-manifest-admission-v1.js';
import {
  acceptAgentPlanV1,
  buildAgentActionProposalV1,
  buildAgentReplayManifestV1,
  buildCapabilityRegistryV1,
  contextManifestChecksumV1,
  PrimeAgentRuntimeV1Schema,
  runReadOnlyAgentReplayV1,
} from '../agentic/agent-execution-spine-v1.js';
import { resolveErrorNeighborhood } from '../agentic/error-neighborhood-resolver-v1.js';

export interface TaskToAceVerticalSliceInputV1 {
  taskKey: string;
  targetSourceRef?: string;
  onlyTargetSourceRef?: boolean;
  /** Optional qualified SearchRuntime candidate sourceRefs (preferred over regex path extraction). */
  qualifiedCandidateRefs?: string[];
  /** Optional trusted workspace revision to bind SQL candidate selection. */
  trustedWorkspaceRevision?: string;
  /** Explicit representation filter ('semantic_768' | 'semantic_768_eg2_trt_rtx_v1'). */
  representationId?: 'semantic_768' | 'semantic_768_eg2_trt_rtx_v1';
  tokenBudget?: number;
  errorSignature?: string;
  reportDirectory?: string;
  repoRoot?: string;
  authorizeSourceRead?: (input: {
    taskId: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
  }) => Promise<boolean>;
  /** Server-owned canonical PG vector and provenance receipt readback. Never request supplied. */
  readCanonicalEg2Evidence?: (chunks: readonly ProvenChunkReadbackV1[]) => Promise<readonly CanonicalEg2EvidenceV1[]>;
  /** Optional server-resolved query from the approved compatibility provider. */
  qualifiedEg2Query?: QualifiedEg2QueryForCandidatesV1;
  /** Resolve only after source authorization and canonical vector readback. */
  resolveQualifiedEg2Query?: (representationRevision: string) => Promise<QualifiedEg2QueryForCandidatesV1>;
  /** Optional canonical SearchRuntime retrieval, executed before feature/ACE admission. */
  retrieveBeforeAce?: (input: {
    taskId: string;
    chunks: readonly ProvenChunkReadbackV1[];
    ordinalMap: CandidateOrdinalMapV1;
    workspaceRevision: string;
    representationRevision: string;
    modelArtifactSha256: string;
    graphRevision: string | null;
    /** Digest of the actual qualified query vector used for local scoring. */
    expectedQueryVectorSha256?: string;
  }) => Promise<{
    selectedCanonicalChunkIds: readonly string[];
    /** Lane availability must come from the selected SearchRuntime evidence, not defaults. */
    featureLanesByCanonicalId: Readonly<Record<string, readonly CandidateFeatureLaneV1[]>>;
    graphAdmission?: GraphFeatureSnapshotAdmissionV1;
    verifiedQueryVectorSha256?: string;
    receipt: unknown;
  }>;
  pool: Pick<pg.Pool, 'query'>;
}

/** Rebind a verified parent graph cohort to the selected candidate ordinals. */
export function bindTaskGraphAdmissionV1(input: {
  supplied: GraphFeatureSnapshotAdmissionV1;
  parentOrdinalMap: CandidateOrdinalMapV1;
  ordinalMap: CandidateOrdinalMapV1;
  workspaceRevision: string;
  graphRevision: string;
}): GraphFeatureSnapshotAdmissionV1 {
  const supplied = graphFeatureSnapshotAdmissionV1Schema.parse(input.supplied);
  if (supplied.status !== 'ADMITTED' || supplied.workspaceRevision !== input.workspaceRevision
    || supplied.graphRevision !== input.graphRevision
    || supplied.ordinalMapChecksum !== input.parentOrdinalMap.ordinalMapChecksum) {
    throw new Error('TASK_TO_ACE_GRAPH_ADMISSION_SCOPE_MISMATCH');
  }
  const parent = new Map(input.parentOrdinalMap.candidates.map(candidate => [candidate.packetKey, candidate]));
  if (input.ordinalMap.workspaceRevision !== input.workspaceRevision
    || input.parentOrdinalMap.workspaceRevision !== input.workspaceRevision) {
    throw new Error('TASK_TO_ACE_GRAPH_ADMISSION_SCOPE_MISMATCH');
  }
  for (const candidate of input.ordinalMap.candidates) {
    const original = parent.get(candidate.packetKey);
    if (!original || original.canonicalId !== candidate.canonicalId || original.sourceRef !== candidate.sourceRef
      || original.sourceRevision !== candidate.sourceRevision || original.graphRevision !== candidate.graphRevision) {
      throw new Error('TASK_TO_ACE_GRAPH_SOURCE_BINDING_MISMATCH');
    }
  }
  const selected = new Set(input.ordinalMap.candidates.map(candidate => candidate.packetKey));
  for (const row of supplied.rows) {
    const candidate = parent.get(row.packetKey);
    if (!candidate || row.graphRevision !== input.graphRevision
      || row.sourceRef !== candidate.sourceRef || row.sourceRevision !== candidate.sourceRevision
      || ((row.pagerank !== null || row.personalizedPageRank !== null || row.communityId !== null)
        && (!row.graphNodeKey || row.algorithmRevisions.length === 0))) {
      throw new Error('TASK_TO_ACE_GRAPH_SOURCE_BINDING_MISMATCH');
    }
  }
  const admission = admitCurrentGraphFeatureSnapshotV1({
    workspaceRevision: input.workspaceRevision, graphRevision: input.graphRevision,
    ordinalMapChecksum: input.ordinalMap.ordinalMapChecksum, graphManifestStatus: 'SEALED_CURRENT',
    expectedPacketKeys: [...selected].filter((key): key is string => key !== null),
    rows: supplied.rows.filter(row => selected.has(row.packetKey)).map(row => ({
      ...row, pagerank: row.pagerank ?? null, personalizedPageRank: row.personalizedPageRank ?? null,
      communityId: row.communityId ?? null,
    })),
    ...(supplied.projectionBinding ? { projectionBinding: supplied.projectionBinding } : {}),
  });
  if (admission.status !== 'ADMITTED' || admission.rowCount !== input.ordinalMap.rowCount) {
    throw new Error('TASK_TO_ACE_GRAPH_COHORT_MISMATCH');
  }
  return admission;
}

export interface CanonicalEg2EvidenceV1 {
  chunkRowId: string;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  representationRevision: string;
  modelId: 'google/embeddinggemma-2';
  modelArtifactSha256: string;
  modelRevision?: string;
  tokenizerSha256: string;
  inputRecipeSha256: string;
  inputSha256: string;
  vectorSha256: string;
  vectorBytes: Uint8Array;
  executionReceiptSha256: string;
  receiptVerified: true;
  /** Distinct identities from the validated inference recipe, when available. */
  recipeBinding?: {
    engineSha256: string;
    contextModelSha256: string;
    corpusPromptRevision: string;
    maxTokens: number;
  };
}

export interface ProvenChunkReadbackV1 {
  sourceRef: string;
  packetKey: string;
  canonicalChunkId: string;
  chunkRowId: string;
  sourceRevision: string;
  workspaceRevision: string;
  /** Physical provenance stamp, retained when an exact source binding admits reuse. */
  embeddingWorkspaceRevision?: string;
  repositoryId?: string;
  representationRevision: string | null;
  contentHash: string;
  diskSha256Matched: boolean;
  /** Exact raw-file byte span, present only when the recorded chunk text matches it byte-for-byte. */
  sourceSpan?: { unit: 'bytes'; start: number; end: number } | null;
}

export interface CurrentGraphSnapshotReadbackV1 {
  status: string;
  workspace_revision: string | null;
  source_inventory_revision: string | null;
  graph_revision: string | null;
  revision_checksum: string | null;
  node_count: number | string;
  edge_count: number | string;
}

export interface TaskSourceIndexReadbackV1 {
  source_ref: string;
  change_id: string;
  source_line: number | string;
  task_hash: string;
  identity_status: string;
}

export function matchesCurrentTaskSourceIndexRowV1(
  row: TaskSourceIndexReadbackV1 | null,
  expected: { sourceRef: string; changeId: string; sourceLine: number; taskRevision: string },
): boolean {
  return Boolean(row)
    && row!.source_ref === expected.sourceRef
    && row!.change_id === expected.changeId
    && Number(row!.source_line) === expected.sourceLine
    && row!.task_hash === expected.taskRevision
    && ['DECLARED_ID', 'DERIVED_ID'].includes(row!.identity_status);
}

/** Accept only a sealed, validated graph snapshot bound to this exact workspace. */
export function resolveCurrentGraphRevisionForWorkspaceV1(
  rows: readonly CurrentGraphSnapshotReadbackV1[],
  workspaceRevision: string,
): string | null {
  const sha256 = /^sha256:[a-f0-9]{64}$/;
  const digest = /^[a-f0-9]{64}$/;
  const match = rows.find((row) =>
    row.status === 'VALIDATED'
    && row.workspace_revision === workspaceRevision
    && sha256.test(row.workspace_revision ?? '')
    && sha256.test(row.source_inventory_revision ?? '')
    && digest.test(row.graph_revision ?? '')
    && digest.test(row.revision_checksum ?? '')
    && Number(row.node_count) > 0
    && Number(row.edge_count) > 0,
  );
  return match?.graph_revision ? `sha256:${match.graph_revision}` : null;
}

function sha256OfBuffer(buf: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(buf).digest('hex')}`;
}

/** Recheck the trusted readback against this exact source and candidate population. */
export function qualifyCanonicalEg2ReadbacksV1(
  chunks: readonly ProvenChunkReadbackV1[],
  readbacks: readonly CanonicalEg2EvidenceV1[],
): Map<string, CanonicalEg2EvidenceV1> | null {
  const digest = /^sha256:[a-f0-9]{64}$/;
  if (chunks.length === 0 || readbacks.length !== chunks.length) return null;
  const byId = new Map(readbacks.map((proof) => [proof.chunkRowId, proof]));
  if (byId.size !== chunks.length) return null;
  const modelArtifacts = new Set<string>();
  const tokenizers = new Set<string>();
  const recipes = new Set<string>();
  for (const chunk of chunks) {
    const proof = byId.get(chunk.chunkRowId);
    if (!proof || proof.chunkRowId !== chunk.chunkRowId || proof.packetKey !== chunk.packetKey
      || proof.sourceRef !== chunk.sourceRef || proof.sourceRevision !== chunk.sourceRevision
      || proof.workspaceRevision !== chunk.workspaceRevision
      || proof.representationRevision !== chunk.representationRevision
      || proof.modelId !== 'google/embeddinggemma-2' || proof.receiptVerified !== true
      || ![proof.modelArtifactSha256, proof.tokenizerSha256, proof.inputRecipeSha256,
        proof.inputSha256, proof.vectorSha256, proof.executionReceiptSha256].every((value) => digest.test(value))
      || !(proof.vectorBytes instanceof Uint8Array) || proof.vectorBytes.byteLength !== 768 * 4
      || sha256OfBuffer(proof.vectorBytes) !== proof.vectorSha256) return null;
    const view = new DataView(proof.vectorBytes.buffer, proof.vectorBytes.byteOffset, proof.vectorBytes.byteLength);
    let normSquared = 0;
    for (let i = 0; i < 768; i += 1) {
      const value = view.getFloat32(i * 4, true);
      if (!Number.isFinite(value)) return null;
      normSquared += value * value;
    }
    if (Math.abs(normSquared - 1) > 0.002) return null;
    modelArtifacts.add(proof.modelArtifactSha256);
    tokenizers.add(proof.tokenizerSha256);
    recipes.add(proof.inputRecipeSha256);
  }
  return modelArtifacts.size === 1 && tokenizers.size === 1 && recipes.size === 1 ? byId : null;
}

export async function runTaskToAceVerticalSliceV1(input: TaskToAceVerticalSliceInputV1) {
  const repoRoot = input.repoRoot ?? path.resolve(process.cwd(), '..');
  const sourceFetchPort = createLiveSourceFetchPortV1({ baseDirectories: [repoRoot] });
  const taskView = await readOpenSpecTaskReceiptView(input.taskKey, input.reportDirectory);
  if (taskView.status !== 'FOUND') {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_TASK_NOT_CURRENT' as const,
      blocker: taskView.status,
      task: null,
      taskSourceIndexRow: null,
      provenChunks: [] as ProvenChunkReadbackV1[],
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  // 1. Read back the canonical task-source index row from PostgreSQL 18 (openspec_task_source_index_v1)
  const taskIndexRes = await input.pool.query<{
    snapshot_id: string;
    source_ref: string;
    change_id: string;
    source_line: number;
    task_hash: string;
    identity_status: string;
    canonical_task_key_candidate: string | null;
  }>(
    `SELECT i.snapshot_id, i.source_ref, i.change_id, i.source_line, i.task_hash, i.identity_status, i.canonical_task_key_candidate
     FROM public.openspec_task_source_index_v1 i
     JOIN public.openspec_task_source_snapshots_v1 s ON s.snapshot_id = i.snapshot_id
     WHERE i.source_ref = $1 AND i.archived = false
     ORDER BY s.created_at DESC
     LIMIT 1`,
    [taskView.task.sourceRef],
  );
  const taskSourceIndexRow = taskIndexRes.rows[0] ?? null;

  const taskLineMatch = /#L(\d+)$/.exec(taskView.task.sourceRef);
  const expectedChangeId = taskView.identity.logicalTaskKey.split(':', 1)[0];
  if (!matchesCurrentTaskSourceIndexRowV1(taskSourceIndexRow, {
    sourceRef: taskView.task.sourceRef,
    changeId: expectedChangeId,
    sourceLine: Number(taskLineMatch?.[1] ?? 0),
    taskRevision: taskView.task.revision,
  })) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_TASK_SOURCE_INDEX_MISMATCH' as const,
      blocker: 'NO_EXACT_NONAMBIGUOUS_TASK_SOURCE_INDEX_ROW_MATCHES_CURRENT_WORKBOARD_REVISION',
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      provenChunks: [] as ProvenChunkReadbackV1[],
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  // 2. Domain classification proposal bound to exact task revision
  const classification = classifyDomainTaxonomy({
    sourceRef: taskView.task.sourceRef,
    title: 'OpenSpec task',
    summary: taskView.task.text,
  });
  const domainTupleProposal = buildOkfDomainClassificationBatchV1({
    classification,
    subjectRef: taskView.identity.stableKey,
    subjectKind: 'task',
    sourceRevision: taskView.task.revision,
  });

  // 3. Determine candidate sourceRef(s) to read back from codebase_chunk_index + atlas_packet_chunk_lineage
  const candidateRefs = new Set<string>();
  if (Array.isArray(input.qualifiedCandidateRefs) && input.qualifiedCandidateRefs.length > 0) {
    for (const ref of input.qualifiedCandidateRefs) {
      if (typeof ref === 'string' && ref.trim()) candidateRefs.add(ref.trim());
    }
  } else {
    if (input.targetSourceRef) candidateRefs.add(input.targetSourceRef);
    if (!input.onlyTargetSourceRef) {
      candidateRefs.add(taskView.identity.sourceRef);
      const pathMatches = taskView.task.text.match(/[a-zA-Z0-9_./-]+\.(?:ts|mts|mjs|js|py|md|rs|sql)/g) ?? [];
      for (const m of pathMatches) candidateRefs.add(m);
    }
  }

  const queryParams: unknown[] = [[...candidateRefs]];
  const workspaceClause = input.trustedWorkspaceRevision
    ? `AND b.workspace_revision = $${queryParams.push(input.trustedWorkspaceRevision)}`
    : '';
  const representationClause =
    input.representationId === 'semantic_768_eg2_trt_rtx_v1'
      ? `AND EXISTS (SELECT 1 FROM public.codebase_chunk_eg2_embeddings e WHERE e.source_id = c.id AND e.representation_id = 'semantic_768_eg2_trt_rtx_v1')`
      : `AND (c.content_embedding_768 IS NOT NULL OR EXISTS (SELECT 1 FROM public.codebase_chunk_eg2_embeddings e WHERE e.source_id = c.id AND e.representation_id = 'semantic_768_eg2_trt_rtx_v1'))`;

  const chunkQueryRes = await input.pool.query<{
    source_ref: string;
    packet_key: string;
    canonical_chunk_id: string;
    chunk_row_id: string;
    source_revision: string;
    workspace_revision: string;
    representation_revision: string | null;
    content_hash: string;
    line_start: number | null;
    line_end: number | null;
    content: string | null;
  }>(
    `SELECT DISTINCT ON (l.canonical_chunk_id)
            l.source_ref,
            l.packet_key,
            l.canonical_chunk_id,
            l.chunk_row_id::text AS chunk_row_id,
            l.source_revision,
            b.workspace_revision,
            c.representation_revision,
            c.content_hash,
            c.line_start,
            c.line_end,
            c.content
     FROM public.atlas_packet_chunk_lineage l
     JOIN public.atlas_workspace_source_bindings b
       ON b.canonical_source_ref = l.source_ref
      AND b.source_revision = l.source_revision
     JOIN public.codebase_chunk_index c ON c.id = l.chunk_row_id
     WHERE l.revision_status = 'PROVEN'
       ${representationClause}
       ${workspaceClause}
       AND l.source_ref = ANY($1::text[])
     ORDER BY l.canonical_chunk_id, b.observed_at DESC
     LIMIT 32`,
    queryParams,
  );

  let provenChunks: ProvenChunkReadbackV1[] = [];
  let sourceReadAuthorizationDeniedCount = 0;
  for (const row of chunkQueryRes.rows) {
    let authorized = false;
    try {
      authorized = Boolean(input.authorizeSourceRead && await input.authorizeSourceRead({
        taskId: taskView.identity.stableKey,
        sourceRef: row.source_ref,
        sourceRevision: row.source_revision,
        workspaceRevision: row.workspace_revision,
      }));
    } catch {
      authorized = false;
    }
    if (!authorized) {
      sourceReadAuthorizationDeniedCount += 1;
      continue;
    }
    if (provenChunks.length >= 8) break;

    let diskSha256Matched = false;
    let diskBytes: Uint8Array | null = null;
    try {
      diskBytes = sourceFetchPort.readBytes(row.source_ref);
      if (!diskBytes) continue;
      diskSha256Matched = sha256OfBuffer(diskBytes) === row.source_revision;
    } catch {
      diskSha256Matched = false;
    }
    if (diskSha256Matched) {
      if (!diskBytes) continue;
      provenChunks.push({
        sourceRef: row.source_ref,
        packetKey: row.packet_key,
        canonicalChunkId: row.canonical_chunk_id,
        chunkRowId: row.chunk_row_id,
        sourceRevision: row.source_revision,
        workspaceRevision: row.workspace_revision,
        representationRevision: row.representation_revision,
        contentHash: row.content_hash,
        diskSha256Matched,
        sourceSpan: resolveExactChunkByteSpanV1({
          sourceBytes: diskBytes,
          lineStart: row.line_start,
          lineEnd: row.line_end,
          chunkContent: row.content,
        }),
      });
    }
  }

  if (provenChunks.length === 0) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: sourceReadAuthorizationDeniedCount > 0
        ? 'BLOCKED_SOURCE_READ_AUTHORIZATION' as const
        : 'BLOCKED_NO_ADMITTED_SOURCE_CHUNKS' as const,
      blocker: sourceReadAuthorizationDeniedCount > 0
        ? 'NO_ACTIVE_TASK_SCOPED_SOURCE_READ_GRANT'
        : 'NO_PROVEN_DISK_VERIFIED_CHUNKS_IN_CODEBASE_CHUNK_INDEX',
      sourceReadAuthorizationDeniedCount,
      checkedRefs: [...candidateRefs],
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      domainTupleProposal,
      provenChunks,
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  // 4. Admit candidates through existing Atlas owners (CandidateOrdinalMap -> FeatureSnapshot -> ContextManifest)
  const primary = provenChunks[0]!;
  const workspaceRevision = primary.workspaceRevision;
  if (!/^sha256:[a-f0-9]{64}$/.test(workspaceRevision)
    || provenChunks.some((chunk) => chunk.workspaceRevision !== workspaceRevision)) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_WORKSPACE_REVISION_MISMATCH' as const,
      blocker: 'PROVEN_CHUNKS_DO_NOT_SHARE_A_QUALIFIED_WORKSPACE_REVISION',
      checkedRefs: [...candidateRefs],
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      domainTupleProposal,
      provenChunks,
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  let graphRevision: string | null = null;
  let graphReadbackFailed = false;
  try {
    const graphSnapshotRes = await input.pool.query<CurrentGraphSnapshotReadbackV1>(
      `SELECT status, workspace_revision, source_inventory_revision, graph_revision,
              revision_checksum, node_count, edge_count
       FROM public.atlas_graph_snapshots_v2
       WHERE status = 'VALIDATED'
         AND workspace_revision = $1
         AND graph_revision IS NOT NULL
         AND source_inventory_revision IS NOT NULL
         AND revision_checksum IS NOT NULL
         AND node_count > 0
         AND edge_count > 0
       ORDER BY finalized_at DESC NULLS LAST, created_at DESC
       LIMIT 5`,
      [workspaceRevision],
    );
    graphRevision = resolveCurrentGraphRevisionForWorkspaceV1(graphSnapshotRes.rows, workspaceRevision);
  } catch {
    graphReadbackFailed = true;
  }
  if (!graphRevision) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: graphReadbackFailed
        ? 'BLOCKED_GRAPH_SNAPSHOT_READBACK_FAILED' as const
        : 'BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT' as const,
      blocker: graphReadbackFailed
        ? 'GRAPH_SNAPSHOT_QUERY_FAILED'
        : 'NO_VALIDATED_GRAPH_SNAPSHOT_MATCHES_THE_PROVEN_CHUNK_WORKSPACE_REVISION',
      checkedRefs: [...candidateRefs],
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      domainTupleProposal,
      provenChunks,
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  const representationRevisions = new Set(
    provenChunks.map((chunk) => chunk.representationRevision).filter((value): value is string => Boolean(value)),
  );
  if (representationRevisions.size !== 1
    || provenChunks.some((chunk) => !chunk.representationRevision || !/^sha256:[a-f0-9]{64}$/.test(chunk.representationRevision))) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_REPRESENTATION_REVISION_UNQUALIFIED' as const,
      blocker: 'PROVEN_CHUNKS_DO_NOT_SHARE_A_NONEMPTY_REPRESENTATION_REVISION',
      checkedRefs: [...candidateRefs],
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      domainTupleProposal,
      provenChunks,
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }
  const representationRevision = [...representationRevisions][0]!;

  let canonicalEg2Readbacks: Map<string, CanonicalEg2EvidenceV1> | null = null;
  let canonicalEg2ReadbackFailure: 'PROVIDER_NOT_CONFIGURED' | 'READBACK_FAILED' | 'FP32_DIGEST_MISMATCH' | 'QUALIFICATION_FAILED' | null = null;
  if (!input.readCanonicalEg2Evidence) {
    canonicalEg2ReadbackFailure = 'PROVIDER_NOT_CONFIGURED';
  } else {
    try {
      canonicalEg2Readbacks = qualifyCanonicalEg2ReadbacksV1(
        provenChunks, await input.readCanonicalEg2Evidence(provenChunks),
      );
      if (!canonicalEg2Readbacks) canonicalEg2ReadbackFailure = 'QUALIFICATION_FAILED';
    } catch (error) {
      canonicalEg2ReadbackFailure = error instanceof Error && error.message === 'EG2_CANONICAL_READBACK_FP32_DIGEST_MISMATCH'
        ? 'FP32_DIGEST_MISMATCH' : 'READBACK_FAILED';
    }
  }
  if (!canonicalEg2Readbacks) {
    return {
      schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_NUMERICAL_ARTIFACT' as const,
      blocker: canonicalEg2ReadbackFailure === 'PROVIDER_NOT_CONFIGURED'
        ? 'CANONICAL_EG2_READBACK_PROVIDER_NOT_CONFIGURED'
        : canonicalEg2ReadbackFailure === 'FP32_DIGEST_MISMATCH'
          ? 'CANONICAL_EG2_FP32_DIGEST_MISMATCH'
        : canonicalEg2ReadbackFailure === 'READBACK_FAILED'
          ? 'CANONICAL_EG2_READBACK_FAILED'
          : 'CANONICAL_EG2_READBACK_QUALIFICATION_FAILED',
      numericalArtifactGap: canonicalEg2ReadbackFailure,
      checkedRefs: [...candidateRefs],
      task: taskView.task,
      taskIdentity: taskView.identity,
      taskSourceIndexRow,
      domainTupleProposal,
      provenChunks,
      contextManifest: null,
      errorAgentReplay: null,
      acpProposal: null,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
  }

  let ordinalMap = materializeCandidateOrdinalMap({
    candidates: provenChunks.map((chunk) => ({
      canonicalId: chunk.canonicalChunkId,
      packetKey: chunk.packetKey,
      sourceRef: chunk.sourceRef,
      treeNodeId: null,
      symbolVersionId: null,
      workspaceRevision,
      sourceRevision: chunk.sourceRevision,
      graphRevision,
      semanticRevision: representationRevision,
      degradedIdentity: false,
      evidenceRefs: [chunk.sourceRef, taskView.task.sourceRef],
      representationBindings: [{
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        family: 'EMBEDDINGGEMMA_MRL',
        dimensions: 768,
        modelRevision: canonicalEg2Readbacks.get(chunk.chunkRowId)!.modelArtifactSha256,
        projectionKind: 'NONE',
        sourceRepresentationId: null,
        projectionRevision: null,
        normalized: true,
        available: true,
        availabilityReason: null,
      }],
    })),
    candidateSnapshotRevision: sha256OfBuffer(JSON.stringify({
      schema: 'atlas.task-to-ace-candidate-snapshot.v1',
      taskRevision: taskView.task.revision,
      workspaceRevision,
      graphRevision,
      representationRevision,
      vectorDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.vectorSha256),
      inputDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.inputSha256),
      receiptDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.executionReceiptSha256),
      modelArtifactSha256: canonicalEg2Readbacks.get(provenChunks[0]!.chunkRowId)!.modelArtifactSha256,
      tokenizerSha256: canonicalEg2Readbacks.get(provenChunks[0]!.chunkRowId)!.tokenizerSha256,
      inputRecipeSha256: canonicalEg2Readbacks.get(provenChunks[0]!.chunkRowId)!.inputRecipeSha256,
      canonicalChunkIds: provenChunks.map((chunk) => chunk.canonicalChunkId),
    })),
    workspaceRevision,
    producerRevision: 'task-to-ace-vertical-slice-v1',
  });

  let preAceRetrieval: unknown = null;
  let suppliedGraphAdmission: GraphFeatureSnapshotAdmissionV1 | undefined;
  const parentOrdinalMap = ordinalMap;
  let featureLanesByCanonicalId: Readonly<Record<string, readonly CandidateFeatureLaneV1[]>> = {};
  let qualifiedQuery: QualifiedEg2QueryForCandidatesV1 | undefined;
  let semanticScores: Map<string, number> | null = null;
  try {
    qualifiedQuery = input.resolveQualifiedEg2Query ? await input.resolveQualifiedEg2Query(representationRevision) : input.qualifiedEg2Query;
    if (qualifiedQuery) semanticScores = scoreQualifiedEg2CandidatesV1({ query: qualifiedQuery, workspaceRevision,
      representationRevision, chunks: provenChunks,
      proofs: new Map(provenChunks.map(chunk => [chunk.chunkRowId, canonicalEg2Readbacks!.get(chunk.chunkRowId)!])) });
  } catch {
    return { schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
      status: 'BLOCKED_NUMERICAL_ARTIFACT' as const, blocker: 'QUALIFIED_EG2_QUERY_SCORE_INVALID',
      checkedRefs: [...candidateRefs], task: taskView.task, taskIdentity: taskView.identity,
      contextManifest: null, canonicalAuthority: false as const, writesPerformed: false as const };
  }
  if (input.retrieveBeforeAce) {
    try {
      const retrieval = await input.retrieveBeforeAce({
        taskId: taskView.identity.stableKey,
        chunks: provenChunks,
        ordinalMap,
        workspaceRevision,
        representationRevision,
        modelArtifactSha256: canonicalEg2Readbacks.get(provenChunks[0]!.chunkRowId)!.modelArtifactSha256,
        graphRevision,
        ...(qualifiedQuery ? { expectedQueryVectorSha256: `sha256:${qualifiedQuery.representation.vectorDigest}` } : {}),
      });
      if (qualifiedQuery && retrieval.verifiedQueryVectorSha256 !== `sha256:${qualifiedQuery.representation.vectorDigest}`) {
        throw new Error('TASK_TO_ACE_RETRIEVAL_QUERY_VECTOR_MISMATCH');
      }
      const selectedIds = new Set(retrieval.selectedCanonicalChunkIds);
      if (selectedIds.size === 0 || selectedIds.size !== retrieval.selectedCanonicalChunkIds.length
        || [...selectedIds].some((id) => !ordinalMap.candidates.some((candidate) => candidate.canonicalId === id))) {
        throw new Error('TASK_TO_ACE_PRE_ADMISSION_RETRIEVAL_SELECTION_INVALID');
      }
      const selectedLanes = retrieval.featureLanesByCanonicalId;
      if (Object.keys(selectedLanes).length !== selectedIds.size
        || Object.keys(selectedLanes).some((id) => !selectedIds.has(id))
        || [...selectedIds].some((id) => !Array.isArray(selectedLanes[id]) || selectedLanes[id]!.length === 0)) {
        throw new Error('TASK_TO_ACE_PRE_ADMISSION_RETRIEVAL_LANE_IDENTITY_INVALID');
      }
      featureLanesByCanonicalId = selectedLanes;
      suppliedGraphAdmission = retrieval.graphAdmission;
      provenChunks = provenChunks.filter((chunk) => selectedIds.has(chunk.canonicalChunkId));
      if (provenChunks.length !== selectedIds.size) throw new Error('TASK_TO_ACE_PRE_ADMISSION_RETRIEVAL_CHUNK_SET_MISMATCH');
      const selectedCandidateIds = new Set(selectedIds);
      const subsetCandidateSnapshotRevision = sha256OfBuffer(JSON.stringify({
        schema: 'atlas.task-to-ace-retrieved-candidate-snapshot.v1',
        parentCandidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
        selectedCanonicalChunkIds: [...selectedIds].sort(),
      }));
      ordinalMap = materializeCandidateOrdinalMap({
        candidates: ordinalMap.candidates
          .filter((candidate) => selectedCandidateIds.has(candidate.canonicalId))
          .map(({ schema: _schema, candidateOrdinal: _ordinal, candidateSnapshotRevision: _snapshot, ...candidate }) => candidate),
        candidateSnapshotRevision: subsetCandidateSnapshotRevision,
        workspaceRevision,
        producerRevision: 'task-to-ace-vertical-slice-v1-search-selected',
      });
      preAceRetrieval = retrieval.receipt;
    } catch {
      return {
        schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
        status: 'BLOCKED_RETRIEVAL' as const,
        blocker: 'PRE_ADMISSION_SEARCHRUNTIME_RETRIEVAL_OR_SELECTION_FAILED',
        checkedRefs: [...candidateRefs],
        task: taskView.task,
        taskIdentity: taskView.identity,
        taskSourceIndexRow,
        domainTupleProposal,
        provenChunks,
        contextManifest: null,
        errorAgentReplay: null,
        acpProposal: null,
        canonicalAuthority: false as const,
        writesPerformed: false as const,
      };
    }
  }

  // Ordinals are assigned by the canonical map's byte ordering, not by the
  // database's collation or the incoming retrieval order.
  const chunksByCanonicalId = new Map(provenChunks.map((chunk) => [chunk.canonicalChunkId, chunk]));
  provenChunks = ordinalMap.candidates.map((candidate) => {
    const chunk = chunksByCanonicalId.get(candidate.canonicalId);
    if (!chunk) throw new Error('TASK_TO_ACE_ORDINAL_CHUNK_MISMATCH');
    return chunk;
  });

  if (semanticScores) {
    const selectedScores = new Map([...semanticScores].filter(([id]) => provenChunks.some(chunk => chunk.canonicalChunkId === id)));
    semanticScores = selectedScores;
  }
  const featureRevision = sha256OfBuffer(JSON.stringify({
    schema: 'atlas.task-to-ace-feature-snapshot.v1',
    taskRevision: taskView.task.revision,
    workspaceRevision,
    graphRevision,
    representationRevision,
    vectorDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.vectorSha256),
    inputDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.inputSha256),
    receiptDigests: provenChunks.map((chunk) => canonicalEg2Readbacks.get(chunk.chunkRowId)!.executionReceiptSha256),
    queryRepresentation: qualifiedQuery?.representation ?? null,
    sourceRevisions: provenChunks.map((chunk) => chunk.sourceRevision),
    candidateSetChecksum: createHash('sha256').update(provenChunks.map((c) => c.canonicalChunkId).join(',')).digest('hex'),
  }));
  const sourceRevChecksum = createHash('sha256')
    .update(provenChunks.map((c) => c.sourceRevision).join(','))
    .digest('hex');
  const candidateSetChecksum = createHash('sha256')
    .update(provenChunks.map((c) => c.canonicalChunkId).join(','))
    .digest('hex');

  let graphAdmission: GraphFeatureSnapshotAdmissionV1 | undefined;
  if (suppliedGraphAdmission && graphRevision) {
    graphAdmission = bindTaskGraphAdmissionV1({
      supplied: suppliedGraphAdmission, parentOrdinalMap, ordinalMap, workspaceRevision, graphRevision,
    });
  }
  const graphRows = new Map(graphAdmission?.rows.map(row => [row.packetKey, row]) ?? []);

  const featureAdmission = admitCurrentCandidateFeatureSnapshotV1({
    ordinalMap,
    rows: provenChunks.map((chunk, idx) => ({
      schema: 'atlas.candidate-feature-row.v1',
      candidateOrdinal: idx,
      canonicalId: chunk.canonicalChunkId,
      packetKey: chunk.packetKey,
      sourceRef: chunk.sourceRef,
      treeNodeId: null,
      symbolVersionId: null,
      workspaceRevision,
      sourceRevision: chunk.sourceRevision,
      graphRevision,
      semanticRevision: representationRevision,
      semanticRelevance: semanticScores?.get(chunk.canonicalChunkId) ?? null,
      graphAuthority: graphRows.get(chunk.packetKey)?.pagerank ?? null,
      featureRevision,
      representationBindings: ordinalMap.candidates[idx]!.representationBindings,
      degradedIdentity: ordinalMap.candidates[idx]!.degradedIdentity,
      laneMask: [...new Set([...(featureLanesByCanonicalId[chunk.canonicalChunkId] ?? []).filter(lane => lane !== 'graph'),
        ...(graphRows.get(chunk.packetKey)?.pagerank != null ? ['graph' as const] : []),
        ...(semanticScores?.has(chunk.canonicalChunkId) ? ['semantic' as const] : [])])],
      evidenceRefs: [chunk.sourceRef, taskView.task.sourceRef],
    })),
    featureRevision,
    producerRevision: 'task-to-ace-vertical-slice-v1',
    sourceRevisionSetChecksum: sourceRevChecksum,
    candidateSetChecksum,
    sourceChunkCohortStatus: 'REVISION_QUALIFIED',
    semanticCohortStatus: 'ADMITTED',
    graphFeatureStatus: [...graphRows.values()].some(row => row.pagerank !== null) ? 'ADMITTED' : 'UNAVAILABLE',
  });

  const contextAdmission = admitCurrentAceContextManifestV1({
    featureAdmission,
    requestId: `request:${taskView.identity.stableKey}`,
    tokenBudget: input.tokenBudget ?? 512,
    retrievalPolicyRevision: 'retrieval-policy-v1',
    acePlaybookRevision: 'ace-playbook-v1',
    representationRevision,
    modelRevision: 'deterministic-planner-v1',
    promptTemplateRevision: 'error-agent-prompt-v1',
    graphRevision,
  });
  if (contextAdmission.status !== 'ADMITTED' || contextAdmission.manifest === null) {
    throw new Error(`ACE_CONTEXT_MANIFEST_BLOCKED:${contextAdmission.reason ?? 'UNKNOWN'}`);
  }
  const contextManifest = contextAdmission.manifest;
  const contextChecksum = contextManifestChecksumV1(contextManifest);

  // 5. P1: Bounded Error-Agent Workflow + Tool Execution Receipt + ACP Task Receipt Binding
  const registry = buildCapabilityRegistryV1();
  const capability = registry.entries[0]!;
  const policy = {
    policyRevision: 'read-only-policy-v1',
    allowedCapabilityIds: [capability.capabilityId],
    allowedMutationClasses: ['READ_ONLY'] as const,
    maxToolCalls: 1,
  };
  const executionId = `execution:${taskView.identity.stableKey}`;
  const runtime = PrimeAgentRuntimeV1Schema.parse({
    schema: 'atlas.prime-agent-runtime.v1',
    requestId: `request:${taskView.identity.stableKey}`,
    executionId,
    contextManifestChecksum: contextChecksum,
    policyRevision: policy.policyRevision,
    capabilityRegistryRevision: registry.registryRevision,
    toolRegistryRevision: registry.toolRegistryRevision,
    maxSteps: 1,
    maxToolCalls: 1,
    maxTokens: 512,
    state: 'PLAN',
    canonicalAuthority: false,
  });

  const planReceipt = acceptAgentPlanV1({
    requestId: runtime.requestId,
    executionId,
    planRevision: 'plan-v1',
    planChecksum: sha256OfBuffer(`${taskView.task.revision}:${contextChecksum}`),
    consumedActionIds: ['PLAN_STEP_0'],
    planningActionIds: ['PLAN_STEP_0'],
    allowedNextActionIds: [capability.capabilityId],
  });

  const proposal = buildAgentActionProposalV1({
    executionId,
    stepOrdinal: 0,
    capability,
    registry,
    arguments: { sourceRef: primary.sourceRef, sourceSymbol: 'slice_target' },
    evidenceRefs: [primary.sourceRef],
    proposerModelRevision: 'deterministic-planner-v1',
    contextManifestChecksum: contextChecksum,
  });

  const replayManifest = buildAgentReplayManifestV1({
    workspaceRevision,
    sourceSnapshotChecksum: `sha256:${contextManifest.identityInput.evidenceRevisions.sourceRevision}`,
    contextManifestChecksum: contextChecksum,
    capabilityRegistryRevision: registry.registryRevision,
    toolRegistryRevision: registry.toolRegistryRevision,
    primeAgentRevision: 'prime-agent-v1',
    plannerRevision: 'deterministic-planner-v1',
    modelRevision: 'deterministic-planner-v1',
    adapterRevision: 'no-adapter-v1',
    tokenizerRevision: 'UNRESOLVED_NO_MODEL_INFERENCE',
    policyRevision: policy.policyRevision,
    expectedSequence: [{
      stepOrdinal: 0,
      capabilityId: capability.capabilityId,
      capabilityRevision: capability.capabilityRevision,
      toolId: capability.toolId,
      toolRevision: capability.toolRevision,
      transport: 'local',
    }],
  });

  const resolvedNeighborhood = resolveErrorNeighborhood({
    errorId: `error:${taskView.identity.stableKey}`,
    errorClass: 'TS2345',
    sourceOrdinal: 0,
    symbolOrdinal: 1,
    domainOrdinal: 2,
    topologyCell: [0, 0, 0, 0],
    callerOrdinals: [3],
    testOrdinals: [4],
  });

  const replay = await runReadOnlyAgentReplayV1({
    manifest: replayManifest,
    runtime,
    proposal,
    registry,
    policy,
    contextAdmission,
    fixture: {
      sourceRef: primary.sourceRef,
      sourceSymbol: 'slice_target',
      directCallers: ['caller:vertical_slice_0'],
      tests: ['test:vertical_slice_0'],
      neighborhood: resolvedNeighborhood,
    },
    now: () => '2026-11-22T18:30:00.000Z',
  });

  const acpProposal = await buildAcpErrorFixProposalWithReceiptV1({
    relativePath: primary.sourceRef,
    errorSignature: input.errorSignature ?? 'TS2345: vertical-slice-repair-proposal',
    targetAgent: 'a2a-error-fixer',
    workboardTaskRef: {
      schema: 'atlas.openspec-workboard-task-ref.v1',
      workboardTaskId: taskView.identity.workboardTaskId,
      stableKey: taskView.identity.stableKey,
      logicalTaskKey: taskView.identity.logicalTaskKey,
      taskRevision: taskView.task.revision,
      sourceRef: taskView.identity.sourceRef,
      sourceFileSha256: taskView.identity.sourceFileSha256,
      workboardSnapshotSha256: taskView.identity.workboardSnapshotSha256,
      workboardGeneratedAt: new Date().toISOString(),
      currentHead: 'HEAD',
      status: 'CAPTURE_ASSERTED_SOURCE_CURRENT_LINK',
      dispatchRevalidation: 'REQUIRED',
      authority: 'PROPOSAL_REFERENCE_ONLY',
      canonicalAuthority: false,
    },
  }, 'task-to-ace-vertical-slice-v1');

  return {
    schema: 'atlas.task-to-ace-vertical-slice.v1' as const,
    status: 'ADMITTED_AND_REPLAYED' as const,
    task: taskView.task,
    taskIdentity: taskView.identity,
    taskSourceIndexRow,
    domainTupleProposal,
    provenChunks,
    preAceRetrieval,
    // Expose the exact sealed population used by feature/ACE admission so downstream
    // read-only consumers can join by canonical ordinal and checksum, never by row order.
    ordinalMap,
    graphRevision,
    representationRevision,
    contextManifest,
    planReceipt,
    errorAgentReplay: {
      executionMode: 'LOCAL_FIXTURE' as const,
      receiptOutputChecksum: replay.receipts[0]!.outputChecksum,
      receiptEnvelopeChecksum: replay.receipts[0]!.envelopeChecksum,
      closedStatus: replay.finalState,
      completedSteps: replay.completedSteps,
    },
    acpProposal,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
  };
}
