import { z } from 'zod';
import { createHash } from 'node:crypto';
// WORKFLOW-ACTION-SCHEMA-ADOPTION-02: workflowActionFromDagNode() below constructs via this
// canonical schema first, then projects down to the local WorkflowActionEventV1Schema shape via
// fromCanonicalWorkflowActionEvent(). It previously called WorkflowActionEventV1Schema.parse()
// directly -- a second, independent construction path for the same schema identity
// ('atlas.workflow-action.v1'), which is exactly the "second uncoordinated peer owner" pattern
// root CLAUDE.md's "One Canonical Runtime Owner Per Capability" section prohibits. Verified
// before this change that workflowActionFromDagNode() has zero real (non-test) callers anywhere
// in the repo, so this was a zero-live-migration-risk conversion, not a behavior change for any
// running code.
import { workflowActionEventSchema } from '@deeds/parent-atlas/core/workflow-action-event';

/**
 * Typed adapter boundary for the existing LangGraph/MCP tool execution owner.
 * This does not replace `ai/langgraph-dag.ts`; it gives retrieval/context
 * expansion a deterministic handoff into tool scheduling.
 */
export const ContextToolDagNodeKindSchema = z.enum([
  'QUERY_CLASSIFICATION',
  'RETRIEVAL',
  'STRUCTURAL_REFINE',
  'CONTEXT_FANOUT',
  'RERANK',
  'EXACT_PROMOTION',
  'MCP_TOOL_CALL',
  'VALIDATE',
  'MATERIALIZE',
]);
export type ContextToolDagNodeKind = z.infer<typeof ContextToolDagNodeKindSchema>;

export const ContextToolDagNodeV1Schema = z.object({
  nodeId: z.string().min(1),
  kind: ContextToolDagNodeKindSchema,
  dependsOn: z.array(z.string().min(1)).max(64),
  canonicalIds: z.array(z.string().min(1)).max(4096),
  toolName: z.string().min(1).nullable(),
  readOnly: z.boolean(),
  requiresExactPromotion: z.boolean(),
  requiresValidation: z.boolean(),
  maxAttempts: z.number().int().min(1).max(16),
}).strict();
export type ContextToolDagNodeV1 = z.infer<typeof ContextToolDagNodeV1Schema>;

export const ContextToolDagV1Schema = z.object({
  schema: z.literal('atlas.context-tool-dag.v1'),
  workflowId: z.string().min(1),
  workflowRevision: z.number().int().nonnegative(),
  requestId: z.string().min(1),
  workspaceRevision: z.string().min(1),
  graphRevision: z.string().min(1).nullable(),
  nodes: z.array(ContextToolDagNodeV1Schema).min(1).max(4096),
  canonicalWritesAllowed: z.boolean(),
  producerRevision: z.string().min(1),
}).strict();
export type ContextToolDagV1 = z.infer<typeof ContextToolDagV1Schema>;

export const WorkflowActionEventV1Schema = z.object({
  schema: z.literal('atlas.workflow-action.v1'),
  workflowId: z.string().min(1),
  workflowRevision: z.number().int().nonnegative(),
  sequence: z.number().int().nonnegative(),
  actionId: z.string().min(1),
  parentActionId: z.string().min(1).nullable(),
  dagNodeId: z.string().min(1),
  attempt: z.number().int().min(1),
  lane: z.enum([
    'planner', 'lexical', 'ast', 'semantic', 'graph', 'gpu', 'tool',
    'validator', 'materializer', 'acp', 'a2a',
  ]),
  transport: z.enum(['local', 'grpc', 'rabbitmq', 'acp', 'a2a', 'mcp']).nullable(),
  kind: z.enum([
    'scheduled', 'started', 'progress', 'artifact', 'blocked', 'retrying',
    'validated', 'failed', 'completed',
  ]),
  canonicalIds: z.array(z.string().min(1)).max(4096),
  evidenceRefs: z.array(z.string().min(1)).max(4096),
  toolName: z.string().min(1).nullable(),
  mutationRequested: z.boolean(),
  validationRequired: z.boolean(),
  producerRevision: z.string().min(1),
}).strict();
export type WorkflowActionEventV1 = z.infer<typeof WorkflowActionEventV1Schema>;

function assertDag(nodes: readonly ContextToolDagNodeV1[]): void {
  const byId = new Map(nodes.map((node) => [node.nodeId, node] as const));
  if (byId.size !== nodes.length) throw new Error('ContextToolDag contains duplicate node IDs');
  for (const node of nodes) {
    for (const dependency of node.dependsOn) {
      if (!byId.has(dependency)) throw new Error(`DAG dependency is missing: ${dependency}`);
      if (dependency === node.nodeId) throw new Error(`DAG node self-dependency: ${node.nodeId}`);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`ContextToolDag cycle detected at ${id}`);
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of [...byId.keys()].sort()) visit(id);
}

/**
 * Tool calls that can mutate state must depend on exact promotion; every
 * mutation path must then pass through a validator before materialization.
 */
export function validateContextToolDag(raw: ContextToolDagV1): ContextToolDagV1 {
  const dag = ContextToolDagV1Schema.parse(raw);
  assertDag(dag.nodes);
  if (dag.nodes.some((node) => node.nodeId === 'GRAPH_EXPANSION') && dag.graphRevision === null) {
    throw new Error('GRAPH_EXPANSION requires an admitted graphRevision');
  }
  const byId = new Map(dag.nodes.map((node) => [node.nodeId, node] as const));

  const ancestors = (node: ContextToolDagNodeV1): ContextToolDagNodeV1[] => {
    const result: ContextToolDagNodeV1[] = [];
    const seen = new Set<string>();
    const stack = [...node.dependsOn];
    while (stack.length > 0) {
      const id = stack.pop();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const parent = byId.get(id);
      if (!parent) continue;
      result.push(parent);
      stack.push(...parent.dependsOn);
    }
    return result;
  };

  for (const node of dag.nodes) {
    if (node.kind !== 'MCP_TOOL_CALL') continue;
    const upstream = ancestors(node);
    if (node.requiresExactPromotion && !upstream.some((parent) => parent.kind === 'EXACT_PROMOTION')) {
      throw new Error(`MCP tool node ${node.nodeId} requires an EXACT_PROMOTION ancestor`);
    }
    if (!node.readOnly && !node.requiresValidation) {
      throw new Error(`mutating MCP tool node ${node.nodeId} must require validation`);
    }
    if (!node.readOnly && !dag.canonicalWritesAllowed) {
      throw new Error(`mutating MCP tool node ${node.nodeId} is blocked by canonicalWritesAllowed=false`);
    }
  }

  return dag;
}

/**
 * CTX-PREAGENT-01 / CONTEXT-DAG-01: projects a pre-agent stage list (see `selectPreAgentStages` in
 * `atlas/semantic-signal-routing.ts`) onto THIS DAG type, so no second DAG owner exists. Independent
 * lookups depend only on the analysis (and the cache probe) so they can run in parallel instead of the
 * model issuing them one per step; exact promotion joins them; the packet node depends on promotion.
 * Every node is read-only and canonicalWritesAllowed is false. AGENT_HANDOFF is the boundary and has no node.
 */
const PRE_AGENT_STAGE_KIND: Record<string, ContextToolDagNodeKind> = {
  QUERY_ANALYSIS: 'QUERY_CLASSIFICATION',
  CACHE_LOOKUP: 'RETRIEVAL',
  LEXICAL: 'RETRIEVAL',
  AST: 'RETRIEVAL',
  AST_STRUCTURAL_REFINE: 'STRUCTURAL_REFINE',
  MEMORY_PRIOR: 'RETRIEVAL',
  SEMANTIC_ROUTE: 'RETRIEVAL',
  GRAPH_EXPANSION: 'CONTEXT_FANOUT',
  ACE_PACKET_ASSEMBLY: 'MATERIALIZE',
};

export function buildContextToolDagFromPreAgentStages(input: {
  stages: readonly string[];
  workflowId: string;
  requestId: string;
  workspaceRevision: string;
  graphRevision: string | null;
  producerRevision: string;
}): ContextToolDagV1 {
  const lookups = input.stages.filter((s) => s !== 'QUERY_ANALYSIS' && s !== 'ACE_PACKET_ASSEMBLY' && s !== 'AGENT_HANDOFF');
  for (const s of input.stages) {
    if (s !== 'AGENT_HANDOFF' && !(s in PRE_AGENT_STAGE_KIND)) throw new Error(`unknown pre-agent stage ${s}`);
  }
  if (input.stages.includes('AST_STRUCTURAL_REFINE') && !input.stages.includes('LEXICAL')) {
    throw new Error('AST_STRUCTURAL_REFINE requires the LEXICAL stage');
  }
  const node = (nodeId: string, kind: ContextToolDagNodeKind, dependsOn: string[]): ContextToolDagNodeV1 => ({
    nodeId, kind, dependsOn, canonicalIds: [], toolName: null, readOnly: true,
    requiresExactPromotion: false, requiresValidation: false, maxAttempts: 1,
  });
  const nodes: ContextToolDagNodeV1[] = [node('QUERY_ANALYSIS', 'QUERY_CLASSIFICATION', [])];
  const gate = lookups.includes('CACHE_LOOKUP') ? ['CACHE_LOOKUP'] : [];
  if (gate.length) nodes.push(node('CACHE_LOOKUP', 'RETRIEVAL', ['QUERY_ANALYSIS']));
  for (const s of lookups) {
    if (s === 'CACHE_LOOKUP') continue;
    // AST here is the Postgres-backed lookup (retrieveASTMatches), which needs no file list, so it runs beside
    // LEXICAL. A file-parsing AST refinement (ast-grep) would be a separate node that depends on LEXICAL.
    const dependsOn = s === 'AST_STRUCTURAL_REFINE'
      ? ['LEXICAL']
      : ['QUERY_ANALYSIS', ...gate];
    nodes.push(node(s, PRE_AGENT_STAGE_KIND[s], dependsOn));
  }
  const lookupIds = lookups.filter((s) => s !== 'CACHE_LOOKUP');
  nodes.push(node('EXACT_PROMOTION', 'EXACT_PROMOTION', lookupIds.length ? lookupIds : ['QUERY_ANALYSIS']));
  nodes.push(node('ACE_PACKET_ASSEMBLY', 'MATERIALIZE', ['EXACT_PROMOTION']));
  return validateContextToolDag({
    schema: 'atlas.context-tool-dag.v1',
    workflowId: input.workflowId,
    workflowRevision: 0,
    requestId: input.requestId,
    workspaceRevision: input.workspaceRevision,
    graphRevision: input.graphRevision,
    nodes,
    canonicalWritesAllowed: false,
    producerRevision: input.producerRevision,
  });
}

/**
 * CONTEXT-DAG-01 executor (KAG-RUNNER-OWNER-01 option a): read-only, level-parallel, no database writes.
 * Runs each dependency level with Promise.all; a failed/timed-out node marks its dependents BLOCKED (never runs
 * them), except the EXACT_PROMOTION join, which degrades onto the lookups that succeeded. Refuses any DAG with a non-read-only node or canonicalWritesAllowed=true. The receipt is
 * transport evidence only (canonicalAuthority:false); it does not replace KagDagRunner or its persisted runs.
 */
export type ContextDagExecutionContextV1 = Pick<ContextToolDagV1,
  'workflowId' | 'workflowRevision' | 'requestId' | 'workspaceRevision' | 'graphRevision' | 'producerRevision'>;

export type ContextDagNodeHandlerV1 = (input: {
  nodeId: string;
  inputs: Record<string, unknown>;
  context?: ContextDagExecutionContextV1;
  signal: AbortSignal;
  idempotencyKey: string;
  attempt: number;
}) => Promise<unknown>;

export interface ContextDagNodeReceiptV1 {
  nodeId: string;
  kind: ContextToolDagNodeKind;
  level: number;
  status: 'OK' | 'FAILED' | 'BLOCKED' | 'NO_HANDLER';
  durationMs: number;
  error: string | null;
  /** Dependencies that did not succeed but did not stop this join node. */
  degradedDependencies: string[];
}

export interface ContextDagExecutionReceiptV1 {
  schema: 'atlas.context-dag-execution-receipt.v1';
  workflowId: string;
  requestId: string;
  levels: string[][];
  nodes: ContextDagNodeReceiptV1[];
  outputs: Record<string, unknown>;
  ok: boolean;
  /** Not every node succeeded, but the packet node did: usable partial evidence (see degradedDependencies). */
  degraded: boolean;
  writesPerformed: false;
  canonicalAuthority: false;
}

/** Dependencies that only order execution: their failure is recorded as degraded but never blocks a dependent. */
const SOFT_DEPENDENCY_IDS: ReadonlySet<string> = new Set(['CACHE_LOOKUP']);

export async function executeContextToolDagV1(
  rawDag: ContextToolDagV1,
  handlers: Readonly<Record<string, ContextDagNodeHandlerV1>>,
  options: { nodeTimeoutMs?: number; maxConcurrency?: number; signal?: AbortSignal; retryBudget?: number } = {},
): Promise<ContextDagExecutionReceiptV1> {
  const dag = validateContextToolDag(rawDag);
  if (dag.canonicalWritesAllowed || dag.nodes.some((n) => !n.readOnly)) {
    throw new Error('executeContextToolDagV1 only runs read-only DAGs with canonicalWritesAllowed=false');
  }
  const timeoutMs = options.nodeTimeoutMs ?? 30_000;
  const concurrency = options.maxConcurrency ?? 8;
  let retriesRemaining = options.retryBudget ?? 0;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 64 ||
      !Number.isSafeInteger(retriesRemaining) || retriesRemaining < 0 || retriesRemaining > 64)
    throw new Error('CONTEXT_DAG_EXECUTION_BUDGET_INVALID');
  const byId = new Map(dag.nodes.map((n) => [n.nodeId, n] as const));
  const levelOf = new Map<string, number>();
  const levelFor = (id: string): number => {
    const cached = levelOf.get(id);
    if (cached !== undefined) return cached;
    const deps = byId.get(id)!.dependsOn;
    const level = deps.length === 0 ? 0 : 1 + Math.max(...deps.map(levelFor));
    levelOf.set(id, level);
    return level;
  };
  for (const n of dag.nodes) levelFor(n.nodeId);
  const maxLevel = Math.max(...levelOf.values());
  const levels: string[][] = Array.from({ length: maxLevel + 1 }, () => []);
  for (const n of dag.nodes) levels[levelOf.get(n.nodeId)!].push(n.nodeId);
  for (const l of levels) l.sort();

  const outputs: Record<string, unknown> = {};
  const receipts = new Map<string, ContextDagNodeReceiptV1>();
  // A handler may ignore cancellation. Keep its slot until the underlying work settles.
  let activeHandlers = 0;
  const runBounded = async (run: (signal: AbortSignal) => Promise<unknown>) => {
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error('CONTEXT_DAG_CANCELLED'));
    if (options.signal?.aborted) cancel();
    else options.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(new Error(`node timed out after ${timeoutMs}ms`)), timeoutMs);
    let onAbort: (() => void) | undefined;
    try {
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(controller.signal.reason);
        if (controller.signal.aborted) onAbort();
        else controller.signal.addEventListener('abort', onAbort, { once: true });
      });
      return await Promise.race([aborted, Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        activeHandlers++;
        return Promise.resolve().then(() => run(controller.signal)).finally(() => { activeHandlers--; });
      })]);
    } finally {
      clearTimeout(timer);
      if (onAbort) controller.signal.removeEventListener('abort', onAbort);
      options.signal?.removeEventListener('abort', cancel);
    }
  };

  for (let level = 0; level < levels.length; level += 1) {
    const runNode = async (nodeId: string) => {
      const node = byId.get(nodeId)!;
      const failedDeps = node.dependsOn.filter((d) => receipts.get(d)?.status !== 'OK');
      const okDeps = node.dependsOn.filter((d) => receipts.get(d)?.status === 'OK');
      // Join nodes degrade: EXACT_PROMOTION proceeds on the lookups that succeeded (a lexical-only or AST-less
      // result is still useful evidence) and records what failed; it is blocked only when NO dependency succeeded.
      // Everything else (e.g. AST, which parses the lexical hit list) is blocked by any failed dependency.
      // A SOFT dependency (the best-effort cache probe) only orders execution: its failure never blocks a dependent,
      // it is just recorded in `degradedDependencies` (review finding: a failed cache read must not become a total outage).
      const softFailed = failedDeps.filter((d) => SOFT_DEPENDENCY_IDS.has(d));
      const hardFailed = failedDeps.filter((d) => !SOFT_DEPENDENCY_IDS.has(d));
      const tolerant = node.kind === 'EXACT_PROMOTION' && okDeps.length > 0;
      const base = { nodeId, kind: node.kind, level, degradedDependencies: tolerant ? failedDeps : softFailed };
      if (hardFailed.length > 0 && !tolerant) {
        receipts.set(nodeId, { ...base, status: 'BLOCKED', durationMs: 0, error: `dependency ${hardFailed[0]} ${receipts.get(hardFailed[0])?.status ?? 'NOT_RUN'}` });
        return;
      }
      const handler = handlers[nodeId];
      if (!handler) {
        receipts.set(nodeId, { ...base, status: 'NO_HANDLER', durationMs: 0, error: null });
        return;
      }
      const started = Date.now();
      try {
        const inputs: Record<string, unknown> = {};
        for (const d of okDeps) inputs[d] = outputs[d];
        // Promise.resolve: a handler that returns a plain value (not a Promise) is still a success.
        const context = {
            workflowId: dag.workflowId,
            workflowRevision: dag.workflowRevision,
            requestId: dag.requestId,
            workspaceRevision: dag.workspaceRevision,
            graphRevision: dag.graphRevision,
            producerRevision: dag.producerRevision,
        };
        const idempotencyKey = createHash('sha256').update(JSON.stringify([
          dag.workflowId, dag.workflowRevision, dag.requestId, dag.workspaceRevision, dag.graphRevision,
          dag.producerRevision, node.nodeId, node.kind, node.toolName, node.canonicalIds, node.dependsOn,
        ])).digest('hex');
        let attempt = 0;
        for (;;) {
          try {
            attempt++;
            outputs[nodeId] = await runBounded((signal) => handler({ nodeId, inputs, signal, context, idempotencyKey, attempt }));
            break;
          } catch (error) {
            // Only explicitly transient failures may retry. Timed-out or cancelled work may still be running.
            if (options.signal?.aborted || attempt >= node.maxAttempts || retriesRemaining === 0 ||
                !(error instanceof Error && 'retryable' in error && error.retryable === true)) throw error;
            retriesRemaining--;
          }
        }
        receipts.set(nodeId, { ...base, status: 'OK', durationMs: Date.now() - started, error: null });
      } catch (err) {
        receipts.set(nodeId, { ...base, status: 'FAILED', durationMs: Date.now() - started, error: err instanceof Error ? err.message : String(err) });
      }
    };
    for (let offset = 0; offset < levels[level].length;) {
      const available = concurrency - activeHandlers;
      if (available < 1) {
        for (const nodeId of levels[level].slice(offset)) {
          const node = byId.get(nodeId)!;
          receipts.set(nodeId, { nodeId, kind: node.kind, level, status: 'BLOCKED', durationMs: 0,
            error: 'CONTEXT_DAG_WORK_STILL_RUNNING', degradedDependencies: [] });
        }
        break;
      }
      const batch = levels[level].slice(offset, offset + available);
      await Promise.all(batch.map(runNode));
      offset += batch.length;
    }
  }
  const nodes = dag.nodes.map((n) => receipts.get(n.nodeId)!);
  return {
    schema: 'atlas.context-dag-execution-receipt.v1',
    workflowId: dag.workflowId,
    requestId: dag.requestId,
    levels,
    nodes,
    outputs,
    ok: nodes.every((n) => n.status === 'OK'),
    degraded: !nodes.every((n) => n.status === 'OK') && nodes.some((n) => n.kind === 'MATERIALIZE' && n.status === 'OK'),
    writesPerformed: false,
    canonicalAuthority: false,
  };
}

export function workflowActionFromDagNode(input: {
  dag: ContextToolDagV1;
  nodeId: string;
  sequence: number;
  actionId: string;
  runId?: string;
  parentActionId?: string | null;
  attempt?: number;
  kind: WorkflowActionEventV1['kind'];
  lane: WorkflowActionEventV1['lane'];
  transport?: WorkflowActionEventV1['transport'];
  evidenceRefs?: readonly string[];
  producerRevision: string;
}): WorkflowActionEventV1 {
  const dag = validateContextToolDag(input.dag);
  const node = dag.nodes.find((candidate) => candidate.nodeId === input.nodeId);
  if (!node) throw new Error(`unknown ContextToolDag node ${input.nodeId}`);
  // Construct via the canonical schema first (single source of truth for the
  // 'atlas.workflow-action.v1' identity), then project down to this file's DAG-execution-facing
  // local shape. This function never calls WorkflowActionEventV1Schema.parse() directly.
  const localTransport = input.transport ?? (node.kind === 'MCP_TOOL_CALL' ? 'mcp' : 'local');
  const canonical = workflowActionEventSchema.parse({
    schema: 'atlas.workflow-action.v1',
    workflowId: dag.workflowId,
    workflowRevision: dag.workflowRevision,
    runId: input.runId ?? `${dag.workflowId}:${dag.requestId}`,
    sequence: input.sequence,
    actionId: input.actionId,
    parentActionId: input.parentActionId ?? undefined,
    dagNodeId: node.nodeId,
    attempt: input.attempt ?? 1,
    lane: input.lane,
    // The canonical contract intentionally has no `mcp` transport. Preserve
    // that local compatibility label only in the adapter projection below.
    transport: localTransport === 'mcp' ? undefined : localTransport,
    kind: input.kind,
    evidenceRefs: [...new Set(input.evidenceRefs ?? [])].sort(),
    producerRevision: input.producerRevision,
  });
  return fromCanonicalWorkflowActionEvent({
    ...canonical,
    transport: localTransport,
    canonicalIds: node.canonicalIds,
    toolName: node.toolName ?? null,
    mutationRequested: node.kind === 'MCP_TOOL_CALL' && !node.readOnly,
    validationRequired: node.requiresValidation,
  });
}

// ── WORKFLOW-ACTION-SCHEMA-OWNER-01: canonical adapter ─────────────────────────
//
// This local WorkflowActionEventV1 stays the DAG-execution-facing type (canonicalIds,
// toolName, mutationRequested, validationRequired). It no longer independently claims the
// 'atlas.workflow-action.v1' schema identity as its own contract -- that identity is owned
// by `workflowActionEventSchema` in `@deeds/parent-atlas/core/workflow-action-event`. These
// two functions are the explicit adapter boundary, per design.md Decision 2. Note:
// `route-head-dag-builder-v1.ts` and `atlas-kernel-session.ts` (this file's real production
// consumers) use only `ContextToolDagV1Schema`/`ContextToolDagNodeV1Schema`, not
// `WorkflowActionEventV1Schema` -- these adapters exist for whenever a real caller of
// `workflowActionFromDagNode()`'s output needs to cross into the canonical identity.
import type { WorkflowActionEventV1 as CanonicalWorkflowActionEventV1 } from '@deeds/parent-atlas/core/workflow-action-event';

type DagBridgeFields = {
  canonicalIds?: string[];
  toolName?: string | null;
  mutationRequested?: boolean;
  validationRequired?: boolean;
};

type CanonicalDagBridgeEvent = Omit<CanonicalWorkflowActionEventV1, 'kind' | 'transport'> &
  DagBridgeFields & {
    // The inbound adapter accepts the complete canonical kind set so it can
    // reject canonical-only kinds explicitly instead of widening them away.
    kind: CanonicalWorkflowActionEventV1['kind'];
    transport?: CanonicalWorkflowActionEventV1['transport'] | 'mcp';
  };

export function toCanonicalWorkflowActionEvent(local: WorkflowActionEventV1): CanonicalDagBridgeEvent {
  const canonical = workflowActionEventSchema.parse({
    schema: 'atlas.workflow-action.v1',
    workflowId: local.workflowId,
    workflowRevision: local.workflowRevision,
    runId: local.workflowId,
    sequence: local.sequence,
    actionId: local.actionId,
    parentActionId: local.parentActionId ?? undefined,
    dagNodeId: local.dagNodeId,
    attempt: local.attempt,
    lane: local.lane,
    transport: local.transport === 'mcp' ? undefined : local.transport ?? undefined,
    kind: local.kind,
    resourceRefs: [],
    evidenceRefs: local.evidenceRefs,
    artifactRefs: [],
    metadata: {},
    producerRevision: local.producerRevision,
  });
  return {
    ...canonical,
    transport: local.transport ?? undefined,
    canonicalIds: local.canonicalIds,
    toolName: local.toolName ?? undefined,
    mutationRequested: local.mutationRequested,
    validationRequired: local.validationRequired,
  };
}

export function fromCanonicalWorkflowActionEvent(canonical: CanonicalDagBridgeEvent): WorkflowActionEventV1 {
  if (!WorkflowActionEventV1Schema.shape.kind.options.includes(canonical.kind as never)) {
    throw new Error(
      `WORKFLOW_ACTION_EVENT_KIND_NOT_REPRESENTABLE_IN_DAG_SHAPE: '${canonical.kind}' has no equivalent in this local WorkflowActionEventV1Schema's kind enum`,
    );
  }
  if (canonical.transport && !WorkflowActionEventV1Schema.shape.transport.unwrap().options.includes(canonical.transport as never)) {
    throw new Error(
      `WORKFLOW_ACTION_EVENT_TRANSPORT_NOT_REPRESENTABLE_IN_DAG_SHAPE: '${canonical.transport}' has no equivalent in this local WorkflowActionEventV1Schema's transport enum`,
    );
  }
  // Validate the canonical projection without adapter-only fields. `mcp` is
  // retained solely for the local DAG view and is not sent to the canonical
  // package schema.
  workflowActionEventSchema.parse({
    schema: 'atlas.workflow-action.v1',
    workflowId: canonical.workflowId,
    workflowRevision: canonical.workflowRevision,
    runId: canonical.runId,
    sequence: canonical.sequence,
    actionId: canonical.actionId,
    parentActionId: canonical.parentActionId,
    dagNodeId: canonical.dagNodeId,
    attempt: canonical.attempt,
    lane: canonical.lane,
    transport: canonical.transport === 'mcp' ? undefined : canonical.transport,
    kind: canonical.kind,
    resourceRefs: canonical.resourceRefs,
    evidenceRefs: canonical.evidenceRefs,
    artifactRefs: canonical.artifactRefs,
    revisions: canonical.revisions,
    startedAt: canonical.startedAt,
    completedAt: canonical.completedAt,
    errorCode: canonical.errorCode,
    metadata: canonical.metadata,
    producerRevision: canonical.producerRevision,
  });
  return WorkflowActionEventV1Schema.parse({
    schema: 'atlas.workflow-action.v1',
    workflowId: canonical.workflowId,
    workflowRevision: canonical.workflowRevision,
    sequence: canonical.sequence,
    actionId: canonical.actionId,
    parentActionId: canonical.parentActionId ?? null,
    dagNodeId: canonical.dagNodeId,
    attempt: canonical.attempt,
    lane: canonical.lane,
    transport: canonical.transport ?? null,
    kind: canonical.kind,
    canonicalIds: canonical.canonicalIds ?? [],
    evidenceRefs: canonical.evidenceRefs,
    toolName: canonical.toolName ?? null,
    mutationRequested: canonical.mutationRequested ?? false,
    validationRequired: canonical.validationRequired ?? false,
    producerRevision: canonical.producerRevision,
  });
}
