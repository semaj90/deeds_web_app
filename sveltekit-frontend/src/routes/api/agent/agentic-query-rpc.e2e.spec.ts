// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  classifyIntent: vi.fn(),
  buildAgenticRagContext: vi.fn(),
  buildRecommendation: vi.fn(),
  recordAgentTrace: vi.fn(async () => undefined),
}));

vi.mock('$lib/server/mcp/atlas-tools-client.js', () => mocks);
vi.mock('$lib/server/observability/agent-trace-recorder', () => ({ recordAgentTrace: mocks.recordAgentTrace }));
vi.mock('$lib/server/env.server', () => ({ ENV: { AGENT_TRACE_ENABLED: 'false' } }));

const context = {
  ok: true,
  canonicalAuthority: false,
  query: 'find the worker lease source',
  totalCards: 1,
  packetAge: null,
  cards: [{
    title: 'Worker lease',
    sourceRef: 'scripts/atlas/lease.ts',
    packetKey: 'packet:lease',
    packetBindings: [{ packetKey: 'packet:lease', sourceRevision: null, workspaceRevision: 0 }],
  }],
  sourceRefs: ['scripts/atlas/lease.ts'],
  promptPacket: 'unadmitted retrieval body must not be passed through',
  safeNextCommand: null,
  warnings: ['MISSING_SOURCE_REVISION'],
  retrievalAdmission: { retrievalUsable: true, proofUsable: false, rejectionReasons: ['MISSING_WORKSPACE_REVISION'] },
};

describe('authenticated Parent Atlas MCP query path', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.recordAgentTrace.mockResolvedValue(undefined);
    mocks.classifyIntent.mockResolvedValue({
      intent: 'research', domain: 'retrieval', subdomain: 'source-search', confidence: 0.9, safeNextCommand: 'inspect source',
    });
    mocks.buildAgenticRagContext.mockResolvedValue({ ...context });
  });

  it('exposes atlas.agentic_query and runs it through authenticated MCP tools/call', async () => {
    const mod = await import('./rpc/+server.js');
    const locals = { user: { id: 'test-user', role: 'user' } };
    const listed = await mod.GET({ url: new URL('http://localhost/api/agent/rpc'), locals } as never);
    expect(listed.status).toBe(200);
    expect((await listed.json() as { result: { tools: Array<{ name: string }> } }).result.tools.some((tool) => tool.name === 'atlas.agentic_query')).toBe(true);

    const called = await mod.POST({
      request: new Request('http://localhost/api/agent/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 17, method: 'tools/call',
          params: { name: 'atlas.agentic_query', arguments: { query: context.query } },
        }),
      }),
      locals,
    } as never);
    const body = await called.json() as { result: { data: Record<string, unknown> } };
    expect(called.status).toBe(200);
    expect(body.result.data.status).toBe('DISCOVERY_ONLY_BLOCKED');
    expect(body.result.data.recommendation).toBeNull();
    expect(JSON.stringify(body)).not.toContain('unadmitted retrieval body must not be passed through');
    expect(mocks.classifyIntent).toHaveBeenCalledOnce();
    expect(mocks.buildAgenticRagContext).toHaveBeenCalledOnce();
    expect(mocks.buildRecommendation).not.toHaveBeenCalled();
  });

  it('requires authentication and does not call workstation MCP for anonymous requests', async () => {
    const mod = await import('./rpc/+server.js');
    const response = await mod.POST({
      request: new Request('http://localhost/api/agent/rpc', {
        method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 18, method: 'tools/call', params: { name: 'atlas.agentic_query', arguments: { query: 'x' } } }),
      }),
      locals: { user: null },
    } as never);
    expect(response.status).toBe(401);
    expect(mocks.classifyIntent).not.toHaveBeenCalled();
  });
});

