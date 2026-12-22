import { describe, expect, it } from 'vitest';
import {
  buildSuspendedApprovalSnapshotV1,
  evaluateAgentExecutionPolicyV1,
  filterMcpSourceReadRefsV1,
  proposeAuthenticatedMcpToolV1,
} from './atlas-agent-execution-contract-v1.js';

const WS_REV = `sha256:${'a'.repeat(64)}`;
const SRC_REV = `sha256:${'b'.repeat(64)}`;
const MANIFEST_REV = `sha256:${'c'.repeat(64)}`;

const base = {
  runId: 'run-001',
  taskId: 'task-001',
  featureId: 'parent-atlas-retrieval',
  workspaceRevision: WS_REV,
  arguments: { query: 'retrieval' },
  timeoutMs: 15_000,
  contextManifestChecksum: MANIFEST_REV,
};

describe('AtlasAgentExecutionV1 capability policy', () => {
  it('rejects an unauthenticated gateway caller before resolving providers', async () => {
    await expect(proposeAuthenticatedMcpToolV1({ locals: {} } as never, {} as never))
      .rejects.toThrow('MCP_ROUTING_AUTHENTICATION_REQUIRED');
  });
  it('intersects permissioned MCP refs with server-qualified source-read policy', () => {
    const read = { serverAuthorityId: 'parent-atlas:mcp:atlas-tools', toolName: 'classify_intent' };
    const write = { ...read, toolName: 'record_outcome' };
    const collision = { ...read, serverAuthorityId: 'parent-atlas:mcp:other' };
    const input = { refs: [read, write, collision], permissionedRefs: [read, write, collision], request: base };
    expect(filterMcpSourceReadRefsV1(input)).toEqual([read]);
    expect(filterMcpSourceReadRefsV1({ ...input, permissionedRefs: [] })).toEqual([]);
    expect(filterMcpSourceReadRefsV1({ ...input, permissionedRefs: [collision] })).toEqual([]);
  });
  it('allows read-only MCP tools and bounded test execution', () => {
    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'SOURCE_READ',
      toolId: 'atlas_tools:classify_intent',
    }).decision).toBe('ALLOW_READ_ONLY');

    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'TEST_EXECUTION',
      toolId: 'verify:vitest',
      timeoutMs: 60_000,
    }).decision).toBe('ALLOW_BOUNDED');

    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'TEST_EXECUTION',
      toolId: 'verify:vitest',
      timeoutMs: 150_000,
    })).toMatchObject({ decision: 'DENY', reason: 'TEST_TIMEOUT_EXCEEDED' });
  });

  it('denies unrestricted shell tool IDs and unallowlisted tools', () => {
    for (const toolId of ['pwsh', 'shell:powershell', 'trace:bash', 'exec']) {
      expect(evaluateAgentExecutionPolicyV1({
        ...base,
        capability: 'SOURCE_READ',
        toolId,
      })).toMatchObject({ decision: 'DENY', reason: 'ARBITRARY_SHELL_FORBIDDEN' });
    }
    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'SOURCE_READ',
      toolId: 'atlas_tools:record_outcome',
    })).toMatchObject({ decision: 'DENY', reason: 'TOOL_NOT_ALLOWLISTED' });
  });

  it('suspends SOURCE_PATCH and privileged operations without explicit grant / revision', () => {
    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'SOURCE_PATCH',
      toolId: 'patch:edit_file',
    })).toMatchObject({ decision: 'SUSPEND_FOR_APPROVAL', reason: 'EXPECTED_SOURCE_REVISION_REQUIRED' });

    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'SOURCE_PATCH',
      toolId: 'patch:edit_file',
      expectedSourceRevision: SRC_REV,
    })).toMatchObject({ decision: 'SUSPEND_FOR_APPROVAL', reason: 'GRANT_REQUIRED' });

    expect(evaluateAgentExecutionPolicyV1({
      ...base,
      capability: 'SOURCE_PATCH',
      toolId: 'patch:edit_file',
      expectedSourceRevision: SRC_REV,
      grantId: 'grant-123',
    })).toMatchObject({ decision: 'ALLOW_WITH_GRANT', canonicalAuthority: false });

    for (const [capability, toolId] of [
      ['DATABASE_WRITE', 'db:postgres_apply'],
      ['SERVICE_LIFECYCLE', 'service:restart_llama_8090'],
      ['GPU_EXECUTION', 'gpu:acquire_lease'],
    ] as const) {
      expect(evaluateAgentExecutionPolicyV1({
        ...base,
        capability,
        toolId,
      })).toMatchObject({ decision: 'SUSPEND_FOR_APPROVAL', reason: 'GRANT_REQUIRED' });
    }
  });

  it('builds a MastraSnapshotRefV1 for suspended approval gates', () => {
    const ref = buildSuspendedApprovalSnapshotV1({
      workflowId: 'parent-atlas-repair-v1',
      workflowRevision: 1,
      atlasWorkflowChecksum: WS_REV,
      execution: { ...base, capability: 'GPU_EXECUTION', toolId: 'gpu:acquire_lease' },
      suspendedStepId: 'step-approval-gpu',
      storageRef: 'pg18:workflow_snapshots:run-001',
      capturedAt: '2026-12-20T18:15:00Z',
      reason: 'GRANT_REQUIRED',
    });
    expect(ref.schema).toBe('atlas.mastra-snapshot-ref.v1');
    expect(ref.suspendedStepIds).toEqual(['step-approval-gpu']);
    expect(ref.snapshotChecksum).toMatch(/^[a-f0-9]{64}$/);
  });
});
