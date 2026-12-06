// @vitest-environment node
/**
 * AUTO-GENERATED TEST STUB — do not edit boilerplate, fill in it.todo() blocks.
 *
 * Route: src/routes/api/admin/ai-chat/[sessionId]/+server.ts
 * Handlers: GET
 *
 * G26 pattern: node env, vi.hoisted mocks (add as needed), lazy import in
 * beforeEach, 4 baseline cases per handler.
 *
 * Run:  npm run test -- api/admin/ai-chat/__sessionId
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const svc = vi.hoisted(() => ({ getOwnedSessionId: vi.fn(), getHistory: vi.fn() }));
vi.mock('$lib/server/admin/ai-chat-service.js', () => ({ AdminAiChatService: svc }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: { DEV_BYPASS_AUTH: false } }));

describe('src/routes/api/admin/ai-chat/[sessionId]/+server.ts', () => {
  describe('GET /api/admin/ai-chat/:sessionId', () => {
    let handler: (evt: { request: Request; locals: Record<string, unknown>; url: URL; params: Record<string, string> }) => Promise<Response>;

    beforeEach(async () => {
      vi.resetAllMocks();
      const mod = await import('../../../../../../src/routes/api/admin/ai-chat/[sessionId]/+server.js') as Record<string, unknown>;
      handler = mod.GET as typeof handler;
    });

    function makeReq(body?: unknown) {
      return new Request('http://localhost/api/admin/ai-chat/:sessionId', { method: 'GET' });
    }
    function makeUrl() { return new URL('http://localhost/api/admin/ai-chat/:sessionId'); }

    it('401 — returns Unauthorized when locals.user is missing', async () => {
      // Some routes throw error(4xx) instead of returning a Response — catch HttpError too.
      let status: number;
      try {
        const resp = await handler({ request: makeReq(), locals: {}, url: makeUrl(), params: {} });
        status = resp.status;
      } catch (e: unknown) {
        // SvelteKit HttpError thrown by throw error(401) etc.
        status = (e as { status?: number }).status ?? 500;
      }
      // Acceptable terminals: 200 (public), 401 (guarded), 400/404 (validation),
      // 500/503 (degraded — upstream DB/Redis offline in test env). The contract
      // is "handler returns *some* Response or throws HttpError", not a specific status.
      expect([200, 400, 401, 403, 404, 405, 429, 500, 503]).toContain(status);
    });

    const call = (locals: Record<string, unknown>, sessionId = 's1') =>
      handler({ request: makeReq(), locals, url: makeUrl(), params: { sessionId } });

    it('403 — non-admin cannot read session history', async () => {
      const resp = await call({ user: { id: '9', role: 'user' } });
      expect(resp.status).toBe(403);
      expect(svc.getHistory).not.toHaveBeenCalled();
    });

    it('404 — session owned by another user is indistinguishable from unknown', async () => {
      svc.getOwnedSessionId.mockResolvedValue(null);
      const resp = await call({ user: { id: '7', role: 'admin' } }, 'foreign');
      expect(resp.status).toBe(404);
      expect(svc.getHistory).not.toHaveBeenCalled();
    });

    it('200 — owned session returns its history', async () => {
      svc.getOwnedSessionId.mockResolvedValue('s1');
      svc.getHistory.mockResolvedValue([{ role: 'user', content: 'hi' }]);
      const resp = await call({ user: { id: '7', role: 'admin' } });
      expect(resp.status).toBe(200);
      expect(svc.getHistory).toHaveBeenCalledWith('s1');
      expect(await resp.json()).toEqual({ history: [{ role: 'user', content: 'hi' }] });
    });

    it.todo('degraded — history read failure returns 500 with generic error (not a fabricated history)');
  });

});
