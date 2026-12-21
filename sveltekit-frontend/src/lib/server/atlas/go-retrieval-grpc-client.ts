/**
 * Go Retrieval gRPC Client Adapter — Typed bridge to Go data plane.
 * Handles service discovery, channel lifecycle, and protobuf marshalling.
 * Fallback to HTTP/JSON for debugging or when gRPC unavailable.
 */

import { Metadata } from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AtlasRuntimeContext, assertAtlasRuntimeRevisionQualified, RuntimeToolReceiptV1Schema, type RuntimeToolReceiptV1 } from './atlas-runtime-context';
import { pool } from '$lib/server/db/client.js';
import { ENV } from '$lib/server/env.server.js';
import { verifyCandidateArpcV1, type CandidateArpcIdentityV1 } from './transport/qualified-candidate-arpc-v1.js';

import { readGoOrdinalScopeV1, type GoOrdinalReadFenceV1 as OrdinalReadFence } from './retrieval/go-ordinal-read-fence-v1.js';

interface RetrievalServiceClient {
  getSemanticAstPackets(
    request: Record<string, unknown>,
    metadata: Metadata,
    options: { deadline: Date },
    callback: (error: Error | null, response?: Record<string, any>) => void
  ): { cancel?: () => void };
  searchCodebase(
    request: Record<string, unknown>,
    metadata: Metadata,
    options: { deadline: Date },
    callback: (error: Error | null, response?: Record<string, any>) => void
  ): { cancel?: () => void };
  close(): void;
}

type RetrievalLane = 'DENSE' | 'SPARSE' | 'GRAPH' | 'SYMBOL' | 'TEMPORAL' | 'CENTROID';

interface EvidenceRef {
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  contentHash: string;
  denseScore?: number;
  sparseScore?: number;
  graphScore?: number;
  rerankScore?: number;
  candidateId?: string;
  candidateOrdinal?: number;
  representationId?: string;
  representationRevision?: string;
}

interface RetrieveResponse {
  retrievalId: string;
  workspaceRevision: string;
  evidence: EvidenceRef[];
  receipt?: RuntimeToolReceiptV1;
  ordinalReadFence?: {
    runId: string;
    ordinalMapChecksum: string;
    workspaceHeadRevision: string;
    graphWatermark: string;
    dagEpoch: string;
    outboxSequence: string;
    candidateSnapshotChecksum: string;
  };
}

// Match Go's length-prefixed UTF-8 encoding. The order is the returned rank
// order; projection point IDs never participate in this identity digest.
export { goCodebaseCandidateSnapshotChecksumV1, verifyGoCodebasePassReceiptV1 } from './retrieval/go-codebase-receipt-v1.js';
import { verifyGoCodebasePassReceiptV1 } from './retrieval/go-codebase-receipt-v1.js';
import { verifyGoSemanticAstReceiptV1 } from './retrieval/go-semantic-ast-receipt-v1.js';

interface ContextPacket {
  prompt: string;
  evidence: Record<string, unknown>[];
  metadata: Record<string, unknown>;
  tokenCount: number;
  receipt?: RuntimeToolReceiptV1;
}

interface ValidationResult {
  valid: boolean;
  status: 'PASS' | 'WARN' | 'FAIL';
  errors: string[];
  receipt?: RuntimeToolReceiptV1;
}

// ─────────────────────────────────────────────────────────────────────────
// Channel Management
// ─────────────────────────────────────────────────────────────────────────

let globalClient: RetrievalServiceClient | null = null;
let globalClientUrl: string | null = null;

export async function getRetrievalGrpcClient(): Promise<RetrievalServiceClient> {
  const url = ENV.RETRIEVAL_GRPC_URL || '127.0.0.1:50053';

  if (globalClient && globalClientUrl === url) {
    return globalClient;
  }

  globalClient?.close();
  const grpc = await import('@grpc/grpc-js');
  const protoLoader = await import('@grpc/proto-loader');
  const protoCandidates = [
    path.resolve(process.cwd(), '../proto/active/retrieval.proto'),
    path.resolve(process.cwd(), 'proto/active/retrieval.proto'),
    path.resolve(process.cwd(), '../../proto/active/retrieval.proto'),
  ];
  const protoPath = protoCandidates.find((candidate) => existsSync(candidate));
  if (!protoPath) throw new Error('RETRIEVAL_PROTO_NOT_FOUND');
  const packageDefinition = await protoLoader.load(protoPath, {
    includeDirs: [path.dirname(protoPath), path.dirname(path.dirname(protoPath))],
    keepCase: false,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const descriptor = grpc.loadPackageDefinition(packageDefinition) as any;
  const RetrievalService = descriptor.yorha?.retrieval?.RetrievalService;
  if (!RetrievalService) throw new Error('RETRIEVAL_SERVICE_PROTO_DESCRIPTOR_MISSING');
  globalClient = new RetrievalService(url, grpc.credentials.createInsecure()) as RetrievalServiceClient;
  globalClientUrl = url;

  return globalClient;
}

export async function closeRetrievalGrpcClient(): Promise<void> {
  globalClient?.close();
  globalClient = null;
  globalClientUrl = null;
}

/** Read-only, scoped AST evidence. Refusals propagate to the caller. */
export async function getSemanticAstFromGoV1(runtime: AtlasRuntimeContext, sourceRef: string,
  options: { authToken?: string; signal?: AbortSignal; limit?: number; deadlineMs?: number } = {}) {
  assertAtlasRuntimeRevisionQualified(runtime);
  if (!runtime.sourceRevision || !sourceRef || (options.limit !== undefined &&
      (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 64))) {
    throw new Error('GO_AST_SCOPE_INVALID');
  }
  options.signal?.throwIfAborted();
  const bearer = options.authToken ?? ENV.SERVICE_AUTH_TOKEN;
  if (!bearer?.trim()) throw new Error('GO_AST_AUTH_REQUIRED');
  const client = await getRetrievalGrpcClient();
  const metadata = new Metadata();
  metadata.add('authorization', `Bearer ${bearer.trim()}`);
  const toolCallId = runtime.correlationId ?? randomUUID();
  return await new Promise<ReturnType<typeof verifyGoSemanticAstReceiptV1>>((resolve, reject) => {
    let call: { cancel?: () => void } | undefined;
    const abort = () => { call?.cancel?.(); reject(new Error('ATLAS_GRPC_CALL_ABORTED')); };
    const finish = () => options.signal?.removeEventListener('abort', abort);
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) { finish(); abort(); return; }
    call = client.getSemanticAstPackets({ sourceRef, packetKey: runtime.packetKey, limit: options.limit ?? 16,
      atlasContext: { toolCallId, runId: runtime.runId, workspaceId: runtime.workspaceId,
        workspaceRevision: runtime.workspaceRevision, packetKey: runtime.packetKey,
        packetRevision: runtime.packetRevision, sourceRevision: runtime.sourceRevision } }, metadata,
      { deadline: new Date(Date.now() + (options.deadlineMs ?? 10000)) }, (error, result) => {
        finish();
        if (error) { reject(error); return; }
        try { resolve(verifyGoSemanticAstReceiptV1(result, { ...runtime, toolCallId, sourceRef })); }
        catch (failure) { reject(failure); }
      });
  });
}

// ─────────────────────────────────────────────────────────────────────────
// API Wrapper — Forward runtime context to Go service
// ─────────────────────────────────────────────────────────────────────────

export async function retrieveFromGo(
  runtime: AtlasRuntimeContext,
  query: string,
  options?: {
    topK?: number;
    lanes?: RetrievalLane[];
    deadlineMs?: number;
    signal?: AbortSignal;
    authToken?: string;
    disableHttpFallback?: boolean;
    ordinalFence?: OrdinalReadFence;
    projectionRevision?: string;
    representationId?: string;
    candidateArpcCompression?: 'none' | 'zlib';
  }
): Promise<RetrieveResponse> {
  assertAtlasRuntimeRevisionQualified(runtime);
  if (options?.signal?.aborted) {
    throw new Error('ATLAS_GRPC_CALL_ABORTED');
  }
  if (options?.candidateArpcCompression && !options.ordinalFence) {
    throw new Error('ATLAS_GO_CANDIDATE_ARPC_FENCE_REQUIRED');
  }
  const ordinalScope = options?.ordinalFence ? await readGoOrdinalScopeV1(options.ordinalFence, runtime.workspaceId, runtime.workspaceRevision) : null;
  try {
    const client = await getRetrievalGrpcClient();
    const metadata = new Metadata();
    metadata.add('workspace-revision', runtime.workspaceRevision);
    metadata.add('run-id', runtime.runId);
    metadata.add('packet-key', runtime.packetKey);
    metadata.add('packet-revision', runtime.packetRevision);
    const bearer = options?.authToken ?? ENV.SERVICE_AUTH_TOKEN;
    if (bearer && bearer.trim().length > 0) {
      metadata.add('authorization', `Bearer ${bearer.trim()}`);
    }
    const deadlineMs = options?.deadlineMs ?? 10_000;
    const response = await new Promise<Record<string, any>>((resolve, reject) => {
      let settled = false;
      const call = client.searchCodebase(
        {
          query,
          limit: options?.topK ?? 12,
          projectionRevision: options?.projectionRevision ?? '',
          representationId: options?.representationId ?? '',
          candidateArpcCompression: options?.candidateArpcCompression ?? '',
          sourceRefs: ordinalScope ? Object.keys(ordinalScope.revisionByRef) : [],
          sourceRevisionByRef: ordinalScope?.revisionByRef ?? {},
          packetKeys: ordinalScope?.packetKeys ?? [],
          atlasContext: {
            toolCallId: runtime.correlationId ?? randomUUID(),
            runId: runtime.runId,
            workspaceId: runtime.workspaceId,
            workspaceRevision: runtime.workspaceRevision,
            packetKey: runtime.packetKey,
            packetRevision: runtime.packetRevision,
            sourceRevision: runtime.sourceRevision ?? '',
          },
        },
        metadata,
        { deadline: new Date(Date.now() + deadlineMs) },
        (error, result) => {
          if (settled) return;
          settled = true;
          error ? reject(error) : resolve(result ?? {});
        },
      );
      if (options?.signal) {
        const onAbort = () => {
          if (settled) return;
          settled = true;
          call?.cancel?.();
          reject(new Error('ATLAS_GRPC_CALL_ABORTED'));
        };
        if (options.signal.aborted) {
          onAbort();
        } else {
          options.signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });
    const receipt = response.receipt;
    if (receipt?.validationStatus === 'PASS') {
      verifyGoCodebasePassReceiptV1(receipt, response.chunks ?? [], runtime);
    }
    const mappedReceipt = mapGoReceiptV2(receipt ? {
      schema: receipt.schema,
      receipt_id: receipt.receiptId,
      receipt_checksum: receipt.receiptChecksum,
      tool_call_id: receipt.toolCallId,
      tool_name: receipt.toolName,
      run_id: receipt.runId,
      workspace_id: receipt.workspaceId,
      workspace_revision: receipt.workspaceRevision,
      packet_key: receipt.packetKey,
      packet_revision: receipt.packetRevision,
      source_revision: receipt.sourceRevision,
      succeeded: receipt.succeeded,
      error_code: receipt.errorCode,
      retrieval_confidence: receipt.retrievalConfidence,
      evidence_count: receipt.evidenceCount,
      validation_status: receipt.validationStatus,
      output_checksum: receipt.outputChecksum,
      writes_performed: receipt.writesPerformed,
      canonical_authority: receipt.canonicalAuthority,
    } : undefined);
    const chunks = response.receipt?.validationStatus === 'PASS' ? response.chunks ?? [] : [];
    if (options?.ordinalFence) {
      const currentScope = await readGoOrdinalScopeV1(options.ordinalFence, runtime.workspaceId, runtime.workspaceRevision);
      for (const chunk of chunks) {
        const row = currentScope.byId.get(chunk.candidateId);
        if (!row || row.candidateOrdinal !== chunk.candidateOrdinal || row.packetKey !== chunk.packetKey ||
          row.sourceRef !== chunk.sourceRef || row.sourceRevision !== chunk.sourceRevision ||
          row.workspaceRevision !== chunk.workspaceRevision || chunk.canonicalLineageStatus !== 'QUALIFIED' ||
          !row.semanticRevision || row.semanticRevision !== chunk.representationRevision ||
          !row.representationBindings.some(binding => binding.available &&
            binding.representationId === chunk.representationId)) {
          throw new Error('ATLAS_GO_ORDINAL_CANDIDATE_REJECTED');
        }
      }
    }
    if (options?.candidateArpcCompression) {
      if (response.receipt?.validationStatus !== 'PASS') {
        throw new Error('ATLAS_GO_CANDIDATE_ARPC_RECEIPT_REQUIRED');
      }
      for (const chunk of chunks) {
        await verifyCandidateArpcV1(chunk.candidateArpc, chunk as CandidateArpcIdentityV1, options.candidateArpcCompression);
      }
    }
    const evidence = chunks.filter((chunk: Record<string, any>) => (
      typeof chunk.packetKey === 'string' && chunk.packetKey.trim().length > 0 &&
      typeof chunk.sourceRef === 'string' && chunk.sourceRef.trim().length > 0 &&
      typeof chunk.contentHash === 'string' && chunk.contentHash.trim().length > 0 &&
      chunk.workspaceRevision === runtime.workspaceRevision &&
      typeof chunk.sourceRevision === 'string' && chunk.sourceRevision.trim().length > 0 &&
      (runtime.sourceRevision === undefined || runtime.sourceRevision === '' || chunk.sourceRevision === runtime.sourceRevision) &&
      typeof chunk.candidateId === 'string' && chunk.candidateId.trim().length > 0
      && chunk.canonicalLineageStatus === 'QUALIFIED'
    ));
    if (response.receipt?.validationStatus !== 'PASS') {
      console.warn('[go-retrieval] SearchCodebase returned a non-qualified receipt', {
        validationStatus: response.receipt?.validationStatus ?? 'MISSING',
        errorCode: response.receipt?.errorCode ?? null,
        returnedChunks: response.chunks?.length ?? 0,
      });
    } else if ((response.chunks?.length ?? 0) > 0 && evidence.length === 0) {
      console.warn('[go-retrieval] SearchCodebase hits failed revision/identity admission', {
        returnedChunks: response.chunks.length,
        rejectedChunks: response.chunks.length,
        workspaceRevision: runtime.workspaceRevision,
      });
    }
    return {
      retrievalId: `go-grpc:${runtime.runId}:${Date.now()}`,
      workspaceRevision: runtime.workspaceRevision,
      ordinalReadFence: options?.ordinalFence && response.receipt?.validationStatus === 'PASS' ? {
        runId: runtime.runId,
        ordinalMapChecksum: options.ordinalFence.state.ordinalMap.ordinalMapChecksum,
        workspaceHeadRevision: options.ordinalFence.state.head.workspaceHeadRevision,
        graphWatermark: options.ordinalFence.state.graphWatermark,
        dagEpoch: options.ordinalFence.state.dagEpoch,
        outboxSequence: options.ordinalFence.state.head.lastEventSequence.toString(),
        candidateSnapshotChecksum: response.receipt.outputChecksum ?? '',
      } : undefined,
      evidence: evidence.map((chunk: Record<string, any>): EvidenceRef => ({
        packetKey: chunk.packetKey,
        sourceRef: chunk.sourceRef,
        sourceRevision: chunk.sourceRevision,
        contentHash: chunk.contentHash,
        candidateId: chunk.candidateId,
        candidateOrdinal: chunk.candidateOrdinal,
        representationId: chunk.representationId,
        representationRevision: chunk.representationRevision,
        denseScore: typeof chunk.score === 'number' ? chunk.score : undefined,
      })),
      receipt: mappedReceipt,
    };
  } catch (err) {
    if (
      options?.disableHttpFallback ||
      options?.signal?.aborted ||
      (err instanceof Error && err.message.startsWith('ATLAS_GO_CANDIDATE_SNAPSHOT_')) ||
      options?.ordinalFence || options?.candidateArpcCompression ||
      options?.projectionRevision || options?.representationId ||
      (err instanceof Error && err.message === 'ATLAS_GRPC_CALL_ABORTED')
    ) {
      throw err;
    }
    console.error('gRPC retrieval failed, falling back to HTTP:', err);
    return retrieveFromGoHttp(runtime, query, options);
  }
}

export async function buildContextFromGo(
  runtime: AtlasRuntimeContext,
  packetKeys: string[],
  maxTokens?: number
): Promise<ContextPacket> {
  assertAtlasRuntimeRevisionQualified(runtime);
  return buildContextFromGoHttp(runtime, packetKeys, maxTokens);
}

export async function validatePacketFromGo(
  runtime: AtlasRuntimeContext,
  packetKey: string,
  proposedChange: Record<string, unknown>
): Promise<ValidationResult> {
  assertAtlasRuntimeRevisionQualified(runtime);
  return validatePacketFromGoHttp(runtime, packetKey, proposedChange);
}

// ─────────────────────────────────────────────────────────────────────────
// HTTP/JSON Fallback
// ─────────────────────────────────────────────────────────────────────────

/**
 * Real shape of `POST /search/codebase` on the live `legal-ai-go-retrieval` service (verified
 * live 2026-09-08, not guessed from the .proto alone. This is the HTTP JSON
 * representation emitted by the service; it is not evidence that the service
 * uses the ProtoJSON runtime serializer. Its keys are snake_case, while
 * canonical ProtoJSON defaults to lowerCamelCase. See `proto/active/retrieval.proto`
 * (`CodebaseSearchResponse`/`CodebaseChunk`) for the source contract this mirrors.
 */
interface GoCodebaseChunkHttp {
  chunk_id: string;
  file_path: string;
  score?: number;
  packet_key?: string;
  source_revision?: string;
  source_ref?: string;
  content_hash?: string;
  candidate_id?: string;
  candidate_ordinal?: number;
  workspace_revision?: string;
  representation_id?: string;
  representation_revision?: string;
  canonical_lineage_status?: string;
}
interface GoCodebaseSearchResponseHttp {
  chunks?: GoCodebaseChunkHttp[];
  total_ms?: number;
  receipt?: GoToolReceiptV2Http;
}

interface GoToolReceiptV2Http {
  schema?: string;
  tool_call_id?: string;
  tool_name?: string;
  run_id?: string;
  workspace_id?: string;
  workspace_revision?: string;
  packet_key?: string;
  packet_revision?: string;
  source_revision?: string;
  succeeded?: boolean;
  retrieval_confidence?: number;
  evidence_count?: number;
  validation_status?: string;
  output_checksum?: string;
  error_code?: string;
  canonical_authority?: boolean;
  writes_performed?: boolean;
  receipt_id?: string;
  receipt_checksum?: string;
}

function mapGoReceiptV2(receipt: GoToolReceiptV2Http | undefined): RuntimeToolReceiptV1 | undefined {
  if (!receipt) return undefined;
  const rawStatus = receipt.validation_status;
  const normalizedStatus =
    rawStatus === 'REVIEW_REQUIRED'
      ? 'WARN'
      : rawStatus === 'UNAVAILABLE'
        ? 'FAIL'
        : rawStatus;
  const parsed = RuntimeToolReceiptV1Schema.safeParse({
    schema: 'atlas.runtime-tool-receipt.v1',
    receiptId: receipt.receipt_id,
    receiptChecksum: receipt.receipt_checksum,
    toolCallId: receipt.tool_call_id,
    toolName: receipt.tool_name,
    runId: receipt.run_id,
    workspaceId: receipt.workspace_id,
    packetKey: receipt.packet_key,
    workspaceRevision: receipt.workspace_revision,
    packetRevision: receipt.packet_revision,
    sourceRevision: receipt.source_revision || null,
    succeeded: receipt.succeeded,
    errorCode: receipt.error_code ?? null,
    retrievalConfidence: receipt.retrieval_confidence ?? null,
    evidenceCount: receipt.evidence_count,
    validationStatus: normalizedStatus,
    outputChecksum: receipt.output_checksum ?? null,
    writesPerformed: receipt.writes_performed,
    canonicalAuthority: receipt.canonical_authority,
  });
  return parsed.success ? parsed.data : undefined;
}

async function retrieveFromGoHttp(
  runtime: AtlasRuntimeContext,
  query: string,
  options?: { topK?: number; lanes?: RetrievalLane[]; authToken?: string; signal?: AbortSignal }
): Promise<RetrieveResponse> {
  // NOTE: no real Go-service route exists for the original RetrieveRequest/RetrieveResponse
  // gRPC contract (runId/threadId/lanes/tokenBudget) -- the .proto's actual HTTP surface only
  // exposes /search/codebase, /search/evidence, /search/research, /search/bm25, /stats, /health
  // (confirmed live against `services/go-retrieval-service/main.go`'s mux.HandleFunc calls).
  // /search/codebase is the closest real match for a dense codebase-retrieval request; this
  // fallback calls it directly rather than a fictional /retrieval/retrieve endpoint that has
  // never existed on this service, and maps its real response shape into RetrieveResponse.
  const base = ENV.GO_RETRIEVAL_HTTP_URL;
  if (!base) throw new Error('GO_RETRIEVAL_HTTP_UNAVAILABLE');
  const url = new URL('/search/codebase', base);
  const bearer = options?.authToken ?? ENV.SERVICE_AUTH_TOKEN;

  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'workspace-revision': runtime.workspaceRevision,
      'run-id': runtime.runId,
      ...(bearer?.trim() ? { authorization: `Bearer ${bearer.trim()}` } : {}),
    },
    signal: options?.signal,
    body: JSON.stringify({
      query,
      limit: options?.topK ?? 12,
      atlas_context: {
        tool_call_id: runtime.correlationId ?? '',
        run_id: runtime.runId,
        workspace_id: runtime.workspaceId,
        workspace_revision: runtime.workspaceRevision,
        packet_key: runtime.packetKey,
        packet_revision: runtime.packetRevision,
        source_revision: runtime.sourceRevision ?? '',
      },
      workspace_revision: runtime.workspaceRevision,
      packet_revision: runtime.packetRevision,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Go Retrieval HTTP failed: ${response.status} ${await response.text()}`
    );
  }

  const body: GoCodebaseSearchResponseHttp = await response.json();
  const chunks = body.chunks ?? [];
  if (body.receipt?.validation_status === 'PASS') {
    const r = body.receipt;
    verifyGoCodebasePassReceiptV1({
      schema: r.schema, receiptId: r.receipt_id, receiptChecksum: r.receipt_checksum,
      toolCallId: r.tool_call_id, toolName: r.tool_name,
      runId: r.run_id, workspaceId: r.workspace_id, workspaceRevision: r.workspace_revision,
      packetKey: r.packet_key, packetRevision: r.packet_revision, sourceRevision: r.source_revision,
      succeeded: r.succeeded, evidenceCount: r.evidence_count, validationStatus: r.validation_status,
      outputChecksum: r.output_checksum, errorCode: r.error_code,
      writesPerformed: r.writes_performed ?? false, canonicalAuthority: r.canonical_authority ?? false,
    }, chunks.map(c => ({
      candidateId: c.candidate_id ?? '', candidateOrdinal: c.candidate_ordinal ?? 0,
      packetKey: c.packet_key ?? '', sourceRef: c.source_ref ?? '', sourceRevision: c.source_revision ?? '',
      workspaceRevision: c.workspace_revision ?? '', contentHash: c.content_hash ?? '',
      representationId: c.representation_id ?? '', representationRevision: c.representation_revision ?? '',
      canonicalLineageStatus: c.canonical_lineage_status ?? '', score: c.score ?? 0,
    })), runtime);
  }

  // A transport chunk ID is a projection identifier, never a packet identity.
  // Drop hits without an explicit canonical packet_key rather than inventing
  // one from a chunk ID, file path, or transport position.
  const qualifiedChunks = body.receipt?.validation_status === 'PASS' ? chunks.filter((c) => (
    typeof c.packet_key === 'string' && c.packet_key.trim().length > 0 &&
    typeof c.source_ref === 'string' && c.source_ref.trim().length > 0 &&
    typeof c.content_hash === 'string' && c.content_hash.trim().length > 0 &&
    typeof c.source_revision === 'string' && c.source_revision.trim().length > 0 &&
    c.canonical_lineage_status === 'QUALIFIED' && typeof c.candidate_id === 'string' && c.candidate_id.length > 0 &&
    (runtime.sourceRevision === undefined || runtime.sourceRevision === '' || c.source_revision === runtime.sourceRevision)
  )) : [];

  return {
    retrievalId: `go-http:${runtime.runId}:${Date.now()}`,
    workspaceRevision: runtime.workspaceRevision,
    evidence: qualifiedChunks.map((c): EvidenceRef => ({
      packetKey: c.packet_key!,
      sourceRef: c.source_ref!,
      sourceRevision: c.source_revision!,
      contentHash: c.content_hash!,
      candidateId: c.candidate_id,
      candidateOrdinal: c.candidate_ordinal,
      representationId: c.representation_id,
      representationRevision: c.representation_revision,
      denseScore: c.score,
    })),
    receipt: mapGoReceiptV2(body.receipt),
  };
}

/**
 * Was a fictional Go-service HTTP route (`/context/build`) that never existed on the live
 * `legal-ai-go-retrieval` service (confirmed 2026-09-08 against `services/go-retrieval-service/
 * main.go`'s full route table: only `/search/{evidence,research,codebase,bm25}`, `/stats`,
 * `/health`). No Go-side equivalent exists to redirect to. Per this repo's Postgres-is-truth
 * architecture, "assemble a bounded prompt for a known set of packetKeys" is answerable directly
 * against canonical Postgres without a cross-service hop, so this fallback now does that instead
 * of calling out to a nonexistent route.
 */
async function buildContextFromGoHttp(
  runtime: AtlasRuntimeContext,
  packetKeys: string[],
  maxTokens?: number
): Promise<ContextPacket> {
  const budget = maxTokens ?? runtime.tokenBudget.maximumInput;
  if (packetKeys.length === 0) {
    return { prompt: '', evidence: [], metadata: { workspaceId: runtime.workspaceId }, tokenCount: 0 };
  }

  const { rows } = await pool.query<{
    packet_key: string;
    source_ref: string;
    summary: string | null;
  }>(
    `SELECT packet_key, source_ref, summary FROM atlas_packets WHERE packet_key = ANY($1::text[])`,
    [packetKeys]
  );

  // Rough token estimate (chars/4) since no tokenizer is wired at this layer; bounds the prompt
  // conservatively rather than exactly.
  const CHARS_PER_TOKEN = 4;
  const maxChars = budget * CHARS_PER_TOKEN;

  let assembled = '';
  const evidence: Record<string, unknown>[] = [];
  for (const key of packetKeys) {
    const row = rows.find((r) => r.packet_key === key);
    if (!row) continue;
    const entry = `[${row.source_ref}]\n${row.summary ?? ''}`.trim();
    if (assembled.length + entry.length > maxChars) break;
    assembled += (assembled ? '\n\n' : '') + entry;
    evidence.push({ packetKey: row.packet_key, sourceRef: row.source_ref });
  }

  return {
    prompt: assembled,
    evidence,
    metadata: {
      workspaceId: runtime.workspaceId,
      source: 'postgres-direct',
      requestedPacketKeys: packetKeys.length,
      resolvedPacketKeys: evidence.length,
    },
    tokenCount: Math.ceil(assembled.length / CHARS_PER_TOKEN),
  };
}

/**
 * Was a fictional Go-service HTTP route (`/validate`) that never existed on the live
 * `legal-ai-go-retrieval` service — same root cause as `buildContextFromGoHttp` above. "Validate
 * a retrieved packet against Postgres canonical" (the VERIFY-state call site's own stated intent)
 * is a direct existence + identity check against `atlas_packets`, not something that needs a
 * second service.
 */
async function validatePacketFromGoHttp(
  _runtime: AtlasRuntimeContext,
  packetKey: string,
  proposedChange: Record<string, unknown>
): Promise<ValidationResult> {
  const { rows } = await pool.query<{ packet_key: string; source_ref: string; source_revision: string | null }>(
    `SELECT packet_key, source_ref, source_revision FROM atlas_packets WHERE packet_key = $1 LIMIT 2`,
    [packetKey]
  );

  const canonical = rows[0];
  if (!canonical) {
    return {
      valid: false,
      status: 'FAIL',
      errors: [`packet_key not found in Postgres canonical: ${packetKey}`],
    };
  }
  if (rows.length !== 1) {
    return { valid: false, status: 'FAIL', errors: ['AMBIGUOUS_CANONICAL_PACKET_KEY'] };
  }

  const expectedSourceRef = typeof proposedChange.sourceRef === 'string' ? proposedChange.sourceRef : undefined;
  if (expectedSourceRef && expectedSourceRef !== canonical.source_ref) {
    return {
      valid: false,
      status: 'WARN',
      errors: [
        `source_ref mismatch: expected "${expectedSourceRef}", canonical is "${canonical.source_ref}"`,
      ],
    };
  }

  const expectedSourceRevision = typeof proposedChange.sourceRevision === 'string' ? proposedChange.sourceRevision : undefined;
  if (expectedSourceRevision && expectedSourceRevision !== canonical.source_revision) {
    return { valid: false, status: 'WARN', errors: ['SOURCE_REVISION_MISMATCH'] };
  }

  return { valid: true, status: 'PASS', errors: [] };
}
