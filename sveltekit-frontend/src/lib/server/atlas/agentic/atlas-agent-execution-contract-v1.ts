import { z } from 'zod';
import {
  buildMastraSnapshotRef,
  type MastraSnapshotRefV1,
} from '../agentic-file-compiler/mastra-snapshot-bridge.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import type { MCPToolRefV1 } from '../../retrieval/mcp-tool-registry-types-v1.js';
import { buildAdmittedMcpToolViterbiFramesV1 } from '../../retrieval/mcp-tool-viterbi-frame-compiler-v1.js';
import { proposeMcpToolWithViterbiV2 } from '../../retrieval/mcp-tool-viterbi-bridge-v1.js';
import { MCPToolSurfaceRevisionV1Schema, MCPRegistryAdmissionV1Schema, mcpToolRefKey } from '../../retrieval/mcp-tool-registry-types-v1.js';
import { classifyMcpToolPolicyV1 } from '../../retrieval/mcp-tool-policy-classifier-v1.js';
import type { PermissionGrant } from '$lib/server/ace/atlas-tool-registry.js';
import { hasPermission } from '$lib/server/auth/tool-authorization.js';
import { verifyActorWorkspaceAccessV1, type ActorWorkspaceGrantProvider } from '../authorization/actor-workspace-grant-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../retrieval/trusted-workspace-authority-v1.js';
import type { RequestEvent } from '@sveltejs/kit';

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

/** Filter an independently permissioned set of MCP refs through the existing
 * SOURCE_READ policy. This does not issue actor grants or authorize execution. */
export function filterMcpSourceReadRefsV1(input: {
  refs: readonly MCPToolRefV1[];
  permissionedRefs: readonly MCPToolRefV1[];
  request: Omit<AtlasAgentExecutionV1, 'capability' | 'toolId'>;
}): MCPToolRefV1[] {
  const key = (ref: MCPToolRefV1) => JSON.stringify([ref.serverAuthorityId, ref.toolName]);
  const permissioned = new Set(input.permissionedRefs.map(key));
  return input.refs.filter(ref => {
    if (!permissioned.has(key(ref))) return false;
    const prefix = ref.serverAuthorityId === 'parent-atlas:mcp:atlas-tools' ? 'atlas_tools:' :
      ref.serverAuthorityId === 'parent-atlas:mcp:trace' ? 'trace:' : null;
    if (!prefix) return false;
    const decision = evaluateAgentExecutionPolicyV1({ ...input.request, capability: 'SOURCE_READ', toolId: prefix + ref.toolName });
    return decision.decision === 'ALLOW_READ_ONLY';
  });
}

/** Compile proposals only after both the permission owner and SOURCE_READ policy
 * agree. The permissioned refs must come from the authenticated scope owner. */
export function buildPolicyFilteredMcpRoutingFramesV1(input: Omit<
  Parameters<typeof buildAdmittedMcpToolViterbiFramesV1>[0], 'authorizedRefs'
> & {
  permissionedRefs: readonly MCPToolRefV1[];
  actorGrant: PermissionGrant;
  request: Omit<AtlasAgentExecutionV1, 'capability' | 'toolId'>;
}) {
  if (!input.actorGrant?.userId || !hasPermission(input.actorGrant, 'search:read')) {
    throw new Error('MCP_ROUTING_ACTOR_READ_PERMISSION_REQUIRED');
  }
  if (input.observations.some(observation => observation.workspaceRevision !== input.request.workspaceRevision)) {
    throw new Error('MCP_ROUTING_WORKSPACE_REVISION_MISMATCH');
  }
  const authorizedRefs = filterMcpSourceReadRefsV1({ refs: input.profiles.map(p => p.ref),
    permissionedRefs: input.permissionedRefs, request: input.request });
  return buildAdmittedMcpToolViterbiFramesV1({ ...input, authorizedRefs });
}

/** Produce a proposal through the existing Viterbi bridge. Execution still
 * requires the execution owner's current authorization and evidence checks. */
export function proposePolicyFilteredMcpToolV1(input: Parameters<typeof buildPolicyFilteredMcpRoutingFramesV1>[0]) {
  const frames = buildPolicyFilteredMcpRoutingFramesV1(input);
  const surface = MCPToolSurfaceRevisionV1Schema.parse(input.surface);
  const admission = MCPRegistryAdmissionV1Schema.parse(input.admission);
  const policy = classifyMcpToolPolicyV1(surface);
  return proposeMcpToolWithViterbiV2({ frames, expectedRegistryRevision: admission.registryRevision,
    servers: [{ admission, policyEntries: policy.entries,
      toolSchemaDigests: new Map(surface.tools.map(tool => [mcpToolRefKey(tool.ref), tool.inputSchemaDigest])) }] });
}

/** Resolve current source access through the existing workspace grant owner
 * before proposing a tool. Tool permission and source access are independent. */
export async function proposeWorkspaceVerifiedMcpToolV1(input: {
  routing: Parameters<typeof buildPolicyFilteredMcpRoutingFramesV1>[0];
  scope: { tenantId: string; workspaceId: string; repositoryId: string; sourceRef: string; requiredGrantRevision?: string };
  grantProvider: ActorWorkspaceGrantProvider | null;
  resolveAuthority?: typeof resolveTrustedWorkspaceAuthorityV1;
}) {
  const { routing, scope } = input;
  if (!routing.actorGrant?.userId) throw new Error('MCP_ROUTING_ACTOR_READ_PERMISSION_REQUIRED');
  const authority = await (input.resolveAuthority ?? resolveTrustedWorkspaceAuthorityV1)();
  if (authority.status !== 'TRUSTED' || authority.workspaceRevision !== routing.request.workspaceRevision) {
    throw new Error('MCP_ROUTING_TRUSTED_WORKSPACE_REQUIRED');
  }
  const provider = input.grantProvider;
  const scopedProvider: ActorWorkspaceGrantProvider | null = provider && scope.tenantId.trim() ? {
    name: provider.name,
    async getGrant(actorId, workspaceId, repositoryId) {
      const grant = await provider.getGrant(actorId, workspaceId, repositoryId);
      return grant?.actorType === 'USER' && grant.tenantId === scope.tenantId ? grant : null;
    },
    ...(provider.isRevoked ? { isRevoked: (revision: string, actorId: string) => provider.isRevoked!(revision, actorId) } : {}),
  } : null;
  const access = await verifyActorWorkspaceAccessV1({ actorId: routing.actorGrant.userId,
    workspaceId: scope.workspaceId, repositoryId: scope.repositoryId, sourceRef: scope.sourceRef,
    requiredWorkspaceRevision: routing.request.workspaceRevision,
    ...(scope.requiredGrantRevision ? { requiredGrantRevision: scope.requiredGrantRevision } : {}) }, scopedProvider);
  if (!access.authorized) throw new Error('MCP_ROUTING_WORKSPACE_ACCESS_DENIED:' + access.denialReason);
  return { proposal: proposePolicyFilteredMcpToolV1(routing), access };
}

/** Server composition for authenticated callers. Derives identity from the
 * session and reads workspace grants from the existing PostgreSQL owner. */
export async function proposeAuthenticatedMcpToolV1(event: RequestEvent, input: {
  routing: Omit<Parameters<typeof buildPolicyFilteredMcpRoutingFramesV1>[0], 'actorGrant' | 'permissionedRefs'>;
  scope: Parameters<typeof proposeWorkspaceVerifiedMcpToolV1>[0]['scope'];
}) {
  if (!event.locals.user) throw new Error('MCP_ROUTING_AUTHENTICATION_REQUIRED');
  const [{ derivePermissionGrant }, { pool }, { PostgresActorWorkspaceGrantProviderV1 }] = await Promise.all([
    import('$lib/server/auth/tool-authorization.js'), import('$lib/server/db/client.js'),
    import('../authorization/postgres-actor-workspace-grant-provider-v1.js'),
  ]);
  const actorGrant = derivePermissionGrant(event);
  return proposeWorkspaceVerifiedMcpToolV1({ routing: { ...input.routing, actorGrant,
    permissionedRefs: input.routing.profiles.map(profile => profile.ref) }, scope: input.scope,
    grantProvider: new PostgresActorWorkspaceGrantProviderV1(pool) });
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
