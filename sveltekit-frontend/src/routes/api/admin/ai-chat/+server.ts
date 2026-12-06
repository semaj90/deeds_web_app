import { json } from '@sveltejs/kit';
import { AdminAiChatService, formatBrowserContextForPrompt } from '$lib/server/admin/ai-chat-service.js';
import { gatherAdminContext } from '$lib/server/admin/ai-chat-context.js';
import { OperatorRouter } from '$lib/server/kag/operator-router.js';
import { ENV } from '$lib/server/env.server.js';
import { LLM_MODEL_ID } from '$lib/server/llm/runtime-contract.js';
import { resolveOrnithRequestModelV1 } from '$lib/ai/model-ids.js';
import { isAdminRole } from '$lib/server/auth-utils.js';
import { buildContextualProposalsFromSearchPacketsV1 } from '$lib/server/ai/contextual-proposals-v1.js';

import { z } from 'zod';

/** Bounded inference timeout for the Bifrost chat call. */
const INFERENCE_TIMEOUT_MS = 30_000;

const AdminAiChatSchema = z.object({
  sessionId: z.string().optional(),
  query: z.string().min(1),
  contextTag: z.string().optional(),
  intent: z.string().optional(),
  uiSnapshot: z.record(z.string(), z.unknown()).optional(),
});


/**
 * Main AI Chat endpoint for Admin Copilot.
 * Handles context injection and cascades to Bifrost/Ollama.
 */
export async function POST({ request, locals }) {
  if (!locals.user && !ENV.DEV_BYPASS_AUTH) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }
  // Route-level admin check (defence in depth; /api/admin is also gated globally).
  if (!ENV.DEV_BYPASS_AUTH && !isAdminRole(locals.user?.role)) {
    return json({ error: 'Forbidden' }, { status: 403 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: 'Invalid JSON payload' }, { status: 400 });
  }
  const parsed = AdminAiChatSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: 'Invalid payload: ' + parsed.error.issues[0]?.message }, { status: 400 });
  }

  const { sessionId, query, contextTag, uiSnapshot, intent } = parsed.data;


  // 1. Resolve or Create Session
  const userId = locals.user?.id || 'dev-admin';
  let session: { id: string };
  if (sessionId) {
    const ownedId = await AdminAiChatService.getOwnedSessionId(sessionId, userId);
    if (!ownedId) return json({ error: 'Session not found' }, { status: 404 });
    session = { id: ownedId };
  } else {
    session = await AdminAiChatService.getOrCreateSession(userId, contextTag);
  }

  // 1.5 Route Query to KAG Lane
  const routerDecision = await OperatorRouter.route(query);


  // 2. Gather System Context (Parallel to LLM prep)
  //    Pass userId so the Browser Context Lane can attach a sanitized
  //    snapshot from /api/browser-context/snapshot if one is stored.
  const systemContext = await gatherAdminContext(query, contextTag, userId, intent || routerDecision.lane);
  const proposals = buildContextualProposalsFromSearchPacketsV1(
    systemContext.agentic?.hits ?? [],
    { fsmState: 'RETRIEVAL_COMPLETE' },
  );
  // SearchRuntime hits are not ACE packets. Do not inject raw hit bodies,
  // graph paths, or projection payloads into inference. The model receives
  // only bounded proposal descriptors with canonical source references.
  const modelContext = {
    system: systemContext.system,
    metrics: systemContext.metrics,
    indexing: systemContext.indexing,
    request: systemContext.request,
    proposalAuthority: 'PROPOSAL_ONLY' as const,
    retrievalCandidates: proposals.map(({ proposalId, title, actionId, evidenceRefs, workspaceRevision, sourceRevision }) => ({
      proposalId, title, actionId, evidenceRefs, workspaceRevision, sourceRevision,
    })),
    browserContext: systemContext.browserContext ? {
      trust: 'untrusted_user_visible',
      currentTabTitle: systemContext.browserContext.current_tab?.title ?? null,
    } : null,
  };

  const browserSection = formatBrowserContextForPrompt(systemContext.browserContext ?? null);

  // 3. Log User Message
  await AdminAiChatService.logMessage(session.id, 'user', query);

  // 4. Construct Inference Payload (Tiered Cascade)
  // We use Bifrost Dispatch via internal fetch to keep it canonical
  const prompt = `
SYSTEM STATUS AND PROPOSAL DESCRIPTORS (not an admitted ACE ContextManifest; retrieval candidates are references only):
${JSON.stringify(modelContext, null, 2)}

UI SNAPSHOT (What the user sees in the admin panel):
${JSON.stringify(uiSnapshot || {}, null, 2)}
${browserSection ? `

BROWSER CONTEXT:
${browserSection}` : ''}

INFERRED INTENT: ${intent || 'general'}
KAG ROUTER DECISION: ${JSON.stringify(routerDecision)}

You are the TRACE Copilot, a specialized administrative assistant for the Deeds Legal AI platform.

Answer the user's question based on the system context and UI snapshot provided.
Your primary objective is to assist with ${intent || 'general administrative tasks'}.
The retrieval candidates below are source references and proposal descriptors, not source excerpts or an admitted ACE ContextManifest. Do not infer source contents from titles or scores; ask for a qualified context read when source facts are needed.

If you need to perform an action, suggest the appropriate MCP tool (e.g. kb.hybrid_search).
Do NOT attempt to mutate data or generate code for production use.
  `.trim();


  try {
    const bifrostRes = await fetch(`${ENV.BIFROST_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: resolveOrnithRequestModelV1('BIFROST_OPENAI', LLM_MODEL_ID).requestModelId,
        // The user's query is its own message so it is never lost inside the context block.
        messages: [
          { role: 'user', content: prompt },
          { role: 'user', content: `USER QUESTION:\n${query}` },
        ],
        stream: false
      }),
      signal: AbortSignal.timeout(INFERENCE_TIMEOUT_MS)
    });

    if (!bifrostRes.ok) {
      console.error('[AdminChatAPI] Upstream HTTP', bifrostRes.status);
      return json(
        { error: 'Inference service unavailable' },
        { status: bifrostRes.status >= 500 ? 503 : 502 }
      );
    }
    let data: any;
    try {
      data = await bifrostRes.json();
    } catch {
      console.error('[AdminChatAPI] Upstream returned non-JSON body');
      return json({ error: 'Invalid inference response' }, { status: 502 });
    }
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      // Never persist an empty or malformed upstream response as an assistant answer.
      console.error('[AdminChatAPI] Upstream response missing choices[0].message.content');
      return json({ error: 'Invalid inference response' }, { status: 502 });
    }
    const assistantReply = content;
    // 5. Log Assistant Reply
    await AdminAiChatService.logMessage(session.id, 'assistant', assistantReply, {
      model: LLM_MODEL_ID,
      context_used: true,
      proposals,
      suggestedCommands: systemContext.suggestedCommands || [],
      routingExplanation: systemContext.agentic?.routingExplanation
    });

    return json({
      sessionId: session.id,
      reply: assistantReply,
      context: systemContext,
      routerDecision,
      proposals,
      proposalAuthority: 'PROPOSAL_ONLY'
    });

  } catch (err: any) {
    // Diagnostics stay server side; the client gets a fixed message only.
    console.error('[AdminChatAPI] Error:', err);
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return json(
      { error: timedOut ? 'Inference timed out' : 'Inference failed' },
      { status: timedOut ? 504 : 500 }
    );
  }
}
