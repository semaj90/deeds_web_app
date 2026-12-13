import { describe, expect, it, vi } from 'vitest';
import { Gemma4Invoker } from './gemma4-invocation.js';

const post = vi.hoisted(() => vi.fn());
vi.mock('node-fetch', () => ({ default: post }));

const options = { modelRevision: 'model-fixture', maxInputTokens: 3 };
const ok = (body: unknown) => ({ ok: true, json: async () => body });
function fixture(tokens: unknown) {
  post.mockReset()
    .mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
    .mockResolvedValueOnce(ok({ prompt: 'templated input' }))
    .mockResolvedValueOnce(ok({ tokens }))
    .mockResolvedValueOnce({ ok: true, body: [Buffer.from('data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n')] });
  return new Gemma4Invoker('http://fixture.invalid');
}

describe('verified Gemma request preflight', () => {
  it('checks model identity before rendering or generation', async () => {
    await expect(fixture([]).invoke('policy', 'query', { ...options, modelRevision: 'other' })).rejects.toThrow('MODEL_ID_MISMATCH');
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('refuses oversized or malformed token readbacks before dispatch', async () => {
    for (const tokens of [[0, 1, 2, 3], [], [null], ['12']]) {
      await expect(fixture(tokens).invoke('policy', 'query', options)).rejects.toThrow(/BUDGET_EXCEEDED|TOKEN_COUNT_INVALID/);
      expect(post).toHaveBeenCalledTimes(3);
    }
  });
  it('counts the chat template for exactly the messages sent to streaming inference', async () => {
    const result = await fixture([1, 2, 3]).invoke('policy', 'evidence and query', options);
    expect(result).toMatchObject({ verifiedInputTokens: 3, content: 'answer' });
    const body = (n: number) => JSON.parse(post.mock.calls[n][1].body);
    expect(body(2)).toEqual({ content: 'templated input', add_special: false, parse_special: true });
    expect(body(3)).toMatchObject({ messages: body(1).messages, stream: true });
  });
});
