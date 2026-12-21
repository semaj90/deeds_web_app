// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ hydrate: vi.fn(), invoke: vi.fn(), countChat: vi.fn() }));
vi.mock('$lib/server/atlas/context/serialized-chat-token-readback-v1.js', () => ({
  readSerializedChatTokensV1: mocks.countChat,
}));
vi.mock('$lib/server/atlas/execution/verified-context-packet-hydrator-v1.js', () => ({
  hydrateVerifiedContextPacketForGemmaV1: mocks.hydrate,
}));
vi.mock('$lib/server/ace/gemma4-invocation.js', () => ({
  getGemma4Invoker: () => ({ invoke: mocks.invoke }),
  resolveGemmaServingEndpointV1: () => 'http://fixture.invalid',
}));
import { GET, POST } from './+server';

const workspaceId = '123e4567-e89b-12d3-a456-426614174000';
function event(body: unknown, execute?: ReturnType<typeof vi.fn>, persistContextManifestReadback?: ReturnType<typeof vi.fn>) {
  return {
    request: new Request('http://app.test/api/ace/stream', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }),
    locals: {
      user: { id: '7' },
      ...(execute ? { verifiedContextService: { execute } } : {}),
      ...(persistContextManifestReadback ? { persistContextManifestReadback } : {}),
    },
  } as never;
}
describe('verified ACE stream', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.countChat.mockResolvedValue({ tokens: 123, tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) });
  });

  it('refuses a hydrated chat over the token limit before inference', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'ADMITTED' });
    mocks.hydrate.mockReturnValue({ systemPrompt: 's', userQuery: 'u', modelRevision: 'model-1',
      maxInputTokens: 100, reservedOutputTokens: 20, contextLimitTokens: 120 });
    const events = await (await POST(event({ query: 'question', workspaceId }, execute))).text();
    expect(events).toContain('VERIFIED_CONTEXT_CHAT_BUDGET_EXCEEDED');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('forwards the authenticated actor and workspace and streams only hydrated content', async () => {
    const admitted = { status: 'ADMITTED' };
    const execute = vi.fn().mockResolvedValue(admitted);
    mocks.hydrate.mockReturnValue({ systemPrompt: 'verified system', userQuery: 'verified evidence',
      modelRevision: 'model-1', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120, contextManifestChecksum: 'm',
      contextPacketDigest: 'p', promptPlanChecksum: 'q' });
    mocks.invoke.mockImplementation(async (_s, _u, _bound, delta) => {
      delta('answer'); return { finish_reason: 'stop', model: 'model-1', verifiedInputTokens: 123, promptTokenSha256: 'a'.repeat(64) };
    });
    const response = await POST(event({ query: 'question', workspaceId }, execute));
    const events = await response.text();
    expect(execute).toHaveBeenCalledWith('7', expect.objectContaining({ query: 'question', workspaceId, topK: 5 }), expect.any(AbortSignal));
    expect(mocks.hydrate).toHaveBeenCalledWith(admitted, 'question');
    expect(mocks.invoke).toHaveBeenCalledWith('verified system', 'verified evidence',
      { modelRevision: 'model-1', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120,
        expectedPromptTokenSha256: 'a'.repeat(64) }, expect.any(Function), expect.any(AbortSignal));
    expect(mocks.countChat).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'model-1', messages: [
      { role: 'system', content: 'verified system' }, { role: 'user', content: 'verified evidence' },
    ], signal: expect.any(AbortSignal) }));
    expect(events).toContain('"content":"answer"');
    expect(events).toContain('"type":"ace.inference"');
    expect(events).toContain('"verifiedInputTokens":123');
    expect(events).toContain('"canonicalAuthority":false');
    expect(events).toContain('"writesPerformed":false');
    expect(events).toContain('"type":"done"');
  });

  it('fails closed when generated model disagrees with hydrated modelRevision', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'ADMITTED' });
    mocks.hydrate.mockReturnValue({ systemPrompt: 's', userQuery: 'u',
      modelRevision: 'ornith-1.5-9b', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120,
      contextManifestChecksum: 'm', contextPacketDigest: 'p', promptPlanChecksum: 'q' });
    mocks.invoke.mockResolvedValue({ finish_reason: 'stop', model: 'wrong-model', verifiedInputTokens: 10, promptTokenSha256: 'b'.repeat(64) });
    const events = await (await POST(event({ query: 'question', workspaceId }, execute))).text();
    expect(events).toContain('VERIFIED_CONTEXT_MODEL_UNAVAILABLE');
    expect(events).not.toContain('"type":"ace.inference"');
  });

  it('persists and verifies context manifest readback before invoking the model when configured', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'ADMITTED' });
    const persist = vi.fn().mockResolvedValue({
      schema: 'atlas.context-manifest-v2-readback.v1',
      status: 'READBACK_MATCH_NOT_ADMITTED',
      reason: null,
      manifest: null,
      identityChecksum: 'm',
      payloadChecksum: 'pay-1',
      canonicalAuthority: false,
      writesPerformed: false,
    });
    mocks.hydrate.mockReturnValue({ systemPrompt: 's', userQuery: 'u',
      modelRevision: 'model-1', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120,
      contextManifestChecksum: 'm', contextPacketDigest: 'p', promptPlanChecksum: 'q' });
    mocks.invoke.mockImplementation(async (_s, _u, _bound, delta) => {
      delta('ok'); return { finish_reason: 'stop', model: 'model-1', verifiedInputTokens: 42, promptTokenSha256: 'c'.repeat(64) };
    });
    const events = await (await POST(event({ query: 'question', workspaceId }, execute, persist))).text();
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ contextManifestChecksum: 'm', contextPacketDigest: 'p', promptPlanChecksum: 'q' }));
    expect(events).toContain('"type":"ace.persistence"');
    expect(events).toContain('"manifestReadbackVerified":true');
    expect(events).toContain('"writesPerformed":true');
  });

  it('fails closed before model invocation when manifest readback fails or mismatches', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'ADMITTED' });
    const persist = vi.fn().mockResolvedValue({
      schema: 'atlas.context-manifest-v2-readback.v1',
      status: 'READBACK_MATCH_NOT_ADMITTED',
      reason: null,
      manifest: null,
      identityChecksum: 'wrong-checksum',
      payloadChecksum: 'pay-1',
      canonicalAuthority: false,
      writesPerformed: false,
    });
    mocks.hydrate.mockReturnValue({ systemPrompt: 's', userQuery: 'u',
      modelRevision: 'model-1', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120,
      contextManifestChecksum: 'm', contextPacketDigest: 'p', promptPlanChecksum: 'q' });
    const events = await (await POST(event({ query: 'question', workspaceId }, execute, persist))).text();
    expect(events).toContain('VERIFIED_CONTEXT_PERSISTENCE_FAILED');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('propagates retrieval refusal without invoking the model', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'REFUSED', refusalCode: 'STALE_WORKSPACE' });
    const events = await (await POST(event({ query: 'question' }, execute))).text();
    expect(events).toContain('STALE_WORKSPACE');
    expect(mocks.hydrate).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('stops on hydration refusal', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'ADMITTED' });
    mocks.hydrate.mockReturnValue({ status: 'REFUSED', result: { refusalCode: 'INVALID_BINDING' } });
    const events = await (await POST(event({ query: 'question' }, execute))).text();
    expect(events).toContain('INVALID_BINDING');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('rejects client-supplied cache identity and invalid workspace selectors', async () => {
    const execute = vi.fn();
    expect((await POST(event({ query: 'question', cacheIdentity: {} }, execute))).status).toBe(400);
    expect((await POST(event({ query: 'question', workspaceId: 'latest' }, execute))).status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('aborts model execution when the consumer cancels the stream', async () => {
    let signal: AbortSignal | undefined;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    mocks.hydrate.mockReturnValue({ systemPrompt: 's', userQuery: 'u', modelRevision: 'm', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120 });
    mocks.invoke.mockImplementation(async (_s, _u, _bound, _delta, abortSignal: AbortSignal) => {
      signal = abortSignal; started();
      await new Promise<void>(resolve => abortSignal.addEventListener('abort', () => resolve(), { once: true }));
      return { finish_reason: 'error' };
    });
    const response = await POST(event({ query: 'question' }, vi.fn().mockResolvedValue({ status: 'ADMITTED' })));
    await ready;
    await response.body!.cancel();
    expect(signal?.aborted).toBe(true);
  });

  it('propagates the original GET request abort through the POST adapter', async () => {
    const controller = new AbortController();
    const url = new URL('http://app.test/api/ace/stream?q=question');
    const request = new Request(url, { signal: controller.signal });
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const execute = vi.fn(async (_actor, _input, signal: AbortSignal) => {
      started();
      await new Promise<void>(resolve => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return { status: 'REFUSED', refusalCode: 'CANCELLED' };
    });
    const response = await GET({ url, request, locals: { user: { id: '7' }, verifiedContextService: { execute } } } as never);
    await ready;
    controller.abort();
    expect(await response.text()).toContain('CANCELLED');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
