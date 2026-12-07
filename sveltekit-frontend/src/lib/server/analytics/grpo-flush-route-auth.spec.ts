import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/analytics/reward-events.js', () => ({ rewardQueueLength: vi.fn() }));

import { rewardQueueLength } from '$lib/server/analytics/reward-events.js';
import { GET, POST } from '../../../routes/api/admin/grpo/flush/+server.js';

function eventFor(method: 'GET' | 'POST', role: string | null, sessionId: string | null = 'session') {
  const locals = {
    user: role === null ? null : { id: 'user-1', role },
    session: sessionId === null ? null : { id: sessionId },
  };
  return {
    locals,
    request: new Request('http://localhost/api/admin/grpo/flush', {
      method,
      ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
    }),
  };
}

describe('admin GRPO flush authorization', () => {
  it('rejects non-admin POST before reading the reward queue', async () => {
    const response = await POST(eventFor('POST', 'user') as unknown as Parameters<typeof POST>[0]);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(rewardQueueLength).not.toHaveBeenCalled();
  });

  it('rejects development-bypass sessions even when the user role is admin', async () => {
    const response = await POST(eventFor('POST', 'admin', 'dev-bypass-session') as unknown as Parameters<typeof POST>[0]);

    expect(response.status).toBe(403);
    expect(rewardQueueLength).not.toHaveBeenCalled();
  });

  it('blocks an authorized flush while rows are not admitted and preserves the queue', async () => {
    const response = await POST(eventFor('POST', 'admin') as unknown as Parameters<typeof POST>[0]);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: 'TRAINING_ROWS_NOT_ADMITTED',
      drainedEvents: 0,
      filePath: null,
      flushed: false,
    });
    expect(rewardQueueLength).not.toHaveBeenCalled();
  });

  it('keeps the GET response shape stable when access is denied', async () => {
    const response = await GET(eventFor('GET', 'user') as unknown as Parameters<typeof GET>[0]);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ queueDepth: 0, flushed: false, error: 'Forbidden' });
    expect(rewardQueueLength).not.toHaveBeenCalled();
  });
});
