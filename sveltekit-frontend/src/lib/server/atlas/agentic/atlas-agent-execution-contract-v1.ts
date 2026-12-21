import { z } from 'zod';
import {
  buildMastraSnapshotRef,
  type MastraSnapshotRefV1,
} from '../agentic-file-compiler/mastra-snapshot-bridge.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';

export const ATLAS_AGENT_EXECUTION_SCHEMA_V1 = 'atlas.agent-execution.v1' as const;
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

export const AtlasAgentCapabilitySchema = z.enum([
  'SOURCE_READ',
  'TEST_EXECUTION',
  'SOURCE_PATCH',
  'DATABASE_WRITE',
  'SERVICE_LIFECYCLE',
  'GPU_EXECUTION',
]);
export type AtlasAgentCapability = z.infer<typeof AtlasAgentCapabilitySchema>;

/** Server-owned allowlist for typed MCP / tool IDs (no arbitrary shell execution). */
export const DEFAULT_ALLOWED_TOOL_IDS_BY_CAPABILITY_V1: Readonly<Record<AtlasAgentCapability, readonly string[]>> = {
  SOURCE_READ: [
    'trace:rg_search',
    'trace:git_status',
    'trace:read_source',
    'atlas_tools:classify_intent',
    'atlas_tools:build_agentic_rag_context',
    'atlas_tools:find_dependencies',
    'atlas_tools:find_feature',
    'atlas_tools:find_route',
    'atlas_tools:find_source_refs',
    'atlas_tools:trace_database',
    'atlas_tools:trace_tool_chain',
  ],
  TEST_EXECUTION: [
    'verify:vitest',
    'verify:pytest',
    'verify:svelte_check',
    'verify:node_test',
  ],
  SOURCE_PATCH: [
    'patch:edit_file',
    'patch:write_file',
  ],
  DATABASE_WRITE: [
    'db:postgres_apply',
    'db:qdrant_project',
    'db:neo4j_write',
  ],
  SERVICE_LIFECYCLE: [
    'service:restart_dspy_8122',
    'service:restart_trace_8788',
    'service:restart_llama_8090',
  ],
  GPU_EXECUTION: [
    'gpu:acquire_lease',
    'gpu:run_sm86_parity',
    'gpu:renew_eg2_18094',
  ],
};

export const AtlasAgentExecutionV1Schema = z.object({
  runId: z.string().trim().min(1).max(128),
  taskId: z.string().trim().min(1).max(256),
  featureId: z.string().trim().min(1).max(256),
  workspaceRevision: z.string().regex(SHA256_RE),
  capability: AtlasAgentCapabilitySchema,
  toolId: z.string().trim().min(1).max(128),
  arguments: z.record(z.string(), z.unknown()),
  grantId: z.string().trim().min(1).max(128).optional(),
  timeoutMs: z.number().int().min(1).max(180_000),
  expectedSourceRevision: z.string().regex(SHA256_RE).optional(),
  contextManifestChecksum: z.string().regex(SHA256_RE),
}).strict();

export type AtlasAgentExecutionV1 = z.infer<typeof AtlasAgentExecutionV1Schema>;

export type AtlasAgentPolicyDecisionV1 =
  | {
      decision: 'ALLOW_READ_ONLY' | 'ALLOW_BOUNDED' | 'ALLOW_WITH_GRANT';
      requestChecksum: string;
      canonicalAuthority: false;
    }
  | {
      decision: 'SUSPEND_FOR_APPROVAL' | 'DENY';
      reason:
        | 'TOOL_NOT_ALLOWLISTED'
        | 'TEST_TIMEOUT_EXCEEDED'
        | 'GRANT_REQUIRED'
        | 'EXPECTED_SOURCE_REVISION_REQUIRED'
        | 'ARBITRARY_SHELL_FORBIDDEN';
      requestChecksum: string;
      canonicalAuthority: false;
    };

const SHELL_TOOL_PATTERNS = /(?:^|[:/])(?:bash|sh|pwsh|powershell|cmd|exec|shell|eval)$/i;

/**
 * Fail-closed policy evaluator for multi-turn Mastra/agent tool calls.
 * Never grants unrestricted shell access and suspends privileged mutations
 * until an explicit grant + (for source patches) expectedSourceRevision exist.
 */
export function evaluateAgentExecutionPolicyV1(
  rawRequest: unknown,
  allowedTools: Readonly<Record<AtlasAgentCapability, readonly string[]>> = DEFAULT_ALLOWED_TOOL_IDS_BY_CAPABILITY_V1,
): AtlasAgentPolicyDecisionV1 {
  const req = AtlasAgentExecutionV1Schema.parse(rawRequest);
  const requestChecksum = `sha256:${canonicalSha256V1({ schema: ATLAS_AGENT_EXECUTION_SCHEMA_V1, ...req })}`;

  if (SHELL_TOOL_PATTERNS.test(req.toolId)) {
    return { decision: 'DENY', reason: 'ARBITRARY_SHELL_FORBIDDEN', requestChecksum, canonicalAuthority: false };
  }
  const allowlist = allowedTools[req.capability] ?? [];
  if (!allowlist.includes(req.toolId)) {
    return { decision: 'DENY', reason: 'TOOL_NOT_ALLOWLISTED', requestChecksum, canonicalAuthority: false };
  }
  if (req.capability === 'SOURCE_READ') {
    return { decision: 'ALLOW_READ_ONLY', requestChecksum, canonicalAuthority: false };
  }
  if (req.capability === 'TEST_EXECUTION') {
    if (req.timeoutMs > 120_000) {
      return { decision: 'DENY', reason: 'TEST_TIMEOUT_EXCEEDED', requestChecksum, canonicalAuthority: false };
    }
    return { decision: 'ALLOW_BOUNDED', requestChecksum, canonicalAuthority: false };
  }
  if (req.capability === 'SOURCE_PATCH') {
    if (!req.expectedSourceRevision) {
      return { decision: 'SUSPEND_FOR_APPROVAL', reason: 'EXPECTED_SOURCE_REVISION_REQUIRED', requestChecksum, canonicalAuthority: false };
    }
    if (!req.grantId) {
      return { decision: 'SUSPEND_FOR_APPROVAL', reason: 'GRANT_REQUIRED', requestChecksum, canonicalAuthority: false };
    }
    return { decision: 'ALLOW_WITH_GRANT', requestChecksum, canonicalAuthority: false };
  }
  // DATABASE_WRITE, SERVICE_LIFECYCLE, GPU_EXECUTION always require explicit operator grant
  if (!req.grantId) {
    return { decision: 'SUSPEND_FOR_APPROVAL', reason: 'GRANT_REQUIRED', requestChecksum, canonicalAuthority: false };
  }
  return { decision: 'ALLOW_WITH_GRANT', requestChecksum, canonicalAuthority: false };
}

/** Reuse existing MastraSnapshotRefV1 owner for suspend/resume approval gates. */
export function buildSuspendedApprovalSnapshotV1(input: {
  workflowId: string;
  workflowRevision: number;
  atlasWorkflowChecksum: string;
  execution: AtlasAgentExecutionV1;
  suspendedStepId: string;
  storageRef: string;
  capturedAt: string;
  reason: string;
}): MastraSnapshotRefV1 {
  return buildMastraSnapshotRef({
    workflowId: input.workflowId,
    workflowRevision: input.workflowRevision,
    runId: input.execution.runId,
    atlasWorkflowChecksum: input.atlasWorkflowChecksum,
    suspendedStepIds: [input.suspendedStepId],
    storageRef: input.storageRef,
    capturedAt: input.capturedAt,
    snapshot: {
      schema: 'atlas.agent-approval-suspension.v1',
      reason: input.reason,
      taskId: input.execution.taskId,
      featureId: input.execution.featureId,
      capability: input.execution.capability,
      toolId: input.execution.toolId,
      workspaceRevision: input.execution.workspaceRevision,
      contextManifestChecksum: input.execution.contextManifestChecksum,
    },
  });
}
