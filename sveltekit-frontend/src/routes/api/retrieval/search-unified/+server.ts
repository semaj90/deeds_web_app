/**
 * Unified Search API Route
 *
 * Entry point: GET/POST /api/retrieval/search-unified?q=...
 *
 * Single canonical endpoint for all retrieval operations.
 * Nothing else handles search. Everything flows through here.
 */

import type { RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import {
  SemanticSearchWorkflowRequestSchema,
  runSemanticSearchWorkflow,
  type SemanticSearchWorkflowRuntimeOptions,
} from '$lib/server/retrieval/semantic-search-workflow.js';

export const GET: RequestHandler = async ({ request, url, locals }) => {
  const q = url.searchParams.get('q');
  const topK = url.searchParams.get('topK') ? parseInt(url.searchParams.get('topK')!) : 20;

  if (!q) {
    return json(
      { error: 'Missing query parameter: q' },
      { status: 400 },
    );
  }

  try {
    const result = await runSemanticSearchWorkflow({
      query: q,
      topK: Math.min(topK, 50),
      userId: locals.user?.id !== undefined ? String(locals.user.id) : undefined,
      includeWorkflowPreamble: false,
      includeAcePacket: true,
      compareRustShadow: false,
      withGraphExpansion: false,
      persistReport: false,
      shadowTopK: 20,
      filters: {
        includeGenerated: false,
        includeLegacy: false,
      },
    }, {
      userId: locals.user?.id !== undefined ? String(locals.user.id) : null,
      caseId: null,
      signal: request.signal,
    });

    return json(result);
  } catch (error) {
    console.error('Search error:', error);
    return json(
      {
        error: 'Search failed',
        packets: [],
        metadata: { query: q, candidatesRetrieved: 0, candidatesFused: 0, candidatesReranked: 0, candidatesPostProcessed: 0, durationMs: 0, stages: { retrieve: 0, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
        provenance: { retrievalSources: [], fusionMethod: 'rrf', rerankModel: 'none', rerankerUsed: false, promotionAttempted: false },
        topPacketKeys: [],
        workflowState: 'FAILED',
        workflowDag: [],
        preamble: null,
        ace: null,
        contextManifestShadow: null,
        shadow: null,
      },
      { status: 500 },
    );
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const bodyResult = z.record(z.string(), z.unknown()).safeParse(await request.json());
    if (!bodyResult.success) return json({ error: 'Invalid request body' }, { status: 400 });
    const body = bodyResult.data;
    const requestedRepresentation = body.representationId === undefined
      ? undefined
      : z.string().trim().min(1).max(160).safeParse(body.representationId);
    if (requestedRepresentation && !requestedRepresentation.success) {
      return json({ error: 'Invalid representationId' }, { status: 400 });
    }
    const representationId = requestedRepresentation?.success ? requestedRepresentation.data : undefined;
    const serverUserId = locals.user?.id !== undefined ? String(locals.user.id) : null;
    const serverLocals = locals as Record<string, unknown>;
    const serverActorGrant = (serverLocals.actorGrant as Parameters<typeof runSemanticSearchWorkflow>[1] extends infer O
      ? O extends { actorGrant?: infer G }
        ? G
        : undefined
      : undefined) ?? undefined;

    const wantsEg2 = representationId?.startsWith('embeddinggemma2') ?? false;
    const eg2Context = serverLocals.eg2RetrievalContext as Pick<
      SemanticSearchWorkflowRuntimeOptions,
      'taskId' | 'retrievalScope' | 'actorGrant'
    > | undefined;
    if (wantsEg2) {
      const scope = eg2Context?.retrievalScope;
      const grant = eg2Context?.actorGrant as { actorId?: unknown; workspaceId?: unknown; workspaceRevision?: unknown } | undefined;
      if (!serverUserId || !eg2Context?.taskId?.trim() || !scope || !grant) {
        return json({ error: 'EG2_RETRIEVAL_AUTHORITY_CONTEXT_REQUIRED' }, { status: 403 });
      }
      if (scope.representationId !== representationId || grant.actorId !== serverUserId ||
        grant.workspaceId !== scope.workspaceId || grant.workspaceRevision !== scope.workspaceRevision) {
        return json({ error: 'EG2_RETRIEVAL_AUTHORITY_CONTEXT_MISMATCH' }, { status: 403 });
      }
    }

    const query = SemanticSearchWorkflowRequestSchema.parse({
      query: body.query ?? body.text ?? '',
      topK: body.topK ?? 20,
      ...(representationId ? { representationId } : {}),
      userId: serverUserId ?? undefined,
      includeWorkflowPreamble: false,
      includeAcePacket: true,
      compareRustShadow: false,
      withGraphExpansion: Boolean(body.withGraphExpansion),
      traceId: body.traceId ?? undefined,
      shadowTopK: body.shadowTopK ?? 20,
      filters: body.filters ?? {
        includeGenerated: false,
        includeLegacy: false,
      },
    });

    const runtimeOptions: SemanticSearchWorkflowRuntimeOptions = {
      userId: serverUserId,
      caseId: null,
      ...(serverActorGrant ? { actorGrant: serverActorGrant } : {}),
      signal: request.signal,
      ...(wantsEg2 && eg2Context ? {
        taskId: eg2Context.taskId,
        retrievalScope: eg2Context.retrievalScope,
        actorGrant: eg2Context.actorGrant,
        requireActorGrant: true,
      } : {}),
    };
    const result = await runSemanticSearchWorkflow(query, runtimeOptions);

    return json(result);
  } catch (error) {
    console.error('Search error:', error);
    return json(
      {
        error: 'Search failed',
        packets: [],
        metadata: { query: '', candidatesRetrieved: 0, candidatesFused: 0, candidatesReranked: 0, candidatesPostProcessed: 0, durationMs: 0, stages: { retrieve: 0, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
        provenance: { retrievalSources: [], fusionMethod: 'rrf', rerankModel: 'none', rerankerUsed: false, promotionAttempted: false },
        topPacketKeys: [],
        workflowState: 'FAILED',
        workflowDag: [],
        preamble: null,
        ace: null,
        contextManifestShadow: null,
        shadow: null,
      },
      { status: 500 },
    );
  }
};
