// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLlamaModelCacheV1,
  observeServedChatModelIdV1,
  resolveLoadedLlamaModel,
} from './llama-server-model-resolver.js';

describe('llama-server-model-resolver short-TTL cache', () => {
  beforeEach(() => {
    clearLlamaModelCacheV1();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
  });

  afterEach(() => {
    clearLlamaModelCacheV1();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('caches GET /v1/models within TTL and normalizes trailing /v1', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'ornith-1.5-9b' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const a = await resolveLoadedLlamaModel('http://127.0.0.1:8090', null);
    const b = await resolveLoadedLlamaModel('http://127.0.0.1:8090/v1/', 'ornith-1.5-9b');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(a.resolvedModel).toBe('ornith-1.5-9b');
    expect(b).toEqual({
      configuredModel: 'ornith-1.5-9b',
      resolvedModel: 'ornith-1.5-9b',
      source: 'configured-match',
    });

    // Advance past 5s TTL → refetches
    vi.advanceTimersByTime(5_001);
    await resolveLoadedLlamaModel('http://127.0.0.1:8090', null);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('honors bypassCache and clearLlamaModelCacheV1', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'model-a' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'model-b' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'model-c' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090')).toBe('model-a');
    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090', 2_000, { bypassCache: true })).toBe('model-b');
    clearLlamaModelCacheV1();
    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090')).toBe('model-c');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('never caches errors or empty model lists', async () => {
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'recovered' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090')).toBeNull();
    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090')).toBeNull();
    expect(await observeServedChatModelIdV1('http://127.0.0.1:8090')).toBe('recovered');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
