// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { POST } from './+server.js';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/ingest (fail-closed JSON paths)', () => {
  it('returns 401 when unauthenticated', async () => {
    const res = await POST({ request: jsonRequest({ url: 'https://example.com' }), locals: {} } as never);
    expect(res.status).toBe(401);
  });

  it('returns 501 instead of fake 200 on URL/path JSON ingest', async () => {
    const res = await POST({
      request: jsonRequest({ url: 'https://example.com/doc.pdf' }),
      locals: { user: { id: 'u1' } },
    } as never);
    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, code: 'URL_PATH_INGEST_NOT_IMPLEMENTED' });
  });

  it('returns 400 on invalid JSON body', async () => {
    const res = await POST({
      request: jsonRequest({ url: 'not-a-url' }),
      locals: { user: { id: 'u1' } },
    } as never);
    expect(res.status).toBe(400);
  });
});
