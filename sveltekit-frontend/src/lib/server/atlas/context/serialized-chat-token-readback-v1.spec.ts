import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readSerializedChatTokensV1 } from './serialized-chat-token-readback-v1.js';

describe('serialized chat token readback', () => {
  const input = { endpoint: 'http://fixture', modelId: 'model:r1', messages: [{ role: 'user', content: 'hello' }] };
  it('checks the served model and tokenizes the rendered template', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const route = String(url);
      if (route.endsWith('/v1/models')) return Response.json({ data: [{ id: 'model:r1' }] });
      if (route.endsWith('/apply-template')) {
        expect(JSON.parse(String(init?.body)).add_generation_prompt).toBe(true);
        return Response.json({ prompt: '<chat>hello<assistant>' });
      }
      expect(route.endsWith('/tokenize')).toBe(true);
      expect(JSON.parse(String(init?.body))).toMatchObject({ content: '<chat>hello<assistant>', parse_special: true });
      return Response.json({ tokens: [1, 2, 3] });
    }) as typeof fetch;
    const result = await readSerializedChatTokensV1({ ...input, fetchImpl });
    expect(result.tokens).toBe(3);
    expect(result.promptSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.tokenSha256).toBe(createHash('sha256').update('[1,2,3]').digest('hex'));
  });
  it('propagates cancellation through the tokenizer readback', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(init?.signal?.aborted).toBe(true);
      throw new DOMException('Aborted', 'AbortError');
    }) as typeof fetch;
    await expect(readSerializedChatTokensV1({ ...input, fetchImpl, signal: controller.signal })).rejects.toThrow('Aborted');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('rejects model substitution and malformed token responses', async () => {
    const wrong = vi.fn(async () => Response.json({ data: [{ id: 'other' }] })) as typeof fetch;
    await expect(readSerializedChatTokensV1({ ...input, fetchImpl: wrong })).rejects.toThrow('CHAT_MODEL_IDENTITY_MISMATCH');
    const malformed = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/v1/models')) return Response.json({ data: [{ id: 'model:r1' }] });
      if (String(url).endsWith('/apply-template')) return Response.json({ prompt: 'hello' });
      return Response.json({ tokens: [-1] });
    }) as typeof fetch;
    await expect(readSerializedChatTokensV1({ ...input, fetchImpl: malformed })).rejects.toThrow('CHAT_TOKEN_RESPONSE_INVALID');
  });
});
