import { describe, expect, it, vi } from 'vitest';
import { Gemma4Invoker, getGemma4Invoker, resolveGemmaServingEndpointV1 } from './gemma4-invocation.js';
import { createHash } from 'node:crypto';

const post = vi.hoisted(() => vi.fn());
vi.mock('node-fetch', () => ({ default: post }));

const options = { modelRevision: 'model-fixture', maxInputTokens: 3, reservedOutputTokens: 2, contextLimitTokens: 5 };
const ok = (body: unknown) => ({ ok: true, json: async () => body });
const streamMeta = (tokens: number) => Buffer.from(`data: {"model":"model-fixture","usage":{"prompt_tokens":${tokens},"completion_tokens":1,"total_tokens":${tokens + 1}}}\n`);
function fixture(tokens: unknown) {
  post.mockReset()
    .mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
    .mockResolvedValueOnce(ok({ prompt: 'templated input' }))
    .mockResolvedValueOnce(ok({ tokens }))
    .mockResolvedValueOnce({ ok: true, body: [streamMeta(3), Buffer.from('data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n'), Buffer.from('data: [DONE]\n')] });
  return new Gemma4Invoker('http://fixture.invalid');
}

describe('verified Gemma request preflight', () => {
  it('reuses an invoker only for the same normalized serving endpoint', () => {
    const first = getGemma4Invoker('http://fixture-a.invalid/v1/');
    expect(resolveGemmaServingEndpointV1('http://fixture-a.invalid/v1/')).toBe('http://fixture-a.invalid');
    expect(getGemma4Invoker('http://fixture-a.invalid')).toBe(first);
    expect(getGemma4Invoker('http://fixture-b.invalid')).not.toBe(first);
  });
  it('refuses a changed prompt token identity before generation', async () => {
    await expect(fixture([1, 2, 3]).invoke('policy', 'query', {
      ...options, expectedPromptTokenSha256: '0'.repeat(64),
    })).rejects.toThrow('GEMMA_PROMPT_TOKEN_IDENTITY_MISMATCH');
    expect(post).toHaveBeenCalledTimes(3);
  });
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
    expect(result.promptTokenSha256).toBe(createHash('sha256').update('[1,2,3]').digest('hex'));
    const body = (n: number) => JSON.parse(post.mock.calls[n][1].body);
    expect(body(2)).toEqual({ content: 'templated input', add_special: false, parse_special: true });
    expect(body(3)).toMatchObject({ messages: body(1).messages, stream: true, max_tokens: 2 });
  });
  it('rejects invalid output reservations before generation', async () => {
    for (const bound of [{ ...options, reservedOutputTokens: 0 }, { ...options, contextLimitTokens: 4 },
      { ...options, reservedOutputTokens: NaN }]) {
      await expect(fixture([1]).invoke('policy', 'query', bound)).rejects.toThrow('OUTPUT_BUDGET_INVALID');
      expect(post).toHaveBeenCalledTimes(1);
    }
  });
  it('rejects stream model or token usage substitution', async () => {
    for (const payload of [
      { model: 'other', choices: [{ finish_reason: 'stop' }] },
      { usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } },
      { usage: { prompt_tokens: 3, completion_tokens: 3, total_tokens: 6 } },
    ]) {
      const invoker = fixture([1, 2, 3]);
      post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
        .mockResolvedValueOnce(ok({ prompt: 'templated input' })).mockResolvedValueOnce(ok({ tokens: [1, 2, 3] }))
        .mockResolvedValueOnce({ ok: true, body: [Buffer.from(`data: ${JSON.stringify(payload)}\n`)] });
      const result = await invoker.invoke('policy', 'query', options);
      expect(result.finish_reason).toBe('error');
      expect(result.content).toMatch(/MODEL_ID_MISMATCH|USAGE_MISMATCH/);
    }
  });
  it('forwards content deltas without forwarding reasoning fields', async () => {
    const invoker = fixture([1, 2]);
    post.mockReset()
      .mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'templated input' }))
      .mockResolvedValueOnce(ok({ tokens: [1, 2] }))
      .mockResolvedValueOnce({ ok: true, body: [
        streamMeta(2),
        Buffer.from('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\n'),
        Buffer.from('data: {"choices":[{"delta":{"content":"hello "}}]}\n'),
        Buffer.from('data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}\n'),
        Buffer.from('data: [DONE]\n'),
      ] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, content => deltas.push(content));
    expect(deltas).toEqual(['hello ', 'world']);
    expect(result.content).toBe('hello world');
  });
  it('refuses a completed bound stream with only reasoning or whitespace', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [
        Buffer.from('data: {"model":"model-fixture","choices":[{"delta":{"reasoning_content":"private","content":" "},"finish_reason":"stop"}]}\n'),
        streamMeta(1), Buffer.from('data: [DONE]\n'),
      ] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
    expect(result.finish_reason).toBe('error');
    expect(result.content).toContain('GEMMA_STREAM_EMPTY_CONTENT');
    expect(deltas).toEqual([]);
  });
  it('bounds buffered bytes before releasing a verified stream', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [Buffer.alloc(4 * 1024 * 1024 + 1, 32)] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
    expect(result.content).toContain('GEMMA_STREAM_BYTE_LIMIT');
    expect(deltas).toEqual([]);
  });
  it('passes cancellation to inference and rejects an incomplete stream', async () => {
    const invoker = fixture([1]);
    const controller = new AbortController();
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [Buffer.from('data: {"choices":[{"delta":{"content":"partial"}}]}\n')] });
    const result = await invoker.invoke('policy', 'query', options, undefined, controller.signal);
    expect(result.finish_reason).toBe('error');
    expect(result.content).toContain('GEMMA_STREAM_INCOMPLETE');
    const signal = post.mock.calls[3][1].signal as AbortSignal;
    controller.abort();
    expect(signal.aborted).toBe(true);
  });
  it('withholds bound content when final model or usage proof is missing', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [Buffer.from('data: {"choices":[{"delta":{"content":"unverified"},"finish_reason":"stop"}]}\n')] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
    expect(result.finish_reason).toBe('error');
    expect(result.content).toContain('GEMMA_STREAM_INCOMPLETE');
    expect(deltas).toEqual([]);
  });
  it('withholds earlier deltas when a later usage receipt conflicts', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [
        Buffer.from('data: {"model":"model-fixture","choices":[{"delta":{"content":"partial"}}]}\n'),
        Buffer.from('data: {"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3},"choices":[{"finish_reason":"stop"}]}\n'),
      ] });
    const deltas: string[] = [];
    expect((await invoker.invoke('policy', 'query', options, text => deltas.push(text))).finish_reason).toBe('error');
    expect(deltas).toEqual([]);
  });
  it('withholds content when the model reaches its output limit', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [streamMeta(1),
        Buffer.from('data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n'),
        Buffer.from('data: [DONE]\n')] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
    expect(result.finish_reason).toBe('error');
    expect(result.content).toContain('GEMMA_STREAM_INCOMPLETE');
    expect(deltas).toEqual([]);
  });
  it('withholds content for malformed events and content after finish', async () => {
    for (const invalid of [
      'data: {broken}\n',
      'data: null\n',
      'data: {"choices":{}}\n',
      'data: {"choices":[{"delta":{"content":42}}]}\n',
      'data: {"choices":[{"delta":{"content":"late"}}]}\n',
      'data: {"choices":[{"finish_reason":"stop"}]}\n',
    ]) {
      const invoker = fixture([1]);
      post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
        .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
        .mockResolvedValueOnce({ ok: true, body: [streamMeta(1),
          Buffer.from('data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n'),
          Buffer.from(invalid), Buffer.from('data: [DONE]\n')] });
      const deltas: string[] = [];
      const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
      expect(result.finish_reason).toBe('error');
      expect(deltas).toEqual([]);
    }
  });
  it('rejects a truncated stream even after finish and usage arrive', async () => {
    const invoker = fixture([1]);
    post.mockReset().mockResolvedValueOnce(ok({ data: [{ id: options.modelRevision }] }))
      .mockResolvedValueOnce(ok({ prompt: 'input' })).mockResolvedValueOnce(ok({ tokens: [1] }))
      .mockResolvedValueOnce({ ok: true, body: [streamMeta(1),
        Buffer.from('data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"stop"}]}\n')] });
    const deltas: string[] = [];
    const result = await invoker.invoke('policy', 'query', options, text => deltas.push(text));
    expect(result.finish_reason).toBe('error');
    expect(result.content).toContain('GEMMA_STREAM_INCOMPLETE');
    expect(deltas).toEqual([]);
  });
});
