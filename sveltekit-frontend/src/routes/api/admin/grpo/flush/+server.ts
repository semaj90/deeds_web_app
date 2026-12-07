/**
 * POST /api/admin/grpo/flush
 *
 * Queue inspection and flushing are blocked until reward rows pass source and
 * reviewed-outcome admission. No Redis read or local JSONL write occurs here.
 *
 * GET  /api/admin/grpo/flush — queue depth + last flush metadata (read-only).
 */

import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { isAdminRole } from '$lib/server/auth-utils.js';
import { rewardQueueLength } from '$lib/server/analytics/reward-events.js';

const FlushRequestSchema = z
  .object({
    batchSize: z.number().int().min(1).max(2000).optional(),
  })
  .strict();

export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.user) return json({ queueDepth: 0, flushed: false, error: 'Unauthorized' }, { status: 401 });
  if (!isAdminRole(locals.user.role) || locals.session?.id === 'dev-bypass-session') {
    return json({ queueDepth: 0, flushed: false, error: 'Forbidden' }, { status: 403 });
  }

  const queueDepth = await rewardQueueLength();
  return json({ queueDepth, flushed: false });
};

export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
  if (!isAdminRole(locals.user.role) || locals.session?.id === 'dev-bypass-session') {
    return json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsedBody = FlushRequestSchema.safeParse(body);
  if (!parsedBody.success) {
    return json({ error: 'Invalid request body' }, { status: 400 });
  }

  return json({
    error: 'TRAINING_ROWS_NOT_ADMITTED',
    message: 'Reward events lack qualified source bindings and reviewed outcome receipts; the queue was left unchanged.',
    requestedBatchSize: parsedBody.data.batchSize ?? 500,
    rowCount: 0,
    drainedEvents: 0,
    filePath: null,
    flushed: false,
  }, { status: 409 });
};
