/**
 * Bounded MCP bridge from a user query to Parent Atlas intent and retrieval.
 * The workstation MCP remains a discovery/recommendation service; this tool
 * never crawls, indexes, writes a store, or exposes raw retrieval text.
 */
import { z } from 'zod';
import {
  buildAgenticRagContext,
  buildRecommendation,
  classifyIntent,
  type BuildAgenticRagContextResult,
} from '$lib/server/mcp/atlas-tools-client.js';
import { registerTool } from '../tool-registry.js';

const RequestSchema = z.object({
  query: z.string().trim().min(1).max(10_000),
  max_cards: z.number().int().min(1).max(12).optional().default(5),
  domain: z.string().trim().min(1).max(80).optional(),
}).strict();

type AtlasCard = NonNullable<BuildAgenticRagContextResult['cards']>[number];

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/i.test(value);
}

function hasAdmissibleEvidence(context: BuildAgenticRagContextResult): boolean {
  const admission = context.retrievalAdmission;
  if (context.canonicalAuthority !== true || admission?.proofUsable !== true || context.cards.length === 0) {
    return false;
  }

  return context.cards.every((card: AtlasCard) => {
    const bindings = card.packetBindings ?? [];
    return Boolean(card.packetKey && card.sourceRef) && bindings.some((binding) =>
      binding.packetKey === card.packetKey &&
      isRevision(binding.sourceRevision) &&
      isRevision(binding.workspaceRevision),
    );
  });
}

registerTool('atlas.agentic_query', async (rawArgs) => {
  const parsed = RequestSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return { ok: false, error: `Invalid atlas.agentic_query arguments: ${parsed.error.issues[0]?.message ?? 'invalid input'}` };
  }

  const { query, max_cards: maxCards, domain } = parsed.data;
  try {
    const [intent, context] = await Promise.all([
      classifyIntent(query),
      buildAgenticRagContext(query, maxCards, domain),
    ]);

    const admissible = hasAdmissibleEvidence(context);
    const rejectionReasons = [
      ...(context.retrievalAdmission?.rejectionReasons ?? []),
      ...(context.warnings ?? []),
      ...(!context.canonicalAuthority ? ['NON_CANONICAL_ATLAS_DISCOVERY'] : []),
      ...(!admissible && context.cards.length === 0 ? ['NO_ADMISSIBLE_CANDIDATES'] : []),
    ].map(String).slice(0, 24);

    // Recommendations are proposals and are generated only from evidence that
    // carries canonical identity plus matching source/workspace revisions.
    const recommendation = admissible
      ? await buildRecommendation({
          intent: intent.intent,
          domain: intent.domain,
          errorSummary: query,
          evidenceLines: context.cards.map((card) => `sourceRef:${card.sourceRef}; packetKey:${card.packetKey}`),
          patchTargets: context.cards.map((card) => card.sourceRef!).slice(0, 12),
        })
      : null;

    return {
      ok: true,
      data: {
        schema: 'parent-atlas.agentic-query.v1',
        status: admissible ? 'PROPOSAL_ONLY' : 'DISCOVERY_ONLY_BLOCKED',
        intent: { intent: intent.intent, domain: intent.domain, subdomain: intent.subdomain, confidence: intent.confidence },
        retrieval: {
          candidateCount: context.totalCards,
          sourceRefs: [...new Set(context.cards.map((card) => card.sourceRef).filter((ref): ref is string => Boolean(ref)))].slice(0, maxCards),
          admissionStatus: context.retrievalAdmission?.proofUsable === true ? 'PROOF_USABLE' : 'NOT_PROOF_USABLE',
          rejectionReasons,
          // Do not return promptPacket, summaries, or body text across this MCP boundary.
        },
        recommendation: recommendation ? { status: 'PROPOSAL_ONLY', ...recommendation } : null,
        nextActions: {
          crawl: 'NOT_STARTED_REQUIRES_EXPLICIT_NETWORK_ACTION',
          indexing: 'NOT_STARTED_REQUIRES_SOURCE_ADMISSION_AND_WRITE_AUTHORITY',
          retrieval: admissible ? 'CANDIDATES_CAN_BE_CANONICALIZED_IN_APP' : 'BLOCKED_PENDING_IDENTITY_AND_REVISION_PROOF',
        },
        sideEffects: { crawlRequests: 0, indexWrites: 0, databaseWrites: 0, cacheWrites: 0, modelCalls: 0 },
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});

