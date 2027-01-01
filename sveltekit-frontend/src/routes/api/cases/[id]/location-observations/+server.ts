/**
 * GET/POST /api/cases/{id}/location-observations
 * Case-scoped location observations for the evidence map. GET returns recorded observations with their
 * review state; POST appends one. Photo GPS is re-read from the hash-verified original, never taken from
 * the caller. Nothing here confirms a crime location or predicts anyone's movements.
 */
import { createHash } from 'node:crypto';
import { json } from '@sveltejs/kit';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { caseLocationDecisions, caseLocationObservations } from '$lib/server/db/schema/case-location-observations.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { buildEvidenceReprocessJobV1 } from '$lib/server/evidence/evidence-reprocess-job-v1.js';
import { buildCaseLocationCandidatesV1 } from '$lib/server/analysis/case-location-candidate-pipeline-v1.js';
import { normalizeSha256 } from '$lib/server/features/evidence/evidence-revision-v1.js';
import { getFileFromSeaweed } from '$lib/server/storage/seaweed.js';
import {
	addLocationObservationSchema,
	latestReviewState,
	type MapObservation,
	type ReportType
} from '$lib/investigation/case-location-map-v1.js';

const headers = { 'Cache-Control': 'private, no-store' };
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_BODY = 8 * 1024;
const EMPTY = { observations: [], evidence: [], available: false };
const fail = (error: string, status: number) => json({ error }, { status, headers });
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

async function authorize(params: { id?: string }, userId: unknown) {
	const actorId = Number(userId);
	if (!Number.isSafeInteger(actorId) || actorId < 1) return { status: 401 as const };
	const caseId = z.uuid().safeParse(params.id);
	if (!caseId.success || !(await getAuthorizedCase(caseId.data, actorId))) return { status: 404 as const };
	return { status: 200 as const, actorId, caseId: caseId.data };
}

export const GET: RequestHandler = async ({ params, locals }) => {
	try {
		const auth = await authorize(params, locals.user?.id);
		if (auth.status !== 200) return json(EMPTY, { status: auth.status, headers });
		const [items, rows, decisions] = await Promise.all([
			db
				.select({ id: evidence.id, title: evidence.title, hash: evidence.hash, mimeType: evidence.mimeType, fileType: evidence.fileType })
				.from(evidence)
				.where(and(eq(evidence.caseId, auth.caseId), isNull(evidence.deletedAt)))
				.orderBy(asc(evidence.title))
				.limit(500),
			db
				.select()
				.from(caseLocationObservations)
				.where(eq(caseLocationObservations.caseId, auth.caseId))
				.orderBy(desc(caseLocationObservations.createdAt))
				.limit(500),
			db
				.select()
				.from(caseLocationDecisions)
				.where(eq(caseLocationDecisions.caseId, auth.caseId))
				.orderBy(desc(caseLocationDecisions.decidedAt))
				.limit(2000)
		]);
		type Source = { id: string; title: string; hash: string | null };
		const byId = new Map<string, Source>((items as Source[]).map((e) => [e.id, e]));
		// Observations of deleted evidence are not shown.
		const observations: MapObservation[] = rows.flatMap((row) => {
			const source = byId.get(row.evidenceId);
			if (!source || row.latitude === null || row.longitude === null) return [];
			return [{
				id: row.id,
				evidenceId: row.evidenceId,
				evidenceTitle: source.title,
				kind: row.kind,
				reportType: row.reportType as ReportType,
				latitude: row.latitude,
				longitude: row.longitude,
				mention: row.mention,
				startChar: row.startChar,
				endChar: row.endChar,
				observedAt: row.observedAt?.toISOString() ?? null,
				accuracyM: row.accuracyM,
				sourceRevision: row.sourceRevision,
				stale: normalizeSha256(source.hash) !== row.sourceRevision,
				state: latestReviewState(decisions.filter((d) => d.observationId === row.id))
			}];
		});
		return json({
			observations,
			evidence: items.map((e) => ({
				id: e.id,
				title: e.title,
				sourceRevision: normalizeSha256(e.hash),
				isImage: (e.mimeType ?? e.fileType ?? '').startsWith('image/')
			})),
			available: true
		}, { headers });
	} catch {
		return json(EMPTY, { headers });
	}
};

export const POST: RequestHandler = async ({ params, locals, request }) => {
	try {
		const auth = await authorize(params, locals.user?.id);
		if (auth.status !== 200) return fail(auth.status === 401 ? 'UNAUTHORIZED' : 'NOT_FOUND', auth.status);

		const raw = await request.text();
		if (raw.length > MAX_BODY) return fail('BODY_TOO_LARGE', 413);
		let body: unknown;
		try {
			body = JSON.parse(raw);
		} catch {
			return fail('INVALID_JSON', 400);
		}
		const parsed = addLocationObservationSchema.safeParse(body);
		if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'INVALID_INPUT', 400);
		const input = parsed.data;

		const [source] = await db
			.select({
				hash: evidence.hash, fileUrl: evidence.fileUrl, fileName: evidence.fileName,
				mimeType: evidence.mimeType, fileType: evidence.fileType, text: evidence.extractedText
			})
			.from(evidence)
			.where(and(eq(evidence.id, input.evidenceId), eq(evidence.caseId, auth.caseId), isNull(evidence.deletedAt)))
			.limit(1);
		if (!source) return fail('EVIDENCE_NOT_IN_CASE', 404);
		const revision = normalizeSha256(source.hash);
		if (!revision) return fail('SOURCE_HASH_MISSING', 409);
		if (revision !== input.sourceRevision) return fail('STALE_SOURCE_REVISION', 409);

		const values: typeof caseLocationObservations.$inferInsert = {
			caseId: auth.caseId,
			evidenceId: input.evidenceId,
			kind: input.kind,
			reportType: 'MEDIA_DERIVED',
			sourceRevision: revision,
			producer: 'exifr@7.1.3',
			observationSha256: '',
			createdBy: auth.actorId
		};
		if (input.kind === 'EXIF_GPS') {
			const mimeType = source.mimeType ?? source.fileType ?? '';
			if (!mimeType.startsWith('image/')) return fail('UNSUPPORTED_MEDIA', 422);
			const locator = buildEvidenceReprocessJobV1({
				evidenceId: input.evidenceId, caseId: auth.caseId, fileUrl: source.fileUrl, fileName: source.fileName,
				contentType: mimeType, sourceSha256: revision, uploadedBy: auth.actorId
			}).result;
			const bytes = await getFileFromSeaweed({ bucket: locator.object_bucket, objectKey: locator.objectKey, maximumBytes: MAX_BYTES });
			const result = await buildCaseLocationCandidatesV1({
				caseId: auth.caseId, evidenceId: input.evidenceId, storedSourceSha256: revision.slice(7),
				mimeType, originalBytes: Buffer.from(bytes), textExtractionEnabled: false
			});
			if (result.status === 'SOURCE_HASH_MISMATCH') return fail('SOURCE_HASH_MISMATCH', 409);
			const gps = result.captureLocationCandidate?.coordinates;
			if (!gps) return fail('NO_GPS', 422);
			values.latitude = gps.latitude;
			values.longitude = gps.longitude;
		} else {
			values.reportType = input.reportType;
			values.producer = 'case-user';
			values.latitude = input.latitude;
			values.longitude = input.longitude;
			values.mention = input.mention;
			values.observedAt = input.observedAt ? new Date(input.observedAt) : null;
			values.accuracyM = input.accuracyM ?? null;
			if (input.span) {
				const text = source.text ?? '';
				if (text.slice(input.span.startChar, input.span.endChar) !== input.mention) return fail('SPAN_DOES_NOT_MATCH_TEXT', 422);
				values.startChar = input.span.startChar;
				values.endChar = input.span.endChar;
				values.textSha256 = sha(text);
				values.analysisRevision = `extracted-text:sha256:${values.textSha256}`;
			}
		}
		values.observationSha256 = `sha256:${sha(JSON.stringify([
			auth.caseId, values.evidenceId, values.kind, values.reportType, values.sourceRevision, values.latitude,
			values.longitude, values.mention ?? null, values.observedAt?.toISOString() ?? null,
			values.accuracyM ?? null, values.startChar ?? null, values.endChar ?? null
		]))}`;

		const inserted = await db
			.insert(caseLocationObservations)
			.values(values)
			.onConflictDoNothing()
			.returning({ id: caseLocationObservations.id });
		return json({ id: inserted[0]?.id ?? null, duplicate: inserted.length === 0 }, { status: inserted.length ? 201 : 200, headers });
	} catch {
		return fail('UNAVAILABLE', 503);
	}
};
