import { describe, expect, it } from 'vitest';
import { buildAdmittedMcpToolViterbiFramesV1, buildAuthorizedMcpToolViterbiFramesV1, buildMcpToolViterbiFramesV1, scoreMcpToolForRoutingV1 } from './mcp-tool-viterbi-frame-compiler-v1.js';
import { sha256Hex, sha256OfValue } from './mcp-registry-checksum-v1.js';
import { classifyMcpToolPolicyV1 } from './mcp-tool-policy-classifier-v1.js';
import { buildPolicyFilteredMcpRoutingFramesV1, proposePolicyFilteredMcpToolV1, proposeWorkspaceVerifiedMcpToolV1 } from '../atlas/agentic/atlas-agent-execution-contract-v1.js';
import { TRUSTED_WORKSPACE_RESOLVER_REVISION } from './trusted-workspace-authority-v1.js';

const readTool = {
  ref: { serverAuthorityId: 'trace', toolName: 'ops.search_tools' },
  toolSchemaDigest: 'sha256:search-tools',
  domains: ['retrieval', 'code'],
  intents: ['symbol_lookup', 'tool_discovery'],
  capabilities: ['lexical', 'registry_search', 'read'],
  phases: ['DISCOVER', 'INSPECT'] as const,
  readOnly: true,
  successRate: 0.9,
  latencyScore: 0.9,
  costScore: 0.9,
};

const graphTool = {
  ref: { serverAuthorityId: 'trace', toolName: 'graph_expand_neighborhood' },
  toolSchemaDigest: 'sha256:graph-expand',
  domains: ['graph', 'code'],
  intents: ['dependency_trace'],
  capabilities: ['graph', 'expand'],
  phases: ['EXPAND'] as const,
  readOnly: true,
  successRate: 0.8,
  latencyScore: 0.5,
  costScore: 0.6,
};

describe('mcp-tool-viterbi-frame-compiler-v1', () => {
  it('binds routing to the discovered schema, registry and current permission', async () => {
    const ref = { serverAuthorityId: 'parent-atlas:mcp:atlas-tools', toolName: 'classify_intent' };
    const digest = 'a'.repeat(64);
    const body = {
      schemaVersion: 'mcp-tool-surface-revision.v1', serverAuthorityId: ref.serverAuthorityId,
      serverAuthorityFingerprint: digest, transportType: 'stdio',
      tools: [{ ref, title: null, description: null, inputSchemaDigest: digest, outputSchemaDigest: null, executionMetadataDigest: null }],
      toolCount: 1, listChangedSupported: false, discoveredAtRevision: digest,
      canonicalAuthority: false, authorityScope: 'MCP_TOOL_SURFACE_DISCOVERY',
    };
    const surface = { ...body, discoveredAt: '2026-12-21T00:00:00Z', toolSurfaceRevision: sha256OfValue(body) };
    const policy = classifyMcpToolPolicyV1(surface as Parameters<typeof classifyMcpToolPolicyV1>[0]);
    const admission = { schemaVersion: 'mcp-registry-admission.v1', serverAuthorityId: ref.serverAuthorityId,
      toolSurfaceRevision: surface.toolSurfaceRevision, toolPolicyRevision: policy.toolPolicyRevision,
      registryRevision: sha256Hex(surface.toolSurfaceRevision + policy.toolPolicyRevision),
      admittedAt: '2026-12-21T00:00:00Z', canonicalAuthority: false };
    const observation = { revision: 'r1', workspaceRevision: 'w1', producerRevision: 'p1', policyRevision: policy.toolPolicyRevision,
      taxonomyRevision: 't1', evidenceChecksum: 'sha256:' + digest, phase: 'DISCOVER' as const,
      intent: 'symbol_lookup', domain: 'retrieval', evidenceState: 'MISSING' as const, preferredCapabilities: [] };
    const input = { surface, admission, observations: [observation], profiles: [{ ...readTool, ref, toolSchemaDigest: digest }],
      authorizedRefs: [ref], tenantId: 'tenant-a', operation: 'classify_intent' };
    expect(buildAdmittedMcpToolViterbiFramesV1(input)[0].candidates).toHaveLength(1);
    expect(() => buildAdmittedMcpToolViterbiFramesV1({ ...input, surface: { ...surface, listChangedSupported: true } })).toThrow('MCP_SURFACE_CHECKSUM_MISMATCH');
    expect(() => buildAdmittedMcpToolViterbiFramesV1({ ...input, admission: { ...admission, registryRevision: digest } })).toThrow('MCP_REGISTRY_ADMISSION_MISMATCH');
    expect(() => buildAdmittedMcpToolViterbiFramesV1({ ...input, profiles: [{ ...input.profiles[0], toolSchemaDigest: 'b'.repeat(64) }] })).toThrow('MCP_TOOL_INPUT_SCHEMA_BINDING_MISMATCH');
    expect(() => buildAdmittedMcpToolViterbiFramesV1({ ...input, authorizedRefs: [] })).toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    const request = { runId: 'r1', taskId: 't1', featureId: 'f1', workspaceRevision: observation.workspaceRevision,
      contextManifestChecksum: 'sha256:' + digest, arguments: {}, timeoutMs: 1000 };
    const boundRouting = { ...input, observations: [{ ...observation, workspaceRevision: 'sha256:' + digest }] };
    request.workspaceRevision = 'sha256:' + digest;
    const actorGrant = { userId: 'fixture-user', permissions: new Set<'search:read'>(['search:read']) };
    const { authorizedRefs: _fixtureGrant, ...routing } = boundRouting;
    expect(() => buildPolicyFilteredMcpRoutingFramesV1({ ...routing, request: { ...request, workspaceRevision: 'sha256:' + 'b'.repeat(64) }, actorGrant, permissionedRefs: [ref] })).toThrow('MCP_ROUTING_WORKSPACE_REVISION_MISMATCH');
    expect(buildPolicyFilteredMcpRoutingFramesV1({ ...routing, request, actorGrant, permissionedRefs: [ref] })[0].candidates).toHaveLength(1);
    expect(() => buildPolicyFilteredMcpRoutingFramesV1({ ...routing, request, actorGrant, permissionedRefs: [] })).toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    expect(() => buildPolicyFilteredMcpRoutingFramesV1({ ...routing, request, actorGrant: { ...actorGrant, permissions: new Set() }, permissionedRefs: [ref] })).toThrow('MCP_ROUTING_ACTOR_READ_PERMISSION_REQUIRED');
    expect(proposePolicyFilteredMcpToolV1({ ...routing, request, actorGrant, permissionedRefs: [ref] }))
      .toMatchObject({ status: 'PROPOSED', ref, executionAuthorized: false, executionPerformed: false });
    expect(() => proposePolicyFilteredMcpToolV1({ ...routing, request, actorGrant, permissionedRefs: [] })).toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    const scope = { tenantId: 'tenant-a', workspaceId: 'ws', repositoryId: 'repo', sourceRef: 'src/file.ts' };
    const grantProvider = { name: 'fixture', getGrant: async () => ({ schema: 'atlas.actor-workspace-grant.v1' as const,
      actorId: actorGrant.userId, actorType: 'USER' as const, tenantId: scope.tenantId, workspaceId: scope.workspaceId,
      workspaceRevision: request.workspaceRevision, repositoryId: scope.repositoryId, permittedSourceRefs: [scope.sourceRef],
      grantRevision: 'g1', status: 'GRANTED' as const, authoritativeOwner: 'fixture', issuedAt: '2026-01-01T00:00:00Z',
      canonicalAuthority: false as const, writesPerformed: false as const }) };
    const resolveAuthority = async () => ({ status: 'TRUSTED' as const, workspaceRevision: request.workspaceRevision,
      source: 'OPERATOR_PIN' as const, receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT' as const,
      resolverRevision: TRUSTED_WORKSPACE_RESOLVER_REVISION });
    const args = { routing: { ...routing, request, actorGrant, permissionedRefs: [ref] }, scope, grantProvider, resolveAuthority };
    await expect(proposeWorkspaceVerifiedMcpToolV1(args)).resolves.toMatchObject({ proposal: { status: 'PROPOSED', executionAuthorized: false }, access: { authorized: true } });
    await expect(proposeWorkspaceVerifiedMcpToolV1({ ...args, scope: { ...scope, tenantId: 'other' } })).rejects.toThrow('WORKSPACE_ACCESS_DENIED');
    await expect(proposeWorkspaceVerifiedMcpToolV1({ ...args, grantProvider: null })).rejects.toThrow('WORKSPACE_ACCESS_DENIED');
    await expect(proposeWorkspaceVerifiedMcpToolV1({ ...args, scope: { ...scope, sourceRef: 'src/other.ts' } })).rejects.toThrow('SOURCE_REF_OUT_OF_SCOPE');
    await expect(proposeWorkspaceVerifiedMcpToolV1({ ...args, resolveAuthority: async () => ({ status: 'UNAVAILABLE' as const,
      workspaceRevision: null, reason: 'NO_OPERATOR_PIN' as const, resolverRevision: TRUSTED_WORKSPACE_RESOLVER_REVISION }) })).rejects.toThrow('TRUSTED_WORKSPACE_REQUIRED');
  });
  it('filters permission and tenant restrictions before ranking', () => {
    const revision = 'a'.repeat(64);
    const ref = { ...readTool.ref, serverAuthorityId: 'parent-atlas:mcp:trace' };
    const profile = { ...readTool, ref };
    const observation = {
      revision: 'routing:v1', workspaceRevision: 'workspace:v1', producerRevision: 'router:v1',
      policyRevision: revision, taxonomyRevision: 'taxonomy:v1', evidenceChecksum: 'sha256:' + revision,
      phase: 'DISCOVER' as const, intent: 'symbol_lookup', domain: 'retrieval',
      evidenceState: 'MISSING' as const, preferredCapabilities: ['lexical'],
    };
    const policy = {
      schemaVersion: 'mcp-tool-policy-revision.v1', serverAuthorityId: ref.serverAuthorityId,
      entries: [{ ref, permissionClass: 'READ', approvalRequired: false,
        allowedOperations: ['search'], tenantRestrictions: ['tenant-a'], policySource: 'trace_tool_contract' }],
      policySourceStatus: 'PROVEN', toolPolicyRevision: revision, canonicalAuthority: false,
      authorityScope: 'MCP_TOOL_POLICY_CLASSIFICATION',
    };
    const input = { observations: [observation], profiles: [profile], policy,
      authorizedRefs: [ref], tenantId: 'tenant-a', operation: 'search' };
    expect(buildAuthorizedMcpToolViterbiFramesV1(input)[0].candidates).toHaveLength(1);
    expect(() => buildAuthorizedMcpToolViterbiFramesV1({ ...input, tenantId: 'tenant-b' }))
      .toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    expect(() => buildAuthorizedMcpToolViterbiFramesV1({ ...input, authorizedRefs: [] }))
      .toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    expect(() => buildAuthorizedMcpToolViterbiFramesV1({ ...input, operation: 'write' }))
      .toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
    expect(() => buildAuthorizedMcpToolViterbiFramesV1({ ...input,
      observations: [{ ...observation, policyRevision: 'stale' }] })).toThrow('TOOL_ROUTING_POLICY_REVISION_MISMATCH');
  });
  it('prefers the domain/intent/capability matching tool deterministically', () => {
    const observation = {
      revision: 'routing:v1',
      workspaceRevision: 'workspace:v1',
      producerRevision: 'router:v1',
      policyRevision: 'policy:v1',
      taxonomyRevision: 'taxonomy:v1',
      evidenceChecksum: `sha256:${'a'.repeat(64)}`,
      phase: 'DISCOVER' as const,
      intent: 'symbol_lookup',
      domain: 'retrieval',
      evidenceState: 'MISSING' as const,
      preferredCapabilities: ['registry_search', 'lexical'],
    };
    expect(scoreMcpToolForRoutingV1(observation, readTool)).toBeGreaterThan(0.8);
    const unknown = scoreMcpToolForRoutingV1(observation, { ...readTool, successRate: null });
    const failed = scoreMcpToolForRoutingV1(observation, { ...readTool, successRate: 0 });
    const succeeded = scoreMcpToolForRoutingV1(observation, { ...readTool, successRate: 1 });
    expect(unknown).toBeGreaterThan(failed);
    expect(unknown).toBeLessThan(succeeded);
    const frames = buildMcpToolViterbiFramesV1({ observations: [observation], profiles: [graphTool, readTool] });
    expect(frames[0]?.candidates[0]?.value.ref.toolName).toBe('ops.search_tools');
  });

  it('builds a bounded multi-phase path without DB/vector/graph lookups', () => {
    const frames = buildMcpToolViterbiFramesV1({
      observations: [
        {
          revision: 'routing:discover:v1',
          workspaceRevision: 'workspace:v1',
      producerRevision: 'router:v1',
      policyRevision: 'policy:v1',
      taxonomyRevision: 'taxonomy:v1',
      evidenceChecksum: `sha256:${'a'.repeat(64)}`,
          phase: 'DISCOVER',
          intent: 'symbol_lookup',
          domain: 'retrieval',
          evidenceState: 'MISSING',
          preferredCapabilities: ['registry_search'],
        },
        {
          revision: 'routing:expand:v1',
          workspaceRevision: 'workspace:v1',
      producerRevision: 'router:v1',
      policyRevision: 'policy:v1',
      taxonomyRevision: 'taxonomy:v1',
      evidenceChecksum: `sha256:${'a'.repeat(64)}`,
          phase: 'EXPAND',
          intent: 'dependency_trace',
          domain: 'graph',
          evidenceState: 'PARTIAL',
          preferredCapabilities: ['graph', 'expand'],
        },
      ],
      profiles: [readTool, graphTool],
      maxCandidatesPerFrame: 4,
    });
    expect(frames).toHaveLength(2);
    expect(frames[0]?.candidates[0]?.value.ref.toolName).toBe('ops.search_tools');
    expect(frames[1]?.candidates[0]?.value.ref.toolName).toBe('graph_expand_neighborhood');
  });

  it('rejects unqualified routing observations', () => {
    expect(() => buildMcpToolViterbiFramesV1({
      observations: [{
        revision: 'routing:v1',
        workspaceRevision: '',
        producerRevision: 'router:v1',
        policyRevision: 'policy:v1',
        taxonomyRevision: 'taxonomy:v1',
        evidenceChecksum: `sha256:${'a'.repeat(64)}`,
        phase: 'DISCOVER',
        intent: 'tool_discovery',
        domain: 'retrieval',
        evidenceState: 'MISSING',
        preferredCapabilities: ['registry_search'],
      }],
      profiles: [readTool],
    })).toThrow('TOOL_ROUTING_WORKSPACE_REVISION_REQUIRED');
  });

  it('excludes write-capable tools from proposal frames', () => {
    const writeTool = { ...readTool, ref: { serverAuthorityId: 'trace', toolName: 'record_outcome' }, readOnly: false };
    expect(() => buildMcpToolViterbiFramesV1({
      observations: [{
        revision: 'routing:v1',
      workspaceRevision: 'workspace:v1',
      producerRevision: 'router:v1',
      policyRevision: 'policy:v1',
      taxonomyRevision: 'taxonomy:v1',
      evidenceChecksum: `sha256:${'a'.repeat(64)}`,
        phase: 'DISCOVER',
        intent: 'tool_discovery',
        domain: 'retrieval',
        evidenceState: 'MISSING',
        preferredCapabilities: ['registry_search'],
      }],
      profiles: [writeTool],
    })).toThrow('NO_ELIGIBLE_TOOL_CANDIDATES');
  });
});
