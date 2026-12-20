/**
 * POST /api/ai/hermes-run
 *
 * Hermes agent orchestrator endpoint (Mastra planner + MCP tools + Gemma4 fallback).
 * Replaces the archived Hermes agent with Mastra/paperclip orchestration.
 *
 * Request:
 *   {
 *     "query": "what handles authentication?",
 *     "intent": "analyze|search|plan|rank|auto",
 *     "fileContext": "optional file path",
 *     "caseId": "optional case UUID"
 *   }
 *
 * Response:
 *   {
 *     "decision": { "selectedTools": [...], "reasoning": "..." },
 *     "executionPath": "mastra|gemma4-fallback|gemma4-primary",
 *     "synthesis": "aggregated result"
 *   }
 */

import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { refuseVerifiedContextV1, type VerifiedContextServiceV1 } from '$lib/server/atlas/execution/verified-context-service-v1.js';
import { hydrateVerifiedContextPacketForGemmaV1 } from '$lib/server/atlas/execution/verified-context-packet-hydrator-v1.js';
import { getGemma4Invoker } from '$lib/server/ace/gemma4-invocation.js';
import { ENV } from '$lib/server/env.server.js';

const requestSchema = z.object({
  query: z.string().min(1).max(4000),
  workspaceId: z.string().uuid(),
  intent: z.enum(['analyze', 'search', 'plan', 'summarize', 'rank', 'auto']).optional(),
  fileContext: z.string().optional(),
  caseId: z.string().uuid().optional(),
  sessionId: z.string().optional(),
});

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user) {
    return error(401, 'Unauthorized');
  }

  try {
    const body = await request.json();
    const { query, workspaceId } = requestSchema.parse(body);
    const requestId = globalThis.crypto.randomUUID();
    const verifiedContextService = (locals as typeof locals & { verifiedContextService?: VerifiedContextServiceV1 }).verifiedContextService;
    const context = verifiedContextService
      ? await verifiedContextService.execute(locals.user.id, { requestId, query, workspaceId, topK: 5 })
      : refuseVerifiedContextV1(requestId, 'VERIFIED_CONTEXT_SERVICE_NOT_CONFIGURED', 'SERVICE_CONFIGURATION');

    if (context.status === 'REFUSED') {
      return json({
        status: 'refused',
        query,
        requestId: context.requestId,
        refusalCode: context.refusalCode,
        firstFailingBoundary: context.firstFailingBoundary,
        receipt: context.receipt,
        canonicalAuthority: false,
        writesPerformed: false,
      }, { status: 409 });
    }

    const hydrated = hydrateVerifiedContextPacketForGemmaV1(context, query);
    if ('result' in hydrated) {
      return json({ status: 'refused', requestId, refusalCode: hydrated.result.refusalCode,
        firstFailingBoundary: hydrated.result.firstFailingBoundary, receipt: hydrated.result.receipt,
        canonicalAuthority: false, writesPerformed: false }, { status: 409 });
    }
    try {
      const generated = await getGemma4Invoker(ENV.LLAMA_SERVER_URL).invoke(hydrated.systemPrompt, hydrated.userQuery, {
        modelRevision: hydrated.modelRevision, maxInputTokens: hydrated.maxInputTokens,
        reservedOutputTokens: hydrated.reservedOutputTokens, contextLimitTokens: hydrated.contextLimitTokens,
      });
      if (generated.finish_reason === 'error' || !generated.content.trim()) throw new Error('MODEL_INFERENCE_FAILED');
      return json({ status: 'completed', requestId, answer: generated.content, model: generated.model,
        verifiedInputTokens: generated.verifiedInputTokens, promptTokenSha256: generated.promptTokenSha256,
        contextManifestChecksum: hydrated.contextManifestChecksum,
        contextPacketDigest: hydrated.contextPacketDigest, receipt: hydrated.readback.receipt,
        canonicalAuthority: false, writesPerformed: false });
    } catch {
      return json({ status: 'refused', requestId, refusalCode: 'VERIFIED_CONTEXT_MODEL_UNAVAILABLE',
        firstFailingBoundary: 'MODEL_INFERENCE', receipt: hydrated.readback.receipt,
        canonicalAuthority: false, writesPerformed: false }, { status: 502 });
    }

  } catch (err) {
    const message = err instanceof z.ZodError ? 'Invalid request' : err instanceof Error ? err.message : 'Internal error';
    return error(err instanceof z.ZodError ? 400 : 500, message);
  }
};

/**
 * GET /api/ai/hermes-run/health
 *
 * Health check for Hermes orchestrator.
 */
export const GET: RequestHandler = async ({ url }) => {
  const mastraEnabled = process.env.MASTRA_ENABLED === 'true';
  const gemma4Url = process.env.LLAMA_SERVER_URL || 'http://127.0.0.1:8090/v1';

  // Probe Gemma4 health
  let gemma4Health = false;
  try {
    const res = await fetch(`${gemma4Url}/models`, { signal: AbortSignal.timeout(2000) });
    gemma4Health = res.ok;
  } catch {
    // Gemma4 unreachable
  }

  return json({
    status: gemma4Health ? 'ok' : 'degraded',
    mastraEnabled,
    gemma4Reachable: gemma4Health,
    orchestrator: 'hermes-mastra-gemma4',
  });
};
