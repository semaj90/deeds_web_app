/** POST a reviewer decision on one observation. Decisions are appended; earlier ones are kept. */
import { json } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { caseLocationDecisions, caseLocationObservations } from '$lib/server/db/schema/case-location-observations.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { normalizeSha256 } from '$lib/server/features/evidence/evidence-revision-v1.js';
import { locationDecisionSchema } from '$lib/investigation/case-location-map-v1.js';

const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => json({ error }, { status, headers });

export const POST: RequestHandler = async ({ params, locals, request }) => {
	const actorId = Number(locals.user?.id);
	if (!Number.isSafeInteger(actorId) || actorId < 1) return fail('UNAUTHORIZED', 401);
	const caseId = z.uuid().safeParse(params.id);
	const observationId = z.uuid().safeParse(params.observationId);
	if (!caseId.success || !observationId.success) return fail('NOT_FOUND', 404);
	try {
		if (!(await getAuthorizedCase(caseId.data, actorId))) return fail('NOT_FOUND', 404);
		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return fail('INVALID_JSON', 400);
		}
		const parsed = locationDecisionSchema.safeParse(body);
		if (!parsed.success) return fail('INVALID_INPUT', 400);

		const [row] = await db
			.select({
				latitude: caseLocationObservations.latitude,
				longitude: caseLocationObservations.longitude,
				sourceRevision: caseLocationObservations.sourceRevision,
				hash: evidence.hash
			})
			.from(caseLocationObservations)
			.innerJoin(evidence, eq(evidence.id, caseLocationObservations.evidenceId))
			.where(and(
				eq(caseLocationObservations.id, observationId.data),
				eq(caseLocationObservations.caseId, caseId.data),
				isNull(evidence.deletedAt)
			))
			.limit(1);
		if (!row) return fail('NOT_FOUND', 404);
		const confirming = parsed.data.decision === 'CONFIRMED';
		if (confirming && normalizeSha256(row.hash) !== row.sourceRevision) return fail('STALE_SOURCE_REVISION', 409);

		await db.insert(caseLocationDecisions).values({
			caseId: caseId.data,
			observationId: observationId.data,
			decision: parsed.data.decision,
			latitude: confirming ? row.latitude : null,
			longitude: confirming ? row.longitude : null,
			reason: parsed.data.reason,
			reviewerId: actorId
		});
		return json({ ok: true }, { status: 201, headers });
	} catch {
		return fail('UNAVAILABLE', 503);
	}
};
