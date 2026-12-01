// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  classifyIntent: vi.fn(),
  buildAgenticRagContext: vi.fn(),
  buildRecommendation: vi.fn(),
  recordSearchQuery: vi.fn(),
}));

vi.mock('$lib/server/mcp/atlas-tools-client.js', () => mocks);
vi.mock('$lib/server/features/observability/index.js', () => ({ recordSearchQuery: mocks.recordSearchQuery }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
vi.mock('$lib/server/ai/local-llama-provider.js', () => ({
  LLAMA_SERVER_BASE_URL: 'http://llama.invalid',
  LOCAL_VLM_MODEL: 'test-model',
}));

describe('agent chat Parent Atlas MCP tool handoff', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.recordSearchQuery.mockResolvedValue(undefined);
    mocks.classifyIntent.mockResolvedValue({
      intent: 'research', domain: 'retrieval', subdomain: 'source-search', confidence: 0.9, safeNextCommand: 'inspect source',
    });
    mocks.buildAgenticRagContext.mockResolvedValue({
      ok: true,
      canonicalAuthority: false,
      query: 'find lease handling',
      totalCards: 1,
      packetAge: null,
      cards: [{ title: 'Lease guard', sourceRef: 'scripts/atlas/lease.ts', packetKey: 'packet:lease', packetBindings: [] }],
      sourceRefs: ['scripts/atlas/lease.ts'],
      promptPacket: 'unadmitted retrieval body must not be injected',
      safeNextCommand: null,
      warnings: ['MISSING_SOURCE_REVISION'],
      retrievalAdmission: { retrievalUsable: true, proofUsable: false, rejectionReasons: ['MISSING_WORKSPACE_REVISION'] },
    });
    mocks.buildRecommendation.mockResolvedValue(null);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('routes model tool calls into the authenticated MCP registry and parses JSON-string arguments', async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requestBodies.push(body);
      if (requestBodies.length === 1) {
        return new Response(JSON.stringify({ choices: [{ message: {
          content: '',
          tool_calls: [{ function: { name: 'atlas_agentic_query', arguments: JSON.stringify({ query: 'find lease handling' }) } }],
        } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'I found a blocked discovery result.' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const mod = await import('./+server.js');
    const response = await mod.POST({
      request: new Request('http://localhost/api/agents/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'find lease handling' }),
      }),
      locals: { user: { id: 'user-1', role: 'user' } },
    } as never);

    expect(response.status).toBe(200);
    expect((await response.json() as { response: string }).response).toBe('I found a blocked discovery result.');
    expect(mocks.classifyIntent).toHaveBeenCalledOnce();
    expect(mocks.buildAgenticRagContext).toHaveBeenCalledOnce();
    expect(mocks.buildRecommendation).not.toHaveBeenCalled();
    const finalMessages = requestBodies[1]?.messages as Array<{ role: string; content: string }>;
    const toolMessage = finalMessages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('DISCOVERY_ONLY_BLOCKED');
    expect(toolMessage?.content).not.toContain('unadmitted retrieval body must not be injected');
  });
});

