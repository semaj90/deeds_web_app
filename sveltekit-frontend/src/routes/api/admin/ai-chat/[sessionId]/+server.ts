import { json } from '@sveltejs/kit';
import { AdminAiChatService } from '$lib/server/admin/ai-chat-service.js';
import { ENV } from '$lib/server/env.server.js';
import { isAdminRole } from '$lib/server/auth-utils.js';

export async function GET({ params, locals }) {
  if (!locals.user && !ENV.DEV_BYPASS_AUTH) return json({ error: 'Unauthorized' }, { status: 401 });
  if (!ENV.DEV_BYPASS_AUTH && !isAdminRole(locals.user?.role)) return json({ error: 'Forbidden' }, { status: 403 });

  // Only the session owner may read its history; foreign and unknown ids get the same 404.
  const userId = locals.user?.id || 'dev-admin';
  const ownedId = await AdminAiChatService.getOwnedSessionId(params.sessionId, userId);
  if (!ownedId) return json({ error: 'Session not found' }, { status: 404 });

  const history = await AdminAiChatService.getHistory(ownedId);
  return json({ history });
}
