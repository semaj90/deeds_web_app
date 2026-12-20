// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ hydrate: vi.fn(), invoke: vi.fn() }));
vi.mock('$lib/server/atlas/execution/verified-context-packet-hydrator-v1.js', () => ({
  hydrateVerifiedContextPacketForGemmaV1: mocks.hydrate,
}));
vi.mock('$lib/server/ace/gemma4-invocation.js', () => ({
  getGemma4Invoker: () => ({ invoke: mocks.invoke }),
}));
import { GET, POST } from './+server';

const workspaceId = '123e4567-e89b-12d3-a456-426614174000';
function event(body: unknown, execute?: ReturnType<typeof vi.fn>) {
  return {
    request: new Request('http://app.test/api/ace/stream', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }),
    locals: { user: { id: '7' }, ...(execute ? { verifiedContextService: { execute } } : {}) },
  } as never;
}
describe('verified ACE stream', () => {
  beforeEach(() => { vi.resetAllMocks(); });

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
      { modelRevision: 'model-1', maxInputTokens: 4096, reservedOutputTokens: 1024, contextLimitTokens: 5120 }, expect.any(Function), expect.any(AbortSignal));
    expect(events).toContain('"content":"answer"');
    expect(events).toContain('"type":"ace.inference"');
    expect(events).toContain('"verifiedInputTokens":123');
    expect(events).toContain('"type":"done"');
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
