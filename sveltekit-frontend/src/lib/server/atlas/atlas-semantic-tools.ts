import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { buildStreamPreamble } from '$lib/server/mcp/atlas-tools-client.js';
import { searchEvidenceViaGrpc } from '$lib/server/grpc/retrieval-client.js';
import { buildSemanticSignalPacket } from './semantic-signal-routing.js';
import { createAtlasSearchAdapter } from './retrieval/search-runtime-adapter.js';
import { AtlasState, createAtlasRuntimeContext, type AtlasRuntimeContext, type RuntimeObservation } from './atlas-runtime-context.js';
import { estimateExecutionState, isTransitionAllowed } from './atlas-fsm-policy.js';
import {
  createHeadroomCcrClientV1,
  type HeadroomCcrClientOptionsV1,
  type HeadroomCcrCompressReceiptV1,
  type HeadroomCcrRetrieveReceiptV1,
  type HeadroomMessageV1,
} from './context/headroom-ccr-client-v1.js';
import { buildGanMcpHookObservationV1 } from '../../../../../packages/atlas-core/src/validation/gan-validation-hook-v1.js';

export type AtlasSemanticToolName =
  | 'atlas.discover'
  | 'atlas.retrieve'
  | 'atlas.build_context'
  | 'atlas.inspect_runtime'
  | 'atlas.apply_change'
  | 'atlas.validate_change'
  | 'atlas.delegate';

export interface AtlasSemanticToolDefinition {
  name: AtlasSemanticToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface AtlasSemanticRuntimeInput {
  runId?: string;
  threadId?: string;
  resourceId?: string;
  workspaceId?: string;
  workspaceRevision?: string;
  packetKey?: string;
  packetRevision?: string;
  state?: AtlasState;
  confidence?: number;
  tokenBudget?: {
    maximumInput?: number;
    remainingInput?: number;
  };
  authority?: {
    mutationAllowed?: boolean;
    postgresCanonical?: boolean;
  };
  parentSpanId?: string;
  correlationId?: string;
}

export interface AtlasSemanticObservationInput extends Partial<RuntimeObservation> {
  state?: AtlasState;
}

export interface AtlasSemanticRetrieveInput {
  query: string;
  topK?: number;
  lanes?: Array<'dense' | 'sparse' | 'graph' | 'symbol' | 'temporal' | 'centroid'>;
  runtime?: AtlasSemanticRuntimeInput;
  withGraphExpansion?: boolean;
  mock?: boolean;
}

export interface AtlasSemanticBuildContextInput extends AtlasSemanticRetrieveInput {
  includePreamble?: boolean;
}

export interface AtlasSemanticValidateChangeInput {
  runtime?: AtlasSemanticRuntimeInput;
  observation: AtlasSemanticObservationInput;
}

export interface AtlasSemanticDelegateInput {
  target: string;
  runtime?: AtlasSemanticRuntimeInput;
  reason?: string;
}

export interface AtlasSemanticToolResult {
  ok: boolean;
  tool: AtlasSemanticToolName;
  runtime: AtlasRuntimeContext;
  state: AtlasState;
  confidence: number;
  mock: boolean;
  backend: 'grpc' | 'search-runtime' | 'mock' | 'fsm';
  data: Record<string, unknown>;
  ganValidation: ReturnType<typeof buildGanMcpHookObservationV1>;
}

const runtimeSchema = z
  .object({
    runId: z.string().min(1).optional(),
    threadId: z.string().min(1).optional(),
    resourceId: z.string().min(1).optional(),
    workspaceId: z.string().min(1).optional(),
    workspaceRevision: z.string().min(1).optional(),
    packetKey: z.string().min(1).optional(),
    packetRevision: z.string().min(1).optional(),
    state: z.nativeEnum(AtlasState).optional(),
    confidence: z.number().min(0).max(1).optional(),
    tokenBudget: z
      .object({
        maximumInput: z.number().int().positive().optional(),
        remainingInput: z.number().int().nonnegative().optional(),
      })
      .optional(),
    authority: z
      .object({
        mutationAllowed: z.boolean().optional(),
        postgresCanonical: z.boolean().optional(),
      })
      .optional(),
    parentSpanId: z.string().min(1).optional(),
    correlationId: z.string().min(1).optional(),
  })
  .partial();

const observationSchema = z.object({
  // No receipt is a blocked observation, never a successful placeholder.
  lastTool: z.string().min(1).default('none'),
  lastToolSucceeded: z.boolean().default(false),
  receiptId: z.string().min(1).optional(),
  receiptChecksum: z.string().min(1).optional(),
  lastToolError: z.string().optional(),
  // No receipt means no observed retrieval confidence.
  retrievalConfidence: z.number().min(0).max(1).default(0),
  evidenceCount: z.number().int().nonnegative().default(0),
  validationStatus: z.enum(['PASS', 'WARN', 'FAIL']).default('FAIL'),
  authFailure: z.boolean().default(false),
  revisionMismatch: z.boolean().default(false),
  tokenPressure: z.number().min(0).max(1).default(0),
  taskDescription: z.string().optional(),
  iterationNumber: z.number().int().nonnegative().default(0),
  state: z.nativeEnum(AtlasState).optional(),
});

const retrieveInputSchema = z.object({
  query: z.string().trim().min(1),
  topK: z.number().int().min(1).max(50).default(12),
  lanes: z.array(z.enum(['dense', 'sparse', 'graph', 'symbol', 'temporal', 'centroid'])).default(['dense', 'sparse', 'graph']),
  runtime: runtimeSchema.optional(),
  withGraphExpansion: z.boolean().default(false),
  mock: z.boolean().default(false),
});

const buildContextInputSchema = retrieveInputSchema.extend({
  includePreamble: z.boolean().default(true),
});

const validateInputSchema = z.object({
  runtime: runtimeSchema.optional(),
  observation: observationSchema,
});

const delegateInputSchema = z.object({
  target: z.string().min(1),
  reason: z.string().optional(),
  runtime: runtimeSchema.optional(),
});

export const ATLAS_SEMANTIC_TOOL_DEFINITIONS: AtlasSemanticToolDefinition[] = [
  {
    name: 'atlas.discover',
    description: 'Inspect retrieval health for an explicitly revision-qualified Atlas runtime.',
    inputSchema: {
      type: 'object',
      properties: {
        runtime: { type: 'object' },
      },
      required: ['runtime'],
    },
  },
  {
    name: 'atlas.retrieve',
    description: 'Return unresolved retrieval candidates. Runtime identity is caller-supplied and unverified; this tool does not admit evidence.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        topK: { type: 'number', default: 12 },
        lanes: {
          type: 'array',
          items: { type: 'string', enum: ['dense', 'sparse', 'graph', 'symbol', 'temporal', 'centroid'] },
        },
        runtime: { type: 'object' },
        withGraphExpansion: { type: 'boolean', default: false },
        mock: { type: 'boolean', default: false },
      },
      required: ['query', 'runtime'],
    },
  },
  {
    name: 'atlas.build_context',
    description: 'Build a bounded context packet from explicitly revision-qualified retrieval input.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        topK: { type: 'number', default: 12 },
        lanes: {
          type: 'array',
          items: { type: 'string', enum: ['dense', 'sparse', 'graph', 'symbol', 'temporal', 'centroid'] },
        },
        runtime: { type: 'object' },
        includePreamble: { type: 'boolean', default: true },
      },
      required: ['query', 'runtime'],
    },
  },
  {
    name: 'atlas.inspect_runtime',
    description: 'Inspect an explicitly revision-qualified runtime and FSM policy without mutation.',
    inputSchema: {
      type: 'object',
      properties: {
        runtime: { type: 'object' },
        observation: { type: 'object' },
      },
      required: ['runtime'],
    },
  },
  {
    name: 'atlas.apply_change',
    description: 'Stubbed mutation wrapper. Returns a dry-run style response and does not write to production stores.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string' },
        patch: { type: 'object' },
        runtime: { type: 'object' },
        dryRun: { type: 'boolean', default: true },
      },
      required: ['target', 'runtime'],
    },
  },
  {
    name: 'atlas.validate_change',
    description: 'Validate a candidate state transition against the Atlas FSM policy and return the next allowed tools.',
    inputSchema: {
      type: 'object',
      properties: {
        runtime: { type: 'object' },
        observation: { type: 'object' },
      },
      required: ['observation', 'runtime'],
    },
  },
  {
    name: 'atlas.delegate',
    description: 'Stub delegation lane for ACP / A2A handoff bookkeeping. No live delegation is performed.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string' },
        reason: { type: 'string' },
        runtime: { type: 'object' },
      },
      required: ['target', 'runtime'],
    },
  },
];

function normalizeRuntimeContext(runtime?: AtlasSemanticRuntimeInput): AtlasRuntimeContext {
  const seed = runtimeSchema.parse(runtime ?? {});
  if (!seed.workspaceId || !seed.workspaceRevision || !seed.packetKey || !seed.packetRevision) {
    throw new Error('REVISION_QUALIFIED_RUNTIME_REQUIRED');
  }
  return {
    ...createAtlasRuntimeContext({
      runId: seed.runId ?? randomUUID(),
      threadId: seed.threadId ?? 'atlas-thread',
      resourceId: seed.resourceId ?? 'atlas-resource',
      workspaceId: seed.workspaceId,
      packetKey: seed.packetKey,
      workspaceRevision: seed.workspaceRevision,
      packetRevision: seed.packetRevision,
      initialState: seed.state ?? AtlasState.DISCOVER,
      tokenBudget: seed.tokenBudget?.maximumInput ?? 8192,
    }),
    workspaceRevision: seed.workspaceRevision,
    packetRevision: seed.packetRevision,
    confidence: seed.confidence ?? 0.5,
    tokenBudget: {
      maximumInput: seed.tokenBudget?.maximumInput ?? 8192,
      remainingInput: seed.tokenBudget?.remainingInput ?? seed.tokenBudget?.maximumInput ?? 8192,
    },
    authority: {
      mutationAllowed: false,
      postgresCanonical: true,
    },
    parentSpanId: seed.parentSpanId,
    correlationId: seed.correlationId,
  };
}

function makeResult(
  tool: AtlasSemanticToolName,
  runtime: AtlasRuntimeContext,
  state: AtlasState,
  confidence: number,
  backend: AtlasSemanticToolResult['backend'],
  data: Record<string, unknown>,
  mock = false,
): AtlasSemanticToolResult {
  const resultData = {
    ...data,
    workspaceAuthorityStatus: 'UNVERIFIED_CALLER_INPUT',
    canonicalEvidenceValidity: 'NOT_ADMITTED',
    canonicalAuthority: false,
    writesPerformed: false,
  };
  return {
    ok: true,
    tool,
    runtime,
    state,
    confidence,
    mock,
    backend,
    data: resultData,
    ganValidation: buildGanMcpHookObservationV1({
      toolName: tool,
      resultOk: true,
      workspaceRevision: runtime.workspaceRevision,
      packetKey: runtime.packetKey,
      packetRevision: runtime.packetRevision,
      canonicalEvidenceValidity: String(resultData.canonicalEvidenceValidity),
      canonicalAuthority: false,
      writesPerformed: false,
    }),
  };
}

function makeBlockedResult(
  tool: AtlasSemanticToolName,
  runtime: AtlasRuntimeContext,
  reason: string,
): AtlasSemanticToolResult {
  const data = {
    error: reason,
    evidence: [],
    workspaceAuthorityStatus: 'UNVERIFIED_CALLER_INPUT',
    canonicalEvidenceValidity: 'NOT_ADMITTED',
    canonicalAuthority: false,
    writesPerformed: false,
  };
  return {
    ok: false,
    tool,
    runtime,
    state: AtlasState.RECOVER,
    confidence: 0,
    mock: false,
    backend: 'fsm',
    data,
    ganValidation: buildGanMcpHookObservationV1({
      toolName: tool,
      resultOk: false,
      workspaceRevision: runtime.workspaceRevision,
      packetKey: runtime.packetKey,
      packetRevision: runtime.packetRevision,
      canonicalEvidenceValidity: String(data.canonicalEvidenceValidity),
      canonicalAuthority: false,
      writesPerformed: false,
    }),
  };
}

async function inspectRuntime(runtime?: AtlasSemanticRuntimeInput, observation?: AtlasSemanticObservationInput) {
  const ctx = normalizeRuntimeContext(runtime);
  const obs = observationSchema.parse(observation ?? {});
  const inference = estimateExecutionState(ctx.state, obs, ctx);
  return makeResult('atlas.inspect_runtime', ctx, inference.state, inference.confidence, 'fsm', {
    allowedTools: inference.allowedTools,
    allowMutation: inference.allowMutation,
    recoveryAction: inference.recoveryAction ?? null,
    observation: obs,
  });
}

async function discover(runtime?: AtlasSemanticRuntimeInput) {
  const ctx = normalizeRuntimeContext(runtime);
  const retrievalHealth = await import('$lib/server/grpc/retrieval-client.js')
    .then((mod) => mod.checkRetrievalHealth())
    .catch(() => ({ available: false, enabled: false, url: 'unavailable', service: 'retrieval-service' }));

  return makeResult('atlas.discover', ctx, ctx.state, ctx.confidence, 'grpc', {
    retrievalHealth,
    allowedTools: estimateExecutionState(ctx.state, observationSchema.parse({})).allowedTools,
  });
}

async function retrieve(input: AtlasSemanticRetrieveInput) {
  const params = retrieveInputSchema.parse(input);
  const runtime = normalizeRuntimeContext(params.runtime);
  const query = params.query.trim();
  const semanticSignal = buildSemanticSignalPacket({
    query,
    subjectId: runtime.packetKey,
    workspaceId: runtime.workspaceId,
    workspaceRevision: runtime.workspaceRevision,
    producer: 'atlas.semantic_tools',
    producerRevision: 'phase109a.semantic_signal.v1',
    packetKey: runtime.packetKey,
    packetRevision: runtime.packetRevision,
    activeGoal: 'retrieve bounded evidence',
    currentPlanStep: 'retrieve',
    problem: 'Need compact evidence retrieval without flooding context',
    proposedAction: 'Use bounded lane planning and compact signal packets',
    validationCriteria: ['compact summary produced', 'bounded lanes selected', 'evidence references preserved'],
    rollbackPlan: ['fall back to canonical search runtime', 'keep retrieval data plane unchanged'],
    status: 'RUNTIME_PROOF_PENDING',
    loopState: 'RETRIEVE',
    loopTool: 'atlas.retrieve',
    loopResult: 'PENDING',
    loopEvidenceCoverage: 0,
    loopTokenPressure: 1 - runtime.tokenBudget.remainingInput / runtime.tokenBudget.maximumInput,
  });

  if (params.mock && process.env.NODE_ENV !== 'test' && process.env.VITEST !== 'true') {
    return makeBlockedResult('atlas.retrieve', runtime, 'MOCK_RETRIEVAL_TEST_ONLY');
  }

  if (params.mock) {
    return makeResult('atlas.retrieve', runtime, AtlasState.RETRIEVE, 0, 'mock', {
      query,
      topK: params.topK,
      lanes: params.lanes,
      evidence: [],
      note: 'mock retrieval enabled',
      semanticSignal: semanticSignal.compactSummary,
      proofManifest: semanticSignal.proofManifest,
    }, true);
  }

  let grpcHit: Awaited<ReturnType<typeof searchEvidenceViaGrpc>> | null = null;
  let grpcFallbackStatus: 'NO_RESULT' | 'REQUEST_FAILED' | null = null;
  try {
    grpcHit = await searchEvidenceViaGrpc({ query, limit: params.topK });
    if (!grpcHit) grpcFallbackStatus = 'NO_RESULT';
  } catch {
    grpcFallbackStatus = 'REQUEST_FAILED';
  }
  if (grpcHit) {
    return makeResult('atlas.retrieve', runtime, AtlasState.RETRIEVE, 0, 'grpc', {
      query,
      topK: params.topK,
      lanes: params.lanes,
      semanticSignal: semanticSignal.compactSummary,
      proofManifest: semanticSignal.proofManifest,
      candidateRefs: grpcHit.results.map((result) => ({
        evidenceId: result.evidenceId,
        sourceLocator: result.metadata?.fileName ?? null,
        score: result.score,
        identityStatus: 'UNRESOLVED',
      })),
      timing: grpcHit.timing,
      cacheSource: grpcHit.cacheSource ?? null,
    });
  }

  const search = createAtlasSearchAdapter({
    userId: runtime.resourceId,
    caseId: runtime.workspaceId,
  });

  let result: Awaited<ReturnType<ReturnType<typeof createAtlasSearchAdapter>['search']>>;
  try {
    result = await search.search({
      query,
      topK: params.topK,
      withGraphExpansion: params.withGraphExpansion,
    });
  } catch {
    return makeBlockedResult('atlas.retrieve', runtime, 'SEARCH_RUNTIME_UNAVAILABLE');
  }

  return makeResult('atlas.retrieve', runtime, AtlasState.RETRIEVE, 0, 'search-runtime', {
    query,
    topK: params.topK,
    lanes: params.lanes,
    semanticSignal: semanticSignal.compactSummary,
    proofManifest: semanticSignal.proofManifest,
    candidateRefs: result.topPacketKeys.map((candidateRef) => ({
      candidateRef,
      identityStatus: 'UNRESOLVED',
    })),
    candidateCount: result.packets.length,
    metadata: result.metadata,
    provenance: result.provenance,
    graphExpansionStatus: result.graphExpansionStatus,
    grpcFallbackStatus,
  }, false);
}

async function buildContext(input: AtlasSemanticBuildContextInput) {
  const params = buildContextInputSchema.parse(input);
  const runtime = normalizeRuntimeContext(params.runtime);
  if (!params.mock) {
    return makeBlockedResult('atlas.build_context', runtime, 'VERIFIED_CONTEXT_SERVICE_NOT_CONFIGURED');
  }

  const retrieval = await retrieve({
    query: params.query,
    topK: params.topK,
    lanes: params.lanes,
    runtime: params.runtime,
    withGraphExpansion: params.withGraphExpansion,
    mock: params.mock,
  });
  if (!retrieval.ok) {
    const error = (retrieval.data as { error?: unknown }).error;
    return makeBlockedResult(
      'atlas.build_context',
      runtime,
      typeof error === 'string' ? error : 'VERIFIED_CONTEXT_SERVICE_NOT_CONFIGURED',
    );
  }

  const preamble = params.includePreamble
    ? await buildStreamPreamble(params.query, Math.min(params.topK, 12)).catch(() => null)
    : null;

  return makeResult('atlas.build_context', runtime, AtlasState.SYNTHESIZE, retrieval.confidence, retrieval.backend, {
    query: params.query,
    topK: params.topK,
    lanes: params.lanes,
    retrieval: retrieval.data,
    preamble,
    semanticSignal: (retrieval.data as Record<string, unknown>).semanticSignal ?? null,
    proofManifest: (retrieval.data as Record<string, unknown>).proofManifest ?? null,
    contextBlob: JSON.stringify({
      runtime: {
        runId: runtime.runId,
        threadId: runtime.threadId,
        workspaceId: runtime.workspaceId,
        packetKey: runtime.packetKey,
        state: runtime.state,
      },
      semanticSignal: (retrieval.data as Record<string, unknown>).semanticSignal ?? null,
      retrieval: retrieval.data,
      preamble,
    }),
  }, retrieval.mock);
}

async function validateChange(input: AtlasSemanticValidateChangeInput) {
  const params = validateInputSchema.parse(input);
  const runtime = normalizeRuntimeContext(params.runtime);
  const inference = estimateExecutionState(runtime.state, params.observation, runtime);

  return makeResult('atlas.validate_change', runtime, inference.state, inference.confidence, 'fsm', {
    allowedTools: inference.allowedTools,
    allowMutation: inference.allowMutation,
    recoveryAction: inference.recoveryAction ?? null,
    transitionAllowed: isTransitionAllowed(runtime.state, inference.state, params.observation, runtime),
    observation: params.observation,
  });
}

async function applyChange(input: { target: string; patch?: unknown; runtime?: AtlasSemanticRuntimeInput; dryRun?: boolean }) {
  const runtime = normalizeRuntimeContext(input.runtime);
  return makeResult('atlas.apply_change', runtime, AtlasState.MUTATE, 0.2, 'mock', {
    target: input.target,
    dryRun: input.dryRun ?? true,
    applied: false,
    reason: 'Mutation path is intentionally stubbed until a validated apply queue exists.',
    patch: input.patch ?? null,
  }, true);
}

async function delegate(input: AtlasSemanticDelegateInput) {
  const params = delegateInputSchema.parse(input);
  const runtime = normalizeRuntimeContext(params.runtime);
  return makeResult('atlas.delegate', runtime, AtlasState.WAIT_EXTERNAL, runtime.confidence, 'mock', {
    target: params.target,
    reason: params.reason ?? 'delegation stub',
    delegated: false,
    transport: 'none',
  }, true);
}

export async function handleAtlasSemanticToolCall(
  name: AtlasSemanticToolName,
  args: Record<string, unknown>,
): Promise<AtlasSemanticToolResult> {
  switch (name) {
    case 'atlas.discover':
      return discover((args.runtime as AtlasSemanticRuntimeInput | undefined) ?? undefined);
    case 'atlas.retrieve':
      return retrieve(args as unknown as AtlasSemanticRetrieveInput);
    case 'atlas.build_context':
      return buildContext(args as unknown as AtlasSemanticBuildContextInput);
    case 'atlas.inspect_runtime':
      return inspectRuntime(
        (args.runtime as AtlasSemanticRuntimeInput | undefined) ?? undefined,
        (args.observation as AtlasSemanticObservationInput | undefined) ?? undefined,
      );
    case 'atlas.apply_change':
      return applyChange(args as { target: string; patch?: unknown; runtime?: AtlasSemanticRuntimeInput; dryRun?: boolean });
    case 'atlas.validate_change':
      return validateChange(args as unknown as AtlasSemanticValidateChangeInput);
    case 'atlas.delegate':
      return delegate(args as unknown as AtlasSemanticDelegateInput);
    default:
      throw new Error(`Unsupported atlas semantic tool: ${name}`);
  }
}

export async function compressHeadroomCcrPromptForRuntimeV1(
  input: {
    runtime?: AtlasSemanticRuntimeInput;
    model?: string;
    messages: HeadroomMessageV1[];
  },
  clientOptions?: HeadroomCcrClientOptionsV1,
): Promise<{
  runtime: AtlasRuntimeContext;
  receipt: HeadroomCcrCompressReceiptV1;
  canonicalAuthority: false;
  replacementCanonicalEvidence: false;
  canonicalEvidenceValidity: 'NOT_ADMITTED';
  writesPerformed: false;
}> {
  const runtime = normalizeRuntimeContext(input.runtime);
  const client = createHeadroomCcrClientV1(clientOptions);
  const receipt = await client.compress({
    model: input.model ?? 'ornith-1.5-9b',
    messages: input.messages,
    config: { mode: 'ccr', compress_user_messages: true, keep_turns: 1 },
  });

  return {
    runtime,
    receipt,
    canonicalAuthority: false,
    replacementCanonicalEvidence: false,
    canonicalEvidenceValidity: 'NOT_ADMITTED',
    writesPerformed: false,
  };
}

export async function retrieveHeadroomCcrHashForRuntimeV1(
  input: {
    runtime?: AtlasSemanticRuntimeInput;
    hash: string;
    expectedOriginalText?: string;
  },
  clientOptions?: HeadroomCcrClientOptionsV1,
): Promise<{
  runtime: AtlasRuntimeContext;
  receipt: HeadroomCcrRetrieveReceiptV1;
  canonicalAuthority: false;
  replacementCanonicalEvidence: false;
  canonicalEvidenceValidity: 'NOT_ADMITTED';
  writesPerformed: false;
}> {
  const runtime = normalizeRuntimeContext(input.runtime);
  const client = createHeadroomCcrClientV1(clientOptions);
  const receipt = await client.retrieve({
    hash: input.hash,
    expectedOriginalText: input.expectedOriginalText,
  });

  return {
    runtime,
    receipt,
    canonicalAuthority: false,
    replacementCanonicalEvidence: false,
    canonicalEvidenceValidity: 'NOT_ADMITTED',
    writesPerformed: false,
  };
}
