/**
 * Bounded read-only adapter for the Go Retrieval codebase endpoint.
 * SearchRuntime remains the sole cross-lane fusion owner.
 */
import { randomUUID } from 'node:crypto';
import { ENV } from '$lib/server/env.server.js';
import { readGoOrdinalScopeV1, type GoOrdinalReadFenceV1 } from './go-ordinal-read-fence-v1.js';
import { verifyGoCodebasePassReceiptV1 } from './go-codebase-receipt-v1.js';

export type GoRetrievalExecutionStatus =
  | 'SUCCESS'
  | 'ZERO_HITS'
  | 'DISABLED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'BACKEND_UNAVAILABLE'
  | 'AUTHORIZATION_BLOCKED'
  | 'REPRESENTATION_MISMATCH';

export interface GoRetrievalRetrieverOptions {
  enabled?: boolean;
  httpUrl?: string;
  timeoutMs?: number;
  serviceAuthToken?: string;
  fetchImpl?: typeof fetch;
  ordinalFence?: GoOrdinalReadFenceV1;
}

export interface GoRetrievalRequestContext {
  requestId: string;
  taskId: string;
  runId: string;
  workspaceId: string;
  workspaceRevision: string;
  /** Scalar scope for legacy single-revision requests. */
  sourceRevision?: string;
  /** Exact per-source scope for multi-document queries spanning revisions. */
  sourceRevisionByRef?: Readonly<Record<string, string>>;
  representationId: string;
  representationRevision: number;
  /** Collection registry digest, distinct from SearchRuntime's numeric revision. */
  representationIdentityRevision?: string;
  embeddingModelId: string;
  embeddingModelRevision: string;
  /** Explicit query encoder. The representation and revisions above still bind the stored corpus. */
  queryEncoder?: { representationId: string; embeddingModelId: string; embeddingModelRevision: string };
  expectedQueryVectorSha256?: string;
  allowedSourceRefs: readonly string[];
  projectionRevision?: string;
  receiptPacketKey?: string;
  receiptPacketRevision?: string;
  ordinalFence?: GoOrdinalReadFenceV1;
}

export interface GoRetrievalHit {
  packetKey: string;
  sourceRef: string;
  contentHash: string;
  score: number;
  workspaceRevision: string;
  sourceRevision: string;
  representationId: string;
  representationRevision: number;
  projectionRevision?: string;
  lane: 'go-retrieval';
  lineage?: {
    canonicalChunkId: string;
    physicalChunkRowId: string;
    contentHashRecipe: 'fullrepo-source-ordinal-content-sha256-v1';
    lineageBindingChecksum: string;
    lineageProducerRevision: string;
  };
  metadata?: Record<string, unknown>;
}

export interface GoRetrievalOutcome {
  status: GoRetrievalExecutionStatus;
  requestId: string;
  hits: GoRetrievalHit[];
  elapsedMs: number;
  errorCode?: string;
  representationUsed?: string;
  verifiedQueryVectorSha256?: string;
}

export function createGoRetrievalRetriever(opts?: GoRetrievalRetrieverOptions) {
  const enabled = opts?.enabled ?? (process.env.GO_RETRIEVAL_ENABLED === 'true' || process.env.GO_RETRIEVAL_ENABLED === '1');
  const baseUrl = (opts?.httpUrl ?? ENV.GO_RETRIEVAL_HTTP_URL ?? '').replace(/\/+$/, '');
  const timeoutMs = opts?.timeoutMs ?? 8_000;
  const serviceAuthToken = (opts?.serviceAuthToken ?? ENV.SERVICE_AUTH_TOKEN ?? '').trim();
  const fetchImpl = opts?.fetchImpl ?? fetch;

  return {
    lane: 'go-retrieval' as const,

    async retrieve(input: {
      query: string;
      limit: number;
      context?: Partial<GoRetrievalRequestContext>;
      signal?: AbortSignal;
    }): Promise<GoRetrievalOutcome> {
      const requestId = input.context?.requestId?.trim() || randomUUID();
      const startedAt = Date.now();
      const empty = (status: GoRetrievalExecutionStatus, errorCode?: string, representationUsed?: string): GoRetrievalOutcome => ({
        status,
        requestId,
        hits: [],
        elapsedMs: Date.now() - startedAt,
        ...(errorCode ? { errorCode } : {}),
        ...(representationUsed ? { representationUsed } : {}),
      });

      if (!enabled) return empty('DISABLED', 'GO_RETRIEVAL_DISABLED');
      if (!baseUrl) return empty('BACKEND_UNAVAILABLE', 'GO_RETRIEVAL_HTTP_URL_MISSING');
      if (input.signal?.aborted) return empty('CANCELLED', 'REQUEST_CANCELLED');

      const context = input.context;
      if (!context || ![
        context.requestId, context.taskId, context.runId, context.workspaceId,
        context.workspaceRevision, context.representationId,
        context.embeddingModelId, context.embeddingModelRevision,
      ].every((value) => typeof value === 'string' && value.trim().length > 0) ||
        !Number.isSafeInteger(context.representationRevision) || context.representationRevision! < 1) {
        return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_REVISION_CONTEXT_INCOMPLETE');
      }
      if (!Array.isArray(context.allowedSourceRefs) || context.allowedSourceRefs.length === 0 ||
        context.allowedSourceRefs.length > 768 ||
        !context.allowedSourceRefs.every((ref) => typeof ref === 'string' && ref.length > 0 && ref.length <= 2048 && ref === ref.trim())) {
        return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_SOURCE_ALLOWLIST_INVALID');
      }
      if (!serviceAuthToken) return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_SERVICE_AUTH_NOT_CONFIGURED');
      if (context.expectedQueryVectorSha256 !== undefined && !/^sha256:[a-f0-9]{64}$/.test(context.expectedQueryVectorSha256)) {
        return empty('REPRESENTATION_MISMATCH', 'QUERY_VECTOR_DIGEST_INVALID');
      }
      const ordinalFence = opts?.ordinalFence ?? context.ordinalFence;
      if (ordinalFence && (!context.receiptPacketKey?.trim() || !context.receiptPacketRevision?.trim())) {
        return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_ORDINAL_RECEIPT_SCOPE_MISSING');
      }
      const allowedSourceRefs = new Set(context.allowedSourceRefs);
      const sourceRevisionByRef = context.sourceRevisionByRef;
      if (sourceRevisionByRef) {
        const revisionRefs = Object.keys(sourceRevisionByRef);
        if (revisionRefs.length !== allowedSourceRefs.size ||
          revisionRefs.some((ref) => !allowedSourceRefs.has(ref)) ||
          context.allowedSourceRefs.some((ref) => !/^sha256:[a-f0-9]{64}$/.test(sourceRevisionByRef[ref] ?? ''))) {
          return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_SOURCE_REVISION_MAP_INVALID');
        }
      } else if (typeof context.sourceRevision !== 'string' || context.sourceRevision.trim().length === 0) {
        return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_SOURCE_REVISION_MISSING');
      }
      const projectionRevision = context.projectionRevision;
      if (context.representationIdentityRevision !== undefined &&
        !/^sha256:[a-f0-9]{64}$/.test(context.representationIdentityRevision)) {
        return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_REPRESENTATION_IDENTITY_INVALID');
      }
      const queryEncoder = context.queryEncoder ?? context;
      if (context.queryEncoder && (!context.representationIdentityRevision || !projectionRevision ||
          !['embeddinggemma2_768', 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1'].includes(queryEncoder.representationId) ||
          !queryEncoder.embeddingModelId.trim() || !queryEncoder.embeddingModelRevision.trim())) {
        return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_QUERY_ENCODER_BINDING_INVALID');
      }
      if (queryEncoder.representationId.startsWith('embeddinggemma2') &&
        (typeof projectionRevision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(projectionRevision))) {
        return empty('REPRESENTATION_MISMATCH', 'EG2_MRL_PROJECTION_BINDING_MISSING');
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
      try {
        const ordinalScope = ordinalFence
          ? await readGoOrdinalScopeV1(ordinalFence, context.workspaceId, context.workspaceRevision) : null;
        const scopedRefs = ordinalScope
          ? [...allowedSourceRefs].filter(ref => ordinalScope.revisionByRef[ref] === (sourceRevisionByRef?.[ref] ?? context.sourceRevision))
          : [...allowedSourceRefs];
        if (!scopedRefs.length) return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_ORDINAL_SCOPE_EMPTY');
        const scopedSet = new Set(scopedRefs);
        const response = await fetchImpl(`${baseUrl}/search/codebase`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${serviceAuthToken}`,
          },
          signal,
          body: JSON.stringify({
            query: input.query,
            limit: Math.max(1, Math.min(100, Math.floor(input.limit))),
            representation_id: queryEncoder.representationId,
            representation_revision: context.representationRevision,
            embedding_model_id: queryEncoder.embeddingModelId,
            embedding_model_revision: queryEncoder.embeddingModelRevision,
            ...(context.expectedQueryVectorSha256 ? { expected_query_vector_sha256: context.expectedQueryVectorSha256 } : {}),
            task_id: context.taskId,
            request_id: context.requestId,
            source_refs: scopedRefs,
            ...(sourceRevisionByRef ? { source_revision_by_ref: Object.fromEntries(scopedRefs.map(ref => [ref, sourceRevisionByRef[ref]])) } : {}),
            ...(ordinalScope ? { packet_keys: [...new Set([...ordinalScope.byId.values()]
              .filter(row => row.sourceRef && scopedSet.has(row.sourceRef)).map(row => row.packetKey))] } : {}),
            ...(projectionRevision ? { projection_revision: projectionRevision } : {}),
            atlas_context: {
              tool_call_id: context.requestId,
              run_id: context.runId,
              workspace_id: context.workspaceId,
              workspace_revision: context.workspaceRevision,
              source_revision: ordinalFence && sourceRevisionByRef ? '' : context.sourceRevision ?? '',
              packet_key: context.receiptPacketKey ?? '',
              packet_revision: context.receiptPacketRevision ?? '',
            },
          }),
        });

        const data = await response.json().catch(() => ({})) as Record<string, any>;
        const backendCode = typeof data.error_code === 'string' ? data.error_code : undefined;
        if (backendCode === 'EG2_QUERY_MODEL_REVISION_MISMATCH') {
          return empty('REPRESENTATION_MISMATCH', backendCode, typeof data.representation_used === 'string' ? data.representation_used : undefined);
        }
        if (response.status === 401 || response.status === 403) return empty('AUTHORIZATION_BLOCKED', backendCode ?? `HTTP_${response.status}`);
        if (!response.ok || backendCode) return empty('BACKEND_UNAVAILABLE', backendCode ?? `HTTP_${response.status}`);

        const representationUsed = typeof data.representation_used === 'string' ? data.representation_used : '';
        const responseRequestId = typeof data.request_id === 'string' ? data.request_id : '';
        const responseTaskId = typeof data.task_id === 'string' ? data.task_id : '';
        if (representationUsed !== queryEncoder.representationId ||
          (context.expectedQueryVectorSha256 && data.verified_query_vector_sha256 !== context.expectedQueryVectorSha256) ||
          responseRequestId !== context.requestId || responseTaskId !== context.taskId ||
          data.embedding_model_id !== queryEncoder.embeddingModelId ||
          data.embedding_model_revision !== queryEncoder.embeddingModelRevision ||
          (projectionRevision && data.projection_revision !== projectionRevision) ||
          ((projectionRevision || typeof data.representation_revision === 'number') &&
            data.representation_revision !== context.representationRevision) ||
          (typeof data.representation_fallback_reason === 'string' && data.representation_fallback_reason.length > 0)) {
          return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_RESPONSE_BINDING_MISMATCH', representationUsed || undefined);
        }

        const chunks = Array.isArray(data.chunks) ? data.chunks : [];
        const currentScope = ordinalFence
          ? await readGoOrdinalScopeV1(ordinalFence, context.workspaceId, context.workspaceRevision) : null;
        if (currentScope && ordinalFence) {
          const r = data.receipt;
          if (!r || r.validation_status !== 'PASS') return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_ORDINAL_RECEIPT_REQUIRED');
          try {
            verifyGoCodebasePassReceiptV1({ schema: r.schema, receiptId: r.receipt_id, receiptChecksum: r.receipt_checksum,
              toolCallId: r.tool_call_id, toolName: r.tool_name, runId: r.run_id, workspaceId: r.workspace_id,
              workspaceRevision: r.workspace_revision, packetKey: r.packet_key, packetRevision: r.packet_revision,
              sourceRevision: r.source_revision, succeeded: r.succeeded, evidenceCount: r.evidence_count,
              validationStatus: r.validation_status, outputChecksum: r.output_checksum, errorCode: r.error_code,
              writesPerformed: r.writes_performed, canonicalAuthority: r.canonical_authority },
            chunks.map((c: Record<string, any>) => ({ candidateId: c.candidate_id, candidateOrdinal: c.candidate_ordinal,
              packetKey: c.packet_key, sourceRef: c.source_ref, sourceRevision: c.source_revision,
              workspaceRevision: c.workspace_revision, contentHash: c.content_hash, representationId: c.representation_id,
              representationRevision: c.representation_revision, score: c.score, canonicalLineageStatus: c.canonical_lineage_status })),
            { runId: context.runId!, workspaceId: context.workspaceId!, workspaceRevision: context.workspaceRevision!,
              packetKey: context.receiptPacketKey!, packetRevision: context.receiptPacketRevision!,
              sourceRevision: sourceRevisionByRef ? '' : context.sourceRevision ?? '' });
            if (r.tool_call_id !== context.requestId) throw new Error('TOOL_CALL_MISMATCH');
          } catch {
            return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_ORDINAL_RECEIPT_INVALID');
          }
        }
        const hits: GoRetrievalHit[] = [];
        for (const raw of chunks) {
          if (!raw || typeof raw !== 'object') {
            return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_CANDIDATE_IDENTITY_MISMATCH', representationUsed);
          }
          const row = raw as Record<string, any>;
          const packetKey = typeof row.packet_key === 'string' ? row.packet_key.trim() : '';
          const sourceRef = typeof row.source_ref === 'string' ? row.source_ref.trim() : '';
          const contentHash = typeof row.content_hash === 'string' ? row.content_hash.trim() : '';
          const workspaceRevision = typeof row.workspace_revision === 'string' ? row.workspace_revision : '';
          const sourceRevision = typeof row.source_revision === 'string' ? row.source_revision : '';
          const representationId = typeof row.representation_id === 'string' ? row.representation_id : '';
          const expectedIdentity = context.representationIdentityRevision ?? String(context.representationRevision);
          const representationRevision = (row.representation_revision === expectedIdentity ||
            (!context.representationIdentityRevision && row.representation_revision === context.representationRevision))
            ? context.representationRevision : null;
          if (typeof row.score !== 'number' || !Number.isFinite(row.score)) {
            return empty('BACKEND_UNAVAILABLE', 'GO_RETRIEVAL_SCORE_INVALID', representationUsed);
          }
          if (!packetKey || !sourceRef || !contentHash || !workspaceRevision || !sourceRevision ||
            workspaceRevision !== context.workspaceRevision ||
            sourceRevision !== (sourceRevisionByRef?.[sourceRef] ?? context.sourceRevision) ||
            representationId !== context.representationId || representationRevision !== context.representationRevision ||
            (projectionRevision && row.projection_revision !== projectionRevision)) {
            return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_CANDIDATE_IDENTITY_MISMATCH', representationUsed);
          }
          if (!scopedSet.has(sourceRef)) {
            return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_CANDIDATE_OUTSIDE_SOURCE_GRANT', representationUsed);
          }
          if (currentScope && ordinalScope) {
            const candidate = currentScope.byId.get(row.candidate_id);
            if (!candidate || !ordinalScope.byId.has(row.candidate_id) || row.chunk_id !== row.candidate_id || row.canonical_lineage_status !== 'QUALIFIED' ||
              candidate.candidateOrdinal !== row.candidate_ordinal || candidate.packetKey !== packetKey ||
              candidate.sourceRef !== sourceRef || candidate.sourceRevision !== sourceRevision ||
              candidate.workspaceRevision !== workspaceRevision || !candidate.semanticRevision ||
              candidate.semanticRevision !== String(row.representation_revision) ||
              !candidate.representationBindings.some(b => b.available && b.representationId === representationId &&
                (!projectionRevision || b.projectionRevision === projectionRevision))) {
              return empty('AUTHORIZATION_BLOCKED', 'GO_RETRIEVAL_ORDINAL_CANDIDATE_REJECTED', representationUsed);
            }
          }
          let lineage: GoRetrievalHit['lineage'];
          if (context.queryEncoder) {
            const canonicalId = row.candidate_id;
            const prefix = `fullrepo:${sourceRef}:`;
            if (row.canonical_lineage_status !== 'QUALIFIED' || typeof canonicalId !== 'string' ||
                canonicalId !== row.chunk_id || !canonicalId.startsWith(prefix) ||
                !/^(0|[1-9][0-9]*)$/.test(canonicalId.slice(prefix.length)) ||
                !/^(?:sha256:)?[a-f0-9]{64}$/.test(contentHash) ||
                typeof row.physical_chunk_row_id !== 'string' ||
                !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.physical_chunk_row_id) ||
                typeof row.lineage_binding_checksum !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/.test(row.lineage_binding_checksum) ||
                typeof row.lineage_producer_revision !== 'string' || !row.lineage_producer_revision.trim()) {
              return empty('REPRESENTATION_MISMATCH', 'GO_RETRIEVAL_CANDIDATE_LINEAGE_MISSING', representationUsed);
            }
            lineage = { canonicalChunkId: canonicalId, physicalChunkRowId: row.physical_chunk_row_id,
              contentHashRecipe: 'fullrepo-source-ordinal-content-sha256-v1', lineageBindingChecksum: row.lineage_binding_checksum,
              lineageProducerRevision: row.lineage_producer_revision };
          }
          hits.push({
            packetKey,
            sourceRef,
            contentHash: lineage && !contentHash.startsWith('sha256:') ? `sha256:${contentHash}` : contentHash,
            score: row.score,
            workspaceRevision,
            sourceRevision,
            representationId,
            representationRevision,
            ...(projectionRevision ? { projectionRevision } : {}),
            lane: 'go-retrieval',
            ...(lineage ? { lineage } : {}),
            metadata: { candidateId: typeof row.chunk_id === 'string' ? row.chunk_id : undefined,
              ...(currentScope ? { candidateOrdinal: row.candidate_ordinal, ordinalMapChecksum: ordinalFence!.state.ordinalMap.ordinalMapChecksum,
                workspaceHeadRevision: ordinalFence!.state.head.workspaceHeadRevision, dagEpoch: ordinalFence!.state.dagEpoch,
                graphWatermark: ordinalFence!.state.graphWatermark } : {}) },
          });
        }
        return {
          status: hits.length > 0 ? 'SUCCESS' : 'ZERO_HITS',
          requestId,
          hits,
          elapsedMs: Date.now() - startedAt,
          representationUsed,
          ...(context.expectedQueryVectorSha256 && typeof data.verified_query_vector_sha256 === 'string'
            ? { verifiedQueryVectorSha256: data.verified_query_vector_sha256 } : {}),
        };
      } catch (error) {
        if (input.signal?.aborted) return empty('CANCELLED', 'REQUEST_CANCELLED');
        if (signal.aborted) return empty('TIMEOUT', 'GO_RETRIEVAL_DEADLINE_EXCEEDED');
        if (ordinalFence && error instanceof Error && /^(ORDINAL_EPOCH_|ATLAS_GO_ORDINAL_)/.test(error.message)) {
          return empty('AUTHORIZATION_BLOCKED', error.message);
        }
        return empty('BACKEND_UNAVAILABLE', error instanceof Error ? error.name : 'GO_RETRIEVAL_BACKEND_ERROR');
      }
    },
  };
}
