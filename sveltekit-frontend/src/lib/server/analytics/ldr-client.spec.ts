import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {
  LDR_BASE_URL: 'http://ldr.test', LDR_ENABLED: 'true', LDR_USERNAME: 'test', LDR_PASSWORD: 'test'
} }));
vi.mock('$lib/server/redis.js', () => ({ getRedis: () => ({ set: vi.fn().mockResolvedValue('OK') }) }));

describe('LDR 1.10.1 client', () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it('uses the session and CSRF token with the tagged research route', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/csrf-token')) return Response.json({ csrf_token: 'csrf' },
        { headers: { 'set-cookie': 'session=abc; HttpOnly' } });
      if (url.endsWith('/auth/login')) {
        expect(String(init?.body)).toContain('username=test');
        return new Response(null, { status: 302, headers: { 'set-cookie': 'session=xyz; HttpOnly' } });
      }
      if (url.endsWith('/api/v1/')) return Response.json({ status: 'ok' });
      if (url.endsWith('/research/api/start')) {
        expect((init?.headers as Record<string, string>)['X-CSRFToken']).toBe('csrf');
        expect((init?.headers as Record<string, string>).Cookie).toBe('session=xyz');
        expect(JSON.parse(String(init?.body)).iterations).toBe(3);
        return Response.json({ research_id: 'r1', status: 'success' });
      }
      throw new Error('unexpected route');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { startLdrResearch } = await import('./ldr-client.js');
    expect((await startLdrResearch('test'))?.taskId).toBe('r1');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
  it('fails closed when the service cannot establish a session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 401 })));
    const { startLdrResearch } = await import('./ldr-client.js');
    expect(await startLdrResearch('test')).toBeNull();
  });
});
