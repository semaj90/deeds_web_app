import { randomUUID } from 'node:crypto';
import type { RequestHandler } from './$types';
import { ENV } from '$lib/server/env.server.js';
import { getGemma4Invoker } from '$lib/server/ace/gemma4-invocation.js';
import { aceStreamRequestV1Schema } from '$lib/server/ace/ace-stream-request-v1.js';
import { hydrateVerifiedContextPacketForGemmaV1 } from '$lib/server/atlas/execution/verified-context-packet-hydrator-v1.js';
import { refuseVerifiedContextV1, type VerifiedContextServiceV1 } from '$lib/server/atlas/execution/verified-context-service-v1.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = aceStreamRequestV1Schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'Invalid input parameters' }, { status: 400 });

  const { query, workspaceId } = parsed.data;
  const requestId = randomUUID();
  const service = (locals as typeof locals & { verifiedContextService?: VerifiedContextServiceV1 }).verifiedContextService;
  let active = true;
  const cancellation = new AbortController();
  const onAbort = () => cancellation.abort();
  if (request.signal.aborted) onAbort();
  else request.signal.addEventListener('abort', onAbort, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: unknown) => {
        if (active) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      const refuse = (reason: string) => {
        send({ type: 'cache.blocked', reason, degraded: true, canonicalAuthority: false });
        send({ type: 'synthesis.blocked', reason, degraded: true, canonicalAuthority: false });
      };
      try {
        const context = service
          ? await service.execute(locals.user!.id, { requestId, query, workspaceId, topK: 5 }, cancellation.signal)
          : refuseVerifiedContextV1(requestId, 'VERIFIED_CONTEXT_SERVICE_NOT_CONFIGURED');
        if (!active) return;
        if (context.status === 'REFUSED') {
          refuse(context.refusalCode);
          return;
        }
        const hydrated = hydrateVerifiedContextPacketForGemmaV1(context, query);
        if ('status' in hydrated) {
          refuse(hydrated.result.refusalCode);
          return;
        }
        send({ type: 'ace.packet', requestId, contextManifestChecksum: hydrated.contextManifestChecksum,
          contextPacketDigest: hydrated.contextPacketDigest, promptPlanChecksum: hydrated.promptPlanChecksum });
        const generated = await getGemma4Invoker(ENV.LLAMA_SERVER_URL).invoke(
          hydrated.systemPrompt, hydrated.userQuery,
          { modelRevision: hydrated.modelRevision, maxInputTokens: hydrated.maxInputTokens,
            reservedOutputTokens: hydrated.reservedOutputTokens, contextLimitTokens: hydrated.contextLimitTokens },
          content => send({ choices: [{ delta: { content } }] }), cancellation.signal,
        );
        if (generated.finish_reason === 'error' || !Number.isSafeInteger(generated.verifiedInputTokens)
          || !generated.promptTokenSha256) {
          send({ type: 'error', message: 'VERIFIED_CONTEXT_MODEL_UNAVAILABLE' });
        } else {
          send({ type: 'ace.inference', requestId, model: generated.model,
            verifiedInputTokens: generated.verifiedInputTokens, promptPlanChecksum: hydrated.promptPlanChecksum,
            promptTokenSha256: generated.promptTokenSha256,
            usage: generated.usage ?? null,
            reservedOutputTokens: hydrated.reservedOutputTokens });
        }
      } catch {
        send({ type: 'error', message: 'VERIFIED_CONTEXT_STREAM_FAILED' });
      } finally {
        request.signal.removeEventListener('abort', onAbort);
        if (active) {
          send({ type: 'done' });
          controller.close();
          active = false;
        }
      }
    },
    cancel() { active = false; cancellation.abort(); request.signal.removeEventListener('abort', onAbort); },
  });
  return new Response(stream, { headers: {
    'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive',
  } });
};

export const GET: RequestHandler = async ({ url, locals, request: originalRequest }) => {
  const query = url.searchParams.get('q') ?? url.searchParams.get('query') ?? '';
  const workspaceId = url.searchParams.get('workspaceId');
  const request = new Request(url, { method: 'POST', signal: originalRequest.signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, ...(workspaceId ? { workspaceId } : {}) }) });
  return POST({ request, locals } as Parameters<typeof POST>[0]);
};
