/**
 * POST /api/cases/{id}/evidence/{evidenceId}/scene-cells
 * Illustrative scene-cell proposal for one analyzed video frame. Stateless: nothing is saved, and a
 * proposal is never admitted here. Storage and reviewer ownership are still undecided.
 */
import { json } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { observeServedChatModelIdV1 } from '$lib/server/ai/llama-server-model-resolver.js';
import { proposeReconstructionJsonV1 } from '$lib/server/reconstruction/propose-reconstruction-json-v1.js';
import { buildSceneCellRequestV1 } from '$lib/server/reconstruction/scene-rlm/build-scene-cell-request-v1.js';
import { runSceneCellReviewV1 } from '$lib/server/reconstruction/scene-rlm/scene-cell-review-v1.js';

const headers = { 'Cache-Control': 'private, no-store' };
const bodySchema = z.object({ frameIndex: z.number().int().min(0).max(9_999) }).strict();
const fail = (status: string, code: number) => json({ status, receipt: null, writesPerformed: false }, { status: code, headers });

export const POST: RequestHandler = async ({ params, locals, request }) => {
	const actorId = Number(locals.user?.id);
	if (!Number.isSafeInteger(actorId) || actorId < 1) return fail('UNAUTHORIZED', 401);
	const caseId = z.uuid().safeParse(params.id);
	const evidenceId = z.uuid().safeParse(params.evidenceId);
	if (!caseId.success || !evidenceId.success) return fail('NOT_FOUND', 404);
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success) return fail('INVALID_REQUEST', 400);
	const { frameIndex } = body.data;

	/** Re-run after the model call so access or source changes are caught. */
	async function build() {
		if (!(await getAuthorizedCase(caseId.data!, actorId))) return null;
		const [row] = await db
			.select({ hash: evidence.hash, aiAnalysis: evidence.aiAnalysis })
			.from(evidence)
			.where(and(eq(evidence.id, evidenceId.data!), eq(evidence.caseId, caseId.data!), isNull(evidence.deletedAt)))
			.limit(1);
		return row ? buildSceneCellRequestV1({ caseId: caseId.data!, evidenceId: evidenceId.data!, ...row }, frameIndex) : null;
	}

	try {
		const built = await build();
		if (!built) return fail('NOT_FOUND', 404);
		if (built.ok === false) return fail(built.reason, 422);
		const modelRevision = await observeServedChatModelIdV1();
		if (!modelRevision) return fail('MODEL_UNAVAILABLE', 503);
		const { caseId: requestCaseId, evidenceId: requestEvidenceId, sourceRevision, analysisRevision } = built.request;
		const receipt = await runSceneCellReviewV1({
			request: built.request,
			current: { caseId: requestCaseId, evidenceId: requestEvidenceId, sourceRevision, analysisRevision },
			modelRevision,
			propose: (prompt) => proposeReconstructionJsonV1(prompt, 'scene-cell-proposal'),
		});
		const after = await build();
		if (!after) return fail('NOT_FOUND', 404);
		if (after.ok === false || JSON.stringify(after.request) !== JSON.stringify(built.request)) return fail('SOURCE_CHANGED', 409);
		return json({ status: receipt.status, receipt, writesPerformed: false }, { headers });
	} catch {
		return fail('UNAVAILABLE', 503);
	}
};
