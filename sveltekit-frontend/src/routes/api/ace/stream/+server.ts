import { randomUUID } from 'node:crypto';
import type { RequestHandler } from './$types';
import { ENV } from '$lib/server/env.server.js';
import { readSerializedChatTokensV1 } from '$lib/server/atlas/context/serialized-chat-token-readback-v1.js';
import { getGemma4Invoker, resolveGemmaServingEndpointV1 } from '$lib/server/ace/gemma4-invocation.js';
import { aceStreamRequestV1Schema } from '$lib/server/ace/ace-stream-request-v1.js';
import { hydrateVerifiedContextPacketForGemmaV1 } from '$lib/server/atlas/execution/verified-context-packet-hydrator-v1.js';
import { consumeVerifiedContextManifestV2V1, refuseVerifiedContextV1, type VerifiedContextServiceV1 } from '$lib/server/atlas/execution/verified-context-service-v1.js';
import type { ContextManifestV2ReadbackResultV1 } from '$lib/server/atlas/graph/context-manifest-v2-readback-contract-v1.js';

type AceManifestPersistencePortV1 = (input: {
  requestId: string;
  contextManifestChecksum: string;
  contextPacketDigest: string;
  promptPlanChecksum: string;
  manifest?: unknown;
}) => Promise<ContextManifestV2ReadbackResultV1>;

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = aceStreamRequestV1Schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'Invalid input parameters' }, { status: 400 });

  const { query, workspaceId } = parsed.data;
  const requestId = randomUUID();
  const typedLocals = locals as typeof locals & {
    verifiedContextService?: VerifiedContextServiceV1;
    persistContextManifestReadback?: AceManifestPersistencePortV1;
  };
  const service = typedLocals.verifiedContextService;
  const persistManifestReadback = typedLocals.persistContextManifestReadback;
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
        const chatProof = await readSerializedChatTokensV1({
          endpoint: resolveGemmaServingEndpointV1(ENV.LLAMA_SERVER_URL), modelId: hydrated.modelRevision,
          messages: [{ role: 'system', content: hydrated.systemPrompt }, { role: 'user', content: hydrated.userQuery }],
          signal: cancellation.signal,
        });
        if (chatProof.tokens > Math.min(4096, hydrated.maxInputTokens)) {
          refuse('VERIFIED_CONTEXT_CHAT_BUDGET_EXCEEDED');
          return;
        }
        let manifestPersisted = false;
        if (persistManifestReadback) {
          const manifest = consumeVerifiedContextManifestV2V1(context);
          const readback = await persistManifestReadback({
            requestId,
            contextManifestChecksum: hydrated.contextManifestChecksum,
            contextPacketDigest: hydrated.contextPacketDigest,
            promptPlanChecksum: hydrated.promptPlanChecksum,
            ...(manifest ? { manifest } : {}),
          });
          if (!active) return;
          if (readback.status !== 'READBACK_MATCH_NOT_ADMITTED'
            || readback.identityChecksum !== hydrated.contextManifestChecksum) {
            send({ type: 'ace.persistence', requestId, status: 'BLOCKED',
              reason: readback.reason ?? 'MANIFEST_READBACK_MISMATCH',
              canonicalAuthority: false, writesPerformed: false });
            refuse('VERIFIED_CONTEXT_PERSISTENCE_FAILED');
            return;
          }
          manifestPersisted = true;
          send({ type: 'ace.persistence', requestId, status: readback.status,
            identityChecksum: readback.identityChecksum, payloadChecksum: readback.payloadChecksum,
            canonicalAuthority: false, writesPerformed: true });
        }
        send({ type: 'ace.packet', requestId, contextManifestChecksum: hydrated.contextManifestChecksum,
          contextPacketDigest: hydrated.contextPacketDigest, promptPlanChecksum: hydrated.promptPlanChecksum,
          canonicalAuthority: false, writesPerformed: manifestPersisted });
        const generated = await getGemma4Invoker(ENV.LLAMA_SERVER_URL).invoke(
          hydrated.systemPrompt, hydrated.userQuery,
          { modelRevision: hydrated.modelRevision, maxInputTokens: hydrated.maxInputTokens,
            reservedOutputTokens: hydrated.reservedOutputTokens, contextLimitTokens: hydrated.contextLimitTokens,
            expectedPromptTokenSha256: chatProof.tokenSha256 },
          content => send({ choices: [{ delta: { content } }] }), cancellation.signal,
        );
        if (generated.finish_reason === 'error' || generated.model !== hydrated.modelRevision
          || !Number.isSafeInteger(generated.verifiedInputTokens) || !generated.promptTokenSha256) {
          send({ type: 'error', message: 'VERIFIED_CONTEXT_MODEL_UNAVAILABLE' });
        } else {
          send({ type: 'ace.inference', requestId, model: generated.model,
            verifiedInputTokens: generated.verifiedInputTokens, promptPlanChecksum: hydrated.promptPlanChecksum,
            promptTokenSha256: generated.promptTokenSha256,
            promptSha256: chatProof.promptSha256,
            usage: generated.usage ?? null,
            reservedOutputTokens: hydrated.reservedOutputTokens,
            manifestReadbackVerified: manifestPersisted,
            canonicalAuthority: false, writesPerformed: manifestPersisted });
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
