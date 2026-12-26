import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { loadCaseSourceTimelineV1, type CaseSourceTimelineV1 } from '$lib/server/scene/load-case-source-timeline-v1.js';
import { isUuid } from '$lib/server/validation.js';

/**
 * CASE-SCENE-E2E-03. GET lists each source on its own clock. POST previews clock offsets
 * the reviewer is considering. Neither stores anything: a preview is never an accepted offset.
 */
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (result: CaseSourceTimelineV1 | null, error: string | null, status = 200) =>
	json({
		timeline: result?.timeline ?? null,
		laneTitles: result?.laneTitles ?? {},
		excludedEvidenceIds: result?.excludedEvidenceIds ?? [],
		truncated: result?.truncated ?? false,
		error,
	}, { status, headers });

const revision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const anchor = z.object({ laneId: z.string().min(1).max(128), eventId: z.string().uuid(), edge: z.enum(['start', 'end']) }).strict();
const previewSchema = z.object({
	proposals: z.array(z.object({
		proposalId: z.string().uuid(),
		from: anchor,
		to: anchor,
		fromSourceRevision: revision,
		toSourceRevision: revision,
		statedOffsetMs: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).nullable(),
		matchUncertaintyMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
		rationale: z.string().trim().min(1).max(1_000),
	}).strict()).min(1).max(50),
}).strict();

async function access(caseId: string, locals: App.Locals) {
	const userId = Number(locals.user?.id);
	if (!Number.isSafeInteger(userId) || userId <= 0) return { refusal: reply(null, 'Unauthorized', 401), userId: 0 };
	if (!isUuid(caseId)) return { refusal: reply(null, 'Invalid case ID', 400), userId };
	if (!await getAuthorizedCase(caseId, userId)) return { refusal: reply(null, 'Case not found', 404), userId };
	return { refusal: null, userId };
}

export const GET: RequestHandler = async ({ params, locals }) => {
	try {
		const { refusal } = await access(params.id, locals);
		return refusal ?? reply(await loadCaseSourceTimelineV1(params.id), null);
	} catch (err) {
		console.error('[source-timeline] load failed:', err instanceof Error ? err.message : 'unknown error');
		return reply(null, 'Source timeline unavailable');
	}
};

export const POST: RequestHandler = async ({ params, locals, request }) => {
	const { refusal, userId } = await access(params.id, locals);
	if (refusal) return refusal;
	const parsed = previewSchema.safeParse(await request.json().catch(() => null));
	if (parsed.success === false) return reply(null, 'Invalid offset preview', 400);
	try {
		return reply(await loadCaseSourceTimelineV1(
			params.id,
			parsed.data.proposals.map((proposal) => ({ ...proposal, proposedBy: userId })) as Parameters<typeof loadCaseSourceTimelineV1>[1],
		), null);
	} catch (err) {
		// The timeline contract rejects anchors that are not in the current lanes.
		if (err instanceof z.ZodError) return reply(null, 'The chosen events do not match the current sources', 409);
		throw err;
	}
};
