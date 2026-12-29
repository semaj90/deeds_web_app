// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { POST } from './+server.js';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/batch-summary/hints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/batch-summary/hints (fail-closed)', () => {
  it('returns 401 when unauthenticated', async () => {
    const res = await POST({ request: jsonRequest({}), locals: {} } as never);
    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid hints payload', async () => {
    const res = await POST({
      request: jsonRequest({ featureId: 'f1', hints: [] }),
      locals: { user: { id: 'u1' } },
    } as never);
    expect(res.status).toBe(400);
  });

  it('returns 501 instead of fake 202 when persistence and queueing are unwired', async () => {
    const res = await POST({
      request: jsonRequest({
        featureId: 'f1',
        hints: [{ tupleId: 't1', ontologyLabel: 'retrieval', confidence: 0.9 }],
      }),
      locals: { user: { id: 'u1' } },
    } as never);
    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body).toMatchObject({
      status: 'not_implemented',
      code: 'HINTS_QUEUE_NOT_IMPLEMENTED',
      featureId: 'f1',
      hintsCount: 1,
    });
  });
});
