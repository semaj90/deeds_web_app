// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const svc = vi.hoisted(() => ({
  getOwnedSessionId: vi.fn(),
  getOrCreateSession: vi.fn(),
  logMessage: vi.fn(),
  adminContext: null as unknown,
}));

vi.mock('$lib/server/admin/ai-chat-service.js', () => ({
  AdminAiChatService: svc,
  formatBrowserContextForPrompt: () => '',
}));
vi.mock('$lib/server/admin/ai-chat-context.js', () => ({
  gatherAdminContext: async () => svc.adminContext ?? ({ agentic: {}, suggestedCommands: [] }),
}));
vi.mock('$lib/server/kag/operator-router.js', () => ({
  OperatorRouter: { route: async () => ({ lane: 'general' }) },
}));
vi.mock('$lib/server/env.server.js', () => ({
  ENV: { DEV_BYPASS_AUTH: false, BIFROST_URL: 'http://bifrost.test' },
}));
vi.mock('$lib/server/llm/runtime-contract.js', () => ({ LLM_MODEL_ID: 'test-model' }));
vi.mock('$lib/ai/model-ids.js', () => ({
  resolveOrnithRequestModelV1: () => ({ requestModelId: 'test-model' }),
}));

import { POST } from './+server';

const ADMIN = { id: '7', role: 'admin' };

function req(body: unknown, raw = false): Request {
  return new Request('http://localhost/api/admin/ai-chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

function call(body: unknown, locals: any = { user: ADMIN }, raw = false) {
  return POST({ request: req(body, raw), locals } as any);
}

describe('POST /api/admin/ai-chat', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    svc.getOwnedSessionId.mockReset();
    svc.getOrCreateSession.mockReset().mockResolvedValue({ id: 'new-session' });
    svc.logMessage.mockReset().mockResolvedValue({});
    svc.adminContext = { agentic: {}, suggestedCommands: [] };
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('returns 401 without a user', async () => {
    const res = await call({ query: 'hi' }, {});
    expect(res.status).toBe(401);
  });

  it('returns 403 for a non-admin user', async () => {
    const res = await call({ query: 'hi' }, { user: { id: '9', role: 'user' } });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await call('{not json', { user: ADMIN }, true);
    expect(res.status).toBe(400);
  });

  it('returns 400 when the query is missing', async () => {
    const res = await call({});
    expect(res.status).toBe(400);
  });

  it('refuses a sessionId owned by another user, without reading or writing messages', async () => {
    svc.getOwnedSessionId.mockResolvedValue(null);
    const res = await call({ query: 'hi', sessionId: 'someone-elses' });
    expect(res.status).toBe(404);
    expect(svc.logMessage).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 504 on inference timeout without leaking the raw error', async () => {
    const err = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    fetchMock.mockRejectedValue(err);
    const res = await call({ query: 'hi' });
    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body.error).toBe('Inference timed out');
  });

  it('returns 503 when the upstream fails with 5xx and persists nothing as an answer', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
    const res = await call({ query: 'hi' });
    expect(res.status).toBe(503);
    const roles = svc.logMessage.mock.calls.map((c) => c[1]);
    expect(roles).not.toContain('assistant');
  });

  it('returns 502 for a non-JSON upstream body', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    const res = await call({ query: 'hi' });
    expect(res.status).toBe(502);
    expect(svc.logMessage.mock.calls.map((c) => c[1])).not.toContain('assistant');
  });

  it('returns 502 for an empty upstream reply and does not persist it', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), { status: 200 }),
    );
    const res = await call({ query: 'hi' });
    expect(res.status).toBe(502);
    expect(svc.logMessage.mock.calls.map((c) => c[1])).not.toContain('assistant');
  });

  it('sends the original query as its own user message and persists a valid reply', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'answer' } }] }), { status: 200 }),
    );
    const res = await call({ query: 'what is stale?' });
    expect(res.status).toBe(200);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.messages.at(-1)).toEqual({ role: 'user', content: 'USER QUESTION:\nwhat is stale?' });
    expect(svc.logMessage).toHaveBeenCalledWith('new-session', 'assistant', 'answer', expect.any(Object));
    const body = await res.json();
    expect(body.reply).toBe('answer');
  });

  it('does not inject raw retrieval text or graph paths into the model prompt', async () => {
    svc.adminContext = {
      system: { uptime: 1, timestamp: 'now', latencyMs: 2 },
      metrics: { db: {}, redis: {}, mcp: {} },
      indexing: null,
      agentic: {
        hits: [{
          packetKey: 'packet-1', sourceRef: 'scripts/atlas/search.mts', identityStatus: 'canonical',
          sourceRevision: `sha256:${'a'.repeat(64)}`, workspaceRevision: `sha256:${'b'.repeat(64)}`,
          score: 0.8, title: 'Search owner', text: 'PRIVATE_RAW_CHUNK_TEXT'
        }],
        graphPaths: [{ secret: 'PRIVATE_GRAPH_PATH' }]
      },
      suggestedCommands: [],
      request: { query: 'find search', currentPath: '/admin/atlas', intent: 'general' },
      browserContext: null
    };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'answer' } }] }), { status: 200 }));
    const res = await call({ query: 'find search' });
    expect(res.status).toBe(200);
    const sent = JSON.stringify(JSON.parse(fetchMock.mock.calls[0][1].body));
    expect(sent).not.toContain('PRIVATE_RAW_CHUNK_TEXT');
    expect(sent).not.toContain('PRIVATE_GRAPH_PATH');
    expect(sent).toContain('packet-1');
    expect((await res.json()).proposals).toMatchObject([{ candidateId: 'packet-1', status: 'PROPOSAL_ONLY', executionAllowed: false }]);
  });

  it('uses the owned sessionId when the caller supplies one it owns', async () => {
    svc.getOwnedSessionId.mockResolvedValue('mine');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }),
    );
    const res = await call({ query: 'hi', sessionId: 'mine' });
    expect(res.status).toBe(200);
    expect(svc.getOrCreateSession).not.toHaveBeenCalled();
    expect((await res.json()).sessionId).toBe('mine');
  });
});
