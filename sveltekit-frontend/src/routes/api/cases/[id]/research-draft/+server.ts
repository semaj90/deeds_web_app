/**
 * POST /api/cases/{id}/research-draft
 * Labelled authorities plus, when a qualified source exists, a cited draft for attorney review.
 * Stateless: nothing is saved. Reviewer decisions have no storage owner yet.
 */
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { pool } from '$lib/server/db/client.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { observeServedChatModelIdV1 } from '$lib/server/ai/llama-server-model-resolver.js';
import { proposeReconstructionJsonV1 } from '$lib/server/reconstruction/propose-reconstruction-json-v1.js';
import { rankAuthoritiesV1 } from '$lib/server/reconstruction/case-reasoning/authority-ranking-v1.js';
import { CASE_RESEARCH_NOTICE_V1, generateCaseResearchDraftV1 } from '$lib/server/reconstruction/case-reasoning/case-research-draft-v1.js';
import {
	CASE_AUTHORITY_RETRIEVAL_REVISION_V1,
	loadCaseAuthorityCandidatesV1,
} from '$lib/server/reconstruction/case-reasoning/load-case-authority-candidates-v1.js';

const headers = { 'Cache-Control': 'private, no-store' };
const bodySchema = z.object({
	question: z.string().trim().min(1).max(500),
	jurisdiction: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/),
}).strict();
/** The app has no tenant column; case ownership is the only access boundary today. */
const TENANT_ID = 'single-tenant';
const fail = (status: string, code: number) =>
	json({ status, reasons: [], authorities: [], draft: null, notice: CASE_RESEARCH_NOTICE_V1, writesPerformed: false }, { status: code, headers });

export const POST: RequestHandler = async ({ params, locals, request }) => {
	const actorId = Number(locals.user?.id);
	if (!Number.isSafeInteger(actorId) || actorId < 1) return fail('UNAUTHORIZED', 401);
	const caseId = z.uuid().safeParse(params.id);
	if (!caseId.success) return fail('NOT_FOUND', 404);
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success) return fail('INVALID_REQUEST', 400);
	const query = body.data as { question: string; jurisdiction: string };

	const scope = { actorId, tenantId: TENANT_ID, caseId: caseId.data };
	const authorize = async () => Boolean(await getAuthorizedCase(scope.caseId, actorId));
	const matter = {
		applicableJurisdictions: [query.jurisdiction],
		bindingBodyIds: [],
		asOfDate: new Date().toISOString().slice(0, 10),
	};
	try {
		if (!(await authorize())) return fail('NOT_FOUND', 404);
		const retrieved = await loadCaseAuthorityCandidatesV1(pool, scope, query);
		const modelRevision = await observeServedChatModelIdV1();
		const result = await generateCaseResearchDraftV1({
			scope,
			authorize,
			retrieve: async () => retrieved,
			matter,
			retrievalRevision: CASE_AUTHORITY_RETRIEVAL_REVISION_V1,
			// An unreachable model must not hide the labelled authorities, but it can never produce a draft.
			modelRevision: modelRevision ?? 'unobserved',
			propose: (prompt) => {
				if (!modelRevision) throw new Error('MODEL_UNAVAILABLE');
				return proposeReconstructionJsonV1(prompt, 'case-research-draft');
			},
		});
		// Re-checked last: a revoked actor gets no titles, citations or counts.
		if (result.status === 'DENIED' || !(await authorize())) return fail('NOT_FOUND', 404);
		const authorities = rankAuthoritiesV1(retrieved.candidates, matter).ranked.map(
			({ rank, label, reasons, sourceRef, effectiveDate, jurisdictionLevel, citation }) => ({
				rank, label, reasons, sourceRef, effectiveDate, jurisdictionLevel,
				title: citation.documentTitle,
				citation: citation.authority?.citation ?? null,
				quote: citation.quote,
				pageStart: citation.pageStart,
				charStart: citation.charStart,
				charEnd: citation.charStart + citation.quote.length,
				sourceHash: citation.sourceHash,
				documentRevision: citation.documentRevision,
			}),
		);
		return json({
			status: result.status,
			reasons: result.status === 'REJECTED' ? result.errors : result.status === 'NO_RECOMMENDATION' ? [result.reason] : [],
			authorities,
			draft: result.status === 'DRAFT' ? result.draft : null,
			notice: CASE_RESEARCH_NOTICE_V1,
			writesPerformed: false,
		}, { headers });
	} catch {
		return fail('UNAVAILABLE', 503);
	}
};
