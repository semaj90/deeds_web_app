// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  classifyIntent: vi.fn(),
  buildAgenticRagContext: vi.fn(),
  buildRecommendation: vi.fn(),
}));

vi.mock('$lib/server/mcp/atlas-tools-client.js', () => mocks);

import '../register-tools.js';
import { handleToolGatewayRequest } from '../tool-gateway.js';

const admittedContext = {
  ok: true,
  canonicalAuthority: true,
  query: 'why is lease validation failing?',
  totalCards: 1,
  packetAge: 'live',
  cards: [{
    title: 'Lease guard',
    sourceRef: 'scripts/atlas/lease.ts',
    packetKey: 'packet:lease',
    packetBindings: [{
      packetKey: 'packet:lease',
      sourceRevision: `sha256:${'a'.repeat(64)}`,
      workspaceRevision: `sha256:${'b'.repeat(64)}`,
    }],
  }],
  sourceRefs: ['scripts/atlas/lease.ts'],
  promptPacket: 'must not cross this MCP tool boundary',
  safeNextCommand: 'inspect source',
  warnings: [],
  retrievalAdmission: { retrievalUsable: true, proofUsable: true, rejectionReasons: [] },
};

describe('Parent Atlas agentic query MCP flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.classifyIntent.mockResolvedValue({
      intent: 'repair', domain: 'agent-workflow', subdomain: 'tool-schema', confidence: 0.9, safeNextCommand: 'inspect source',
    });
    mocks.buildAgenticRagContext.mockResolvedValue({ ...admittedContext });
    mocks.buildRecommendation.mockResolvedValue({
      likely_cause: 'The lease gate rejected the worker identity.',
      evidence: ['scripts/atlas/lease.ts'],
      patch_targets: ['scripts/atlas/lease.ts'],
      proposed_fix: 'Verify the worker binding.',
      safe_next_command: 'inspect source',
      do_not_do: ['Do not bypass the lease gate.'],
      intent: 'repair',
      domain: 'agent-workflow',
    });
  });

  it('lists the integrated tool and completes a bounded tools/list → tools/call exchange', async () => {
    const listed = await handleToolGatewayRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (listed.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.some((tool) => tool.name === 'atlas.agentic_query')).toBe(true);

    const called = await handleToolGatewayRequest({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'atlas.agentic_query', arguments: { query: 'why is lease validation failing?' } },
    });
    const result = called.result as { ok: boolean; data: Record<string, unknown> };
    expect(result.ok).toBe(true);
    expect(result.data.status).toBe('PROPOSAL_ONLY');
    expect(mocks.classifyIntent).toHaveBeenCalledOnce();
    expect(mocks.buildAgenticRagContext).toHaveBeenCalledOnce();
    expect(mocks.buildRecommendation).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain('must not cross this MCP tool boundary');
    expect(result.data.sideEffects).toEqual({ crawlRequests: 0, indexWrites: 0, databaseWrites: 0, cacheWrites: 0, modelCalls: 0 });
  });

  it('fails closed on unadmitted candidates and does not ask Atlas to recommend from them', async () => {
    mocks.buildAgenticRagContext.mockResolvedValue({
      ...admittedContext,
      canonicalAuthority: false,
      warnings: ['MISSING_SOURCE_REVISION'],
      retrievalAdmission: { retrievalUsable: true, proofUsable: false, rejectionReasons: ['MISSING_WORKSPACE_REVISION'] },
    });

    const called = await handleToolGatewayRequest({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'atlas.agentic_query', arguments: { query: 'where is the guard?' } },
    });
    const result = called.result as { ok: boolean; data: Record<string, unknown> };
    expect(result.ok).toBe(true);
    expect(result.data.status).toBe('DISCOVERY_ONLY_BLOCKED');
    expect(result.data.recommendation).toBeNull();
    expect(mocks.buildRecommendation).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('must not cross this MCP tool boundary');
  });

  it('rejects malformed tool arguments before calling workstation MCP', async () => {
    const called = await handleToolGatewayRequest({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'atlas.agentic_query', arguments: { query: ' ' } },
    });
    expect((called.result as { ok: boolean }).ok).toBe(false);
    expect(mocks.classifyIntent).not.toHaveBeenCalled();
    expect(mocks.buildAgenticRagContext).not.toHaveBeenCalled();
  });
});
