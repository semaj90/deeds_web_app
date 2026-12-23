/**
 * POST /api/ai/agent
 *
 * Gemma4 tool-calling agent — supports two calling conventions:
 *
 * 1. Native format:
 *    { query, systemPrompt?, pipeline? }
 *    → { answer, toolsUsed, rounds, durationMs, sources }
 *
 * 2. Google A2A Task format (tasks/send):
 *    { id, message: { role: 'user', parts: [{ text }] }, metadata? }
 *    → A2A TaskResult: { id, status, artifacts, metadata }
 *
 * 3. Google A2A streaming (tasks/sendSubscribe):
 *    Header: Accept: text/event-stream
 *    Same Task body — returns SSE stream of TaskStatusUpdateEvent + TaskArtifactUpdateEvent
 *
 * Agent discovery: GET /.well-known/agent.json
 * Rate limited: 20 req/user/min (GPU-bound).
 * Docs: scripts/docs/typescript-7-release-notes.md (A2A section)
 */

import { createHash } from 'node:crypto';
import { json }           from '@sveltejs/kit';
import { z }              from 'zod';
import { pool }           from '$lib/server/db/client.js';
import { findRepoRoot, searchDocCorpus, type DocSearchHit } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '$lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import {
  buildExternalDocContextManifestFromFeatureSnapshotV1,
  buildExternalDocLexicalOrdinalMapV1,
} from '$lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1 } from '$lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { ordinalUniverseMapV1Schema } from '$lib/server/atlas/features/canonical-candidate-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1 } from '$lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js';
import { recommendFromOfficialDocReadbackV1 } from '$lib/server/atlas/docs/external-doc-dspy-v1.js';
import { readOpenSpecTaskReceiptView } from '$lib/server/atlas/openspec-board/task-receipt-view-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from '$lib/server/retrieval/trusted-workspace-authority-v1.js';
import { runGemma4Agent } from '$lib/server/ai/gemma4-agent.js';

const denseDocCandidateRefSchema = z.object({
	rank: z.number().int().min(1).max(25),
	chunkId: z.string().min(1).max(512),
	pageId: z.string().min(1).max(128),
	title: z.string().max(512),
	sourceId: z.string().max(256),
	url: z.string().url().max(2048),
	provider: z.string().max(128).nullable(),
	product: z.string().max(128).nullable(),
	productVersion: z.string().max(128).nullable(),
	authorityClass: z.literal('OFFICIAL'),
	revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	chunkEvidenceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	headingPath: z.array(z.string().max(256)).max(32).nullable(),
	sourceClass: z.literal('CANONICAL'),
}).strict();

const a2aAdmittedDocContextRequestSchema = z.object({
  query: z.string().min(2).max(300),
  product: z.string().min(1).max(100).optional(),
  productVersion: z.string().min(1).max(100).optional(),
  limit: z.number().int().min(1).max(10).default(5),
  recommend: z.boolean().default(false),
  canonicalOfficialOnly: z.boolean().default(true),
  /** Candidate IDs from dense MCP are hints only; this route re-reads each row from PG18. */
	candidateRefs: z.array(denseDocCandidateRefSchema).min(1).max(10).optional(),
  taskRef: z.object({
    logicalTaskKey: z.string().min(1).max(512),
    taskRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  }).strict(),
}).strict().superRefine((value, ctx) => {
	if (!value.candidateRefs) return;
	if (value.candidateRefs.length > value.limit) {
		ctx.addIssue({ code: 'custom', path: ['candidateRefs'], message: 'candidateRefs must fit within limit' });
	}
	if (value.candidateRefs.some((candidate, index) => candidate.rank !== index + 1)) {
		ctx.addIssue({ code: 'custom', path: ['candidateRefs'], message: 'candidateRefs must preserve contiguous dense proposal rank order' });
	}
	if (value.candidateRefs.some((candidate) => value.product && candidate.product !== value.product)) {
		ctx.addIssue({ code: 'custom', path: ['candidateRefs'], message: 'candidateRefs must match the requested product filter' });
	}
	if (value.candidateRefs.some((candidate) => value.productVersion && candidate.productVersion !== value.productVersion)) {
		ctx.addIssue({ code: 'custom', path: ['candidateRefs'], message: 'candidateRefs must match the requested product version filter' });
	}
	if (new Set(value.candidateRefs.map((candidate) => candidate.chunkId)).size !== value.candidateRefs.length) {
		ctx.addIssue({ code: 'custom', path: ['candidateRefs'], message: 'candidateRefs must not contain duplicate chunk identities' });
	}
});
import { getRedis }       from '$lib/server/redis.js';
import { recordSearchQuery, type HitPipeline } from '$lib/server/features/observability/index.js';
import { ENV } from '$lib/server/env.server.js';
import {
  a2aConflictFreeBatchProposalRequestV1Schema,
  a2aErrorFixProposalRequestV1Schema,
  buildA2AConflictFreeBatchProposalResultV1,
  buildA2AErrorFixProposalResultV1,
} from '$lib/server/atlas/kanban-acp-dag-contracts.js';
import { readErrorFixTaskReceiptV1 } from '$lib/server/atlas/openspec-board/error-fix-task-receipt-v1.js';
import { derivePermissionGrant, hasPermission } from '$lib/server/auth/tool-authorization';
import { requiredAcpToolPermission } from '$lib/server/services/knowledge-search/acp-tool-permissions';
import type { RequestEvent } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const RATE_LIMIT    = 20;
const RATE_WINDOW_S = 60;

// ── Zod schemas ───────────────────────────────────────────────────────────────

// Native format
const NativeSchema = z.object({
  query: z.string().min(1).max(4000),
  systemPrompt: z.string().max(2000).optional(),
  pipeline: z.string().max(20).optional().default('ace'),
  bypassCache: z.boolean().optional().default(false),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

// A2A Task format (Google Agent2Agent spec)
const A2APartSchema = z.union([
  z.object({ text: z.string().min(1).max(4000) }),
  z.object({ data: z.record(z.string(), z.unknown()) }),
]);

const A2AMessageSchema = z.object({
  role:  z.enum(['user', 'agent']),
  parts: z.array(A2APartSchema).min(1),
});

const A2ATaskSchema = z.object({
  id:       z.string().min(1),
  message:  A2AMessageSchema,
  metadata: z.record(z.string(), z.unknown()).optional(),
});

// ── A2A types ─────────────────────────────────────────────────────────────────

type A2ATaskStatus = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled';

interface A2AArtifact {
  name:  string;
  parts: Array<{ text?: string; data?: Record<string, unknown> }>;
}

interface A2ATaskResult {
  id:        string;
  status:    { state: A2ATaskStatus; message?: A2AMessage };
  artifacts?: A2AArtifact[];
  metadata?: Record<string, unknown>;
}

interface A2AMessage {
  role:  string;
  parts: Array<{ text?: string; data?: Record<string, unknown> }>;
}

// ── SSE helpers ───────────────────────────────────────────────────────────────

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ── Rate limit ────────────────────────────────────────────────────────────────

async function checkRateLimit(userId: string): Promise<boolean> {
  try {
    const redis  = getRedis();
    const bucket = `ratelimit:agent:${userId}`;
    const count  = await redis.incr(bucket);
    if (count === 1) await redis.expire(bucket, RATE_WINDOW_S);
    return count <= RATE_LIMIT;
  } catch {
    return true; // Redis down — allow through
  }
}

// Tool permissions are a server decision. Never accept them from a request body.
function withoutToolGrants(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  const { allowWriteTools: _write, allowGatedTools: _gated, ...rest } = metadata ?? {};
  return rest;
}

// ── Handler ───────────────────────────────────────────────────────────────────

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!(await checkRateLimit(locals.user.id))) {
    return json(
      { error: `Rate limit exceeded — max ${RATE_LIMIT} agent calls per minute` },
      { status: 429 },
    );
  }

  // Detect A2A vs native by presence of 'message' key (A2A Task shape)
  const isA2A = typeof body === 'object' && body !== null && 'message' in body;

  if (isA2A) {
    return handleA2ATask(body, request, locals.user.id, locals);
  }

  return handleNative(body, locals.user.id);
};

// ── Native handler ────────────────────────────────────────────────────────────

async function handleNative(body: unknown, userId: string): Promise<Response> {
  const parsed = NativeSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? 'Bad request' }, { status: 400 });
  }

  const { query, systemPrompt, pipeline, bypassCache, metadata } = parsed.data;

  try {
    const result = await runGemma4Agent(query, {
      systemPrompt,
      pipeline,
      userId,
      sessionId: userId,
      bypassCache,
      metadata: {
        ...withoutToolGrants(metadata),
        taskId: (metadata as Record<string, unknown> | undefined)?.taskId ?? null,
      },
    });
    const cacheHit = result.cacheTier === 'L1_redis' || result.cacheTier === 'L2_qdrant';
    recordSearchQuery({ query, pipeline: pipeline as HitPipeline, cacheHit, userId });
    return json(result);
  } catch (err) {
    const message = (err as Error).message;
    console.error('[agent] native call failed:', message);
    return json(
      {
        error: 'Agent failed — model may be unavailable',
        ...(ENV.NODE_ENV !== 'production' || ENV.DEV_BYPASS_AUTH ? { detail: message } : {}),
      },
      { status: 503 }
    );
  }
}

// ── A2A handler ───────────────────────────────────────────────────────────────

async function handleA2ATask(body: unknown, request: Request, userId: string, locals: App.Locals): Promise<Response> {
  const parsed = A2ATaskSchema.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: { code: -32600, message: parsed.error.issues[0]?.message ?? 'Invalid Task' } },
      { status: 400 },
    );
  }

  const task = parsed.data;

  // Shares ACP's proposal-only contract; it does not call the model or execute a repair.
  if (task.metadata?.skill === 'agentic-error-fix-proposal') {
    const errorFix = a2aErrorFixProposalRequestV1Schema.safeParse(task.metadata.errorFix);
    if (!errorFix.success) {
      return json(
        { error: { code: -32602, message: 'Invalid agentic-error-fix-proposal input' } },
        { status: 400 },
      );
    }
    const result = buildA2AErrorFixProposalResultV1({ requestId: task.id, errorFix: errorFix.data });
    const ref = errorFix.data.workboardTaskRef;
    if (!ref) return json(result);

    return json({
      ...result,
      metadata: {
        ...result.metadata,
        workboardReceipt: await readErrorFixTaskReceiptV1(ref)
      }
    });
  }

  if (task.metadata?.skill === 'agentic-conflict-free-batch-proposal') {
    const batch = a2aConflictFreeBatchProposalRequestV1Schema.safeParse(task.metadata.batch);
    if (!batch.success) {
      return json(
        { error: { code: -32602, message: 'Invalid agentic-conflict-free-batch-proposal input' } },
        { status: 400 },
      );
    }
    return json(buildA2AConflictFreeBatchProposalResultV1({ requestId: task.id, batch: batch.data }));
  }

  if (task.metadata?.skill === 'external-doc-admitted-context') {
    const parsed = a2aAdmittedDocContextRequestSchema.safeParse(task.metadata.docQuery);
    if (!parsed.success) {
      return json(
        { error: { code: -32602, message: 'Invalid external-doc-admitted-context input' } },
        { status: 400 },
      );
    }
    const taskLookup = await readOpenSpecTaskReceiptView(parsed.data.taskRef.logicalTaskKey);
    if (taskLookup.status !== 'FOUND' || taskLookup.task.checkboxState !== 'Open'
      || taskLookup.task.key !== parsed.data.taskRef.logicalTaskKey
      || taskLookup.task.revision !== parsed.data.taskRef.taskRevision
      || !taskLookup.identity.logicalTaskKey
      || taskLookup.identity.logicalTaskKey !== parsed.data.taskRef.logicalTaskKey) {
      return json({
        jsonrpc: '2.0', id: task.id,
        error: { code: -32009, message: 'Open workboard task reference is missing, stale, or not open' },
      }, { status: 409 });
    }
    const workspace = await resolveTrustedWorkspaceAuthorityV1();
    if (workspace.status !== 'TRUSTED') {
      return json({
        jsonrpc: '2.0', id: task.id,
        error: { code: -32009, message: `Workspace authority unavailable: ${workspace.reason}` },
      }, { status: 409 });
    }
    const taskBinding = {
      schema: 'atlas.documentation-task-binding.v1' as const,
      logicalTaskKey: taskLookup.identity.logicalTaskKey,
      taskRevision: taskLookup.task.revision,
      sourceRef: taskLookup.task.sourceRef,
      sourceFileSha256: taskLookup.identity.sourceFileSha256,
      workboardSnapshotSha256: taskLookup.identity.workboardSnapshotSha256,
    };
    const resultLimit = parsed.data.recommend ? Math.min(parsed.data.limit, 4) : parsed.data.limit;
    const docResult = parsed.data.candidateRefs
      ? {
          query: parsed.data.query,
          mode: 'POSTGRES_DENSE' as const,
          hits: parsed.data.candidateRefs.slice(0, resultLimit).map(({ rank: _rank, ...candidate }): DocSearchHit => ({
            chunkId: candidate.chunkId,
            pageId: candidate.pageId,
            title: candidate.title,
            sourceId: candidate.sourceId,
            url: candidate.url,
            provider: candidate.provider ?? null,
            product: candidate.product ?? null,
            productVersion: candidate.productVersion ?? null,
            authorityClass: candidate.authorityClass,
            revision: candidate.revision,
            chunkEvidenceRevision: candidate.chunkEvidenceRevision,
            headingPath: candidate.headingPath ?? null,
            sourceClass: candidate.sourceClass,
            badge: 'CANONICAL_POSTGRES',
            excerpt: '',
          })),
        }
      : await searchDocCorpus({
          pool,
          root: process.cwd(),
          q: parsed.data.query,
          limit: resultLimit,
          product: parsed.data.product ?? null,
          productVersion: parsed.data.productVersion ?? null,
          canonicalOfficialOnly: parsed.data.canonicalOfficialOnly
        });
    const citationReadback = await readVerifiedCanonicalDocChunksV1({ pool, hits: docResult.hits });
    const lexicalOrdinalMap = docResult.mode === 'POSTGRES_FTS'
      ? buildExternalDocLexicalOrdinalMapV1({ readback: citationReadback, query: docResult.query })
      : null;
    const candidateOrdinalEnvelope = lexicalOrdinalMap
      ? ordinalUniverseMapV1Schema.safeParse({ universeKind: 'EXTERNAL_DOC_CHUNK', ordinalMap: lexicalOrdinalMap })
      : null;
    const candidateFeatureSnapshot = candidateOrdinalEnvelope?.success
      ? buildExternalDocLexicalFeatureSnapshotV1({
          ordinalMap: candidateOrdinalEnvelope.data,
          producerRevision: 'api-ai-agent-external-doc-fts-feature-snapshot-v1',
        })
      : null;
    const universeSelectedCandidateSet =
      candidateOrdinalEnvelope?.success &&
      candidateOrdinalEnvelope.data.universeKind === 'EXTERNAL_DOC_CHUNK' &&
      candidateOrdinalEnvelope.data.ordinalMap.candidates.length > 0
        ? buildSearchRuntimeUniverseSelectedCandidateSetV1({
            universeMap: candidateOrdinalEnvelope.data,
            requestId: task.id,
            queryDigest: createHash('sha256').update(docResult.query).digest('hex'),
            retrievalPolicyRevision: 'api-ai-agent-external-doc-fts-v1',
            selectedCandidates: candidateOrdinalEnvelope.data.ordinalMap.candidates.map((row) => ({
              candidateOrdinal: row.candidateOrdinal,
              universeKind: 'EXTERNAL_DOC_CHUNK' as const,
              chunkId: row.chunkId,
              pageId: row.pageId,
              sourceRevision: row.sourceRevision,
              chunkEvidenceRevision: row.chunkEvidenceRevision,
              chunkChecksum: row.chunkChecksum,
              score: 1 / row.retrievalRank,
              evidenceRefs: [row.chunkEvidenceRevision],
            })),
          })
        : null;
    const contextManifest = docResult.mode === 'POSTGRES_FTS'
      ? lexicalOrdinalMap && candidateFeatureSnapshot
        ? buildExternalDocContextManifestFromFeatureSnapshotV1({
            requestId: task.id,
            query: docResult.query,
            tokenBudget: 2048,
            readback: citationReadback,
            featureSnapshot: candidateFeatureSnapshot,
            taskBinding,
            workspaceRevision: workspace.workspaceRevision,
          })
        : null
      : null; // Caller-provided dense candidates have no qualified representation receipt.
    const citations = contextManifest || (docResult.mode === 'POSTGRES_DENSE' && citationReadback.status === 'VERIFIED')
      ? citationReadback.citations : [];
    const recommendation = parsed.data.recommend && !contextManifest
      ? { status: 'BLOCKED', reason: docResult.mode === 'POSTGRES_DENSE' && citationReadback.status === 'VERIFIED'
          ? 'DOC14_DENSE_REPRESENTATION_UNPROVEN' : 'DOC14_CONTEXT_NOT_READY', recommendation: null }
      : parsed.data.recommend
      ? await recommendFromOfficialDocReadbackV1({
          requestId: task.id,
          query: parsed.data.query,
          readback: citationReadback,
          ...(lexicalOrdinalMap ? { candidateOrdinalMap: lexicalOrdinalMap } : {}),
          ...(candidateFeatureSnapshot ? { candidateFeatureSnapshot } : {}),
          taskBinding,
          workspaceRevision: workspace.workspaceRevision,
          python: ENV.PYTHON_PATH,
          llamaUrl: ENV.LLAMA_SERVER_URL,
          repoRoot: findRepoRoot(),
          signal: request.signal,
        })
      : null;
    return json({
      jsonrpc: '2.0',
      id: task.id,
      result: {
        id: task.id,
        status: { state: 'completed' },
        artifacts: [
          {
            artifactId: `admitted-doc-context:${task.id}`,
            name: 'atlas.a2a-doc-artifact.v1',
            parts: [
              {
                type: 'data',
                data: {
                  schema: 'atlas.a2a-doc-artifact.v1',
                  canonicalAuthority: false,
                  writesPerformed: false,
                  mode: docResult.mode,
                  query: docResult.query,
                  candidateSelection: parsed.data.candidateRefs ? {
                    status: 'DENSE_PROPOSAL_ONLY',
                    inputCount: parsed.data.candidateRefs.length,
                    sourceTextIncluded: false,
                  } : null,
                  citationReadbackStatus: citationReadback.status,
                  candidateOrdinalMap: lexicalOrdinalMap,
                  candidateOrdinalEnvelope: candidateOrdinalEnvelope?.success ? candidateOrdinalEnvelope.data : null,
                  universeSelectedCandidateSet,
                  candidateFeatureSnapshot,
                  candidateFeatureSnapshotStatus: candidateFeatureSnapshot ? 'MATERIALIZED' : 'UNAVAILABLE',
                  citationBlockers: citationReadback.blockers,
                  contextManifest,
                  recommendation,
                  citations
                }
              }
            ]
          }
        ]
      }
    });
  }

  // A2A skill "symbol-alignment": same handler and permission as the ACP tool atlas:symbol-align.
  // No LLM round, no writes.
  if (task.metadata?.skill === 'symbol-alignment') {
    const required = requiredAcpToolPermission('atlas:symbol-align');
    if (!hasPermission(derivePermissionGrant({ locals } as RequestEvent), required)) {
      return json({ error: { code: -32003, message: `Permission denied: '${required}' is required` } }, { status: 403 });
    }
    const { executeACPTool } = await import('$lib/server/services/knowledge-search/ACPToolRegistry.js');
    const res = await executeACPTool('atlas:symbol-align', {
      file: task.metadata.file,
      maxSymbols: task.metadata.maxSymbols,
      registry: task.metadata.registry,
    });
    return json({
      id: task.id,
      status: { state: res.success ? 'completed' : 'failed' },
      artifacts: [{ name: 'symbol-alignment', parts: [{ data: res.success ? res.data : { error: res.error } }] }],
      metadata: { skill: 'symbol-alignment', userId },
    });
  }

  // Extract text query from first text part
  const textPart = task.message.parts.find((p): p is { text: string } => 'text' in p);
  if (!textPart) {
    return json({ error: { code: -32600, message: 'Task message must contain a text part' } }, { status: 400 });
  }

  const query    = textPart.text;
  const pipeline = (task.metadata?.pipeline as string | undefined) ?? 'ace';

  recordSearchQuery({ query, pipeline: pipeline as HitPipeline, cacheHit: false, userId });

  // A2A skill "openspec-workboard": same read-only handler as the ACP tool
  // openspec:workboard_recommend (WORKBOARD-03). No LLM round, no writes.
  if (task.metadata?.skill === 'openspec-workboard') {
    const { executeACPTool } = await import('$lib/server/services/knowledge-search/ACPToolRegistry.js');
    const res = await executeACPTool('openspec:workboard_recommend', {
      limit: task.metadata?.limit,
      change_id: task.metadata?.change_id,
      released_events: task.metadata?.released_events,
    });
    return json({
      id: task.id,
      status: { state: res.success ? 'completed' : 'failed' },
      artifacts: [{ name: 'workboard', parts: [{ data: res.success ? res.data : { error: res.error } }] }],
      metadata: { skill: 'openspec-workboard', userId },
    });
  }

  // Streaming A2A (tasks/sendSubscribe) — client sends Accept: text/event-stream
  const wantsStream = request.headers.get('accept')?.includes('text/event-stream');

  if (wantsStream) {
    return handleA2AStream(task.id, query, pipeline, userId);
  }

  // Non-streaming A2A (tasks/send) — return completed TaskResult
  try {
    const result = await runGemma4Agent(query, {
      pipeline,
      userId,
      sessionId: userId,
      metadata: {
        ...withoutToolGrants(task.metadata),
        taskId: task.id,
      },
    });

    const taskResult: A2ATaskResult = {
      id: task.id,
      status: { state: 'completed' },
      artifacts: [
        {
          name: 'answer',
          parts: [{ text: result.answer }],
        },
        {
          name: 'metadata',
          parts: [
            {
              data: {
                toolsUsed: result.toolsUsed,
                rounds: result.rounds,
                durationMs: result.durationMs,
                sources: result.sources,
                cacheTrace: result.cacheTrace,
                errorFixMemoryHit: result.errorFixMemoryHit,
                verificationStatus: result.verificationStatus,
                goToolClusterContext: result.goToolClusterContext,
              },
            },
          ],
        },
      ],
      metadata: { pipeline, userId },
    };

    return json(taskResult);
  } catch (err) {
    const message = (err as Error).message;
    console.error('[agent] A2A task failed:', message);

    const failedResult: A2ATaskResult = {
      id: task.id,
      status: {
        state: 'failed',
        message: {
          role: 'agent',
          parts: [
            {
              text:
                ENV.NODE_ENV !== 'production' || ENV.DEV_BYPASS_AUTH
                  ? `Agent failed — ${message}`
                  : 'Agent failed — model may be unavailable',
            },
          ],
        },
      },
    };
    return json(failedResult, { status: 503 });
  }
}

// ── A2A SSE streaming (tasks/sendSubscribe) ───────────────────────────────────

function handleA2AStream(taskId: string, query: string, pipeline: string, userId: string): Response {
  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (event: string, data: unknown) =>
        controller.enqueue(enc.encode(sseEvent(event, data)));

      // Emit: submitted
      send('task_status', {
        id:     taskId,
        status: { state: 'submitted' },
        final:  false,
      });

      // Emit: working
      send('task_status', {
        id:     taskId,
        status: { state: 'working' },
        final:  false,
      });

      try {
        const result = await runGemma4Agent(query, {
          pipeline,
          userId,
          sessionId: userId,
          metadata: {
            source: 'a2a-stream',
            taskId,
            ...(typeof taskId === 'string' ? { route: taskId } : {}),
          },
        });

        // Emit answer artifact
        send('task_artifact', {
          id:       taskId,
          artifact: {
            name:  'answer',
            index: 0,
            parts: [{ text: result.answer }],
          },
        });

        // Emit metadata artifact
        send('task_artifact', {
          id:       taskId,
          artifact: {
            name:  'metadata',
            index: 1,
            parts: [{ data: {
              toolsUsed:  result.toolsUsed,
              rounds:     result.rounds,
              durationMs: result.durationMs,
            }}],
          },
        });

        // Emit: completed (final)
        send('task_status', {
          id:     taskId,
          status: { state: 'completed' },
          final:  true,
        });
      } catch (err) {
        console.error('[agent] A2A stream failed:', (err as Error).message);
        send('task_status', {
          id:     taskId,
          status: {
            state:   'failed',
            message: { role: 'agent', parts: [{ text: 'Agent failed' }] },
          },
          final: true,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type':  'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection':    'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
