import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { cacheControl } from '$lib/server/middleware/cache-headers.js';
import { z } from 'zod';
import { createSearchRuntime } from '$lib/server/retrieval/search-runtime.js';
import {
	buildContextualProposalsFromSearchPacketsV1,
	isParentAtlasAssistantRouteV1,
	type ContextualProposalV1,
} from '$lib/server/ai/contextual-proposals-v1.js';

const querySchema = z.object({
	query: z.string().trim().min(1).max(1000),
	currentRoute: z.string().max(400)
}).strict();

/**
 * GET /api/ai/suggestions — proposal-only suggestions for the contextual assistant.
 *
 * Returns the shared ContextualProposalV1 list. Until an authenticated task/evidence
 * candidate source is wired in, there are no grounded candidates, so the list is empty.
 * Random or static prompts are never returned.
 * `suggestions` (titles) is kept for existing clients.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });
	const parsed = querySchema.safeParse({
		query: url.searchParams.get('query'),
		currentRoute: url.searchParams.get('currentRoute') ?? ''
	});
	if (!parsed.success) {
		return json({ proposals: [], suggestions: [], reason: 'INVALID_REQUEST' }, { status: 400 });
	}
	let proposals: ContextualProposalV1[] = [];
	let reason: string | null = null;
	if (!isParentAtlasAssistantRouteV1(parsed.data.currentRoute)) {
		reason = 'ROUTE_NOT_IN_PARENT_ATLAS_RECOMMENDATION_SCOPE';
	} else {
		try {
			const result = await createSearchRuntime({ userId: String(locals.user.id), readOnly: true }).search({
				text: parsed.data.query,
				userId: String(locals.user.id),
				topK: 12,
				filters: { includeGenerated: false, includeLegacy: false }
			}, { signal: AbortSignal.timeout(4000) });
			proposals = buildContextualProposalsFromSearchPacketsV1(result.packets as never[], { fsmState: 'RETRIEVAL_COMPLETE' });
			reason = proposals.length === 0 ? 'NO_QUALIFIED_RETRIEVAL_CANDIDATES' : null;
		} catch (err) {
			console.warn('[AI Suggestions] SearchRuntime unavailable:', err instanceof Error ? err.name : 'unknown');
			reason = 'RETRIEVAL_UNAVAILABLE';
		}
	}
	return json(
		{
			proposals,
			suggestions: proposals.map((p) => p.title),
			reason,
			proposalAuthority: 'PROPOSAL_ONLY'
		},
		{ headers: cacheControl.short }
	);
};
