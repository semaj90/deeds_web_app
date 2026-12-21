import { describe, expect, it, vi } from 'vitest';
import { buildPreTokenizedLlamaCounterV1 } from './pretokenized-llama-counter-v1.js';

describe('buildPreTokenizedLlamaCounterV1', () => {
  it('verifies /v1/models, deduplicates texts, and fails closed on missing strings', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'ornith-1.5-9b' }] }), { status: 200 });
      }
      const body = JSON.parse(String(init?.body)) as { content: string };
      const tokens = body.content.split(/\s+/).map((_, i) => i + 1);
      return new Response(JSON.stringify({ tokens }), { status: 200 });
    });

    const built = await buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://llama.test',
      modelId: 'ornith-1.5-9b',
      texts: ['hello world', 'hello world', ''],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // 1 call to /v1/models + 1 call to /tokenize (empty string is 0, duplicate skipped)
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(built.uniqueCount).toBe(2);
    expect(built.totalTokens).toBe(2);
    expect(built.tokenizer.revision).toMatch(/^llama-tokenize:ornith-1\.5-9b:[a-f0-9]{16}$/);
    expect(built.tokenizer.countTokens('hello world')).toBe(2);
    expect(built.tokenizer.countTokens('')).toBe(0);
    expect(() => built.tokenizer.countTokens('never seen')).toThrow('PRETOKENIZED_TEXT_MISSING');
  });

  it('refuses mismatched model identity before calling /tokenize', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'other-model' }] }), { status: 200 }));
    await expect(buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://llama.test',
      modelId: 'ornith-1.5-9b',
      texts: ['abc'],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })).rejects.toThrow('PRETOKENIZE_MODEL_IDENTITY_MISMATCH');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('enforces empty-batch and invalid-response guards', async () => {
    await expect(buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://llama.test',
      modelId: 'ornith-1.5-9b',
      texts: [],
    })).rejects.toThrow('PRETOKENIZE_TEXT_BATCH_OUT_OF_BOUNDS');

    const badFetch = vi.fn(async (url: string) =>
      url.endsWith('/v1/models')
        ? new Response(JSON.stringify({ data: [{ id: 'ornith-1.5-9b' }] }), { status: 200 })
        : new Response(JSON.stringify({ tokens: ['bad'] }), { status: 200 }),
    );
    await expect(buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://llama.test',
      modelId: 'ornith-1.5-9b',
      texts: ['hello'],
      fetchImpl: badFetch as unknown as typeof fetch,
    })).rejects.toThrow('PRETOKENIZE_RESPONSE_INVALID');
  });
});
