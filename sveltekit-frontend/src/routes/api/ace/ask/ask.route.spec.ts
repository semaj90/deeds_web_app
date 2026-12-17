import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './+server.js';

vi.mock('$lib/server/auth-utils.js', () => ({
  requireUser: vi.fn(),
}));

vi.mock('$lib/server/ace/ace-ask-grounded-v1.js', () => {
  class AceAskInterruptedV1 extends Error {
    constructor(readonly status: string) {
      super(status);
    }
  }
  return {
    AceAskInterruptedV1,
    askGroundedV1: vi.fn(async ({ query }: { query: string }) => {
      if (query === 'trigger-failure') throw new Error('Simulated retrieval failure');
      if (/^[A-Z_]+$/.test(query)) throw new AceAskInterruptedV1(query);
      return { result: `Answer for ${query}` };
    }),
  };
});

function makeEvent(body: unknown) {
  const req = new Request('http://localhost/api/ace/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return {
    request: req,
    locals: { user: { id: 'test-user', email: 'user@example.com' } },
  } as any;
}

describe('POST /api/ace/ask route hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 200 with result on valid query', async () => {
    const res = await POST(makeEvent({ query: 'What is a deed of trust?' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result).toBe('Answer for What is a deed of trust?');
  });

  it('returns 400 when query is empty', async () => {
    const res = await POST(makeEvent({ query: '   ' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Validation failed');
  });

  it('returns 400 when query exceeds 4096 characters', async () => {
    const largeQuery = 'a'.repeat(4097);
    const res = await POST(makeEvent({ query: largeQuery }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Validation failed');
  });

  it('returns 400 when body is not valid JSON', async () => {
    const res = await POST(makeEvent('{ invalid json'));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Invalid JSON body');
  });

  it.each([
    ['RETRIEVAL_TIMEOUT', 504],
    ['GENERATION_TIMEOUT', 504],
    ['CANCELLED', 499],
  ])('reports %s as %i and never as grounded', async (status, httpStatus) => {
    const res = await POST(makeEvent({ query: status }));
    expect(res.status).toBe(httpStatus);
    expect(await res.json()).toEqual({ error: status, ace: { status, grounded: false } });
  });

  it('returns 500 without leaking internal details when the grounded ask fails', async () => {
    const res = await POST(makeEvent({ query: 'trigger-failure' }));
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error).toBe('Ask failed');
    expect(data.details).toBe('Retrieval or synthesis failed or timed out');
  });
});
