/**
 * GET /api/cases/{id}/evidence/{evidenceId}/location-candidates[?text=1]
 * Reads GPS from the hash-verified original image and, on request, place names from its stored text.
 * Every result is an unreviewed candidate. Nothing is saved and no crime location is confirmed.
 */
import { createHash } from 'node:crypto';
import { json } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { buildEvidenceReprocessJobV1 } from '$lib/server/evidence/evidence-reprocess-job-v1.js';
import { buildCaseLocationCandidatesV1 } from '$lib/server/analysis/case-location-candidate-pipeline-v1.js';
import { normalizeSha256 } from '$lib/server/features/evidence/evidence-revision-v1.js';
import { getFileFromSeaweed } from '$lib/server/storage/seaweed.js';

const headers = { 'Cache-Control': 'private, no-store' };
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_TEXT = 10_000;
const empty = {
	sourceRevision: null, captureLocationCandidate: null, textMentionCandidates: [],
	confirmedCrimeLocation: null, confirmationRequired: true, writesPerformed: false,
};
const fail = (status: string, code: number) => json({ status, ...empty }, { status: code, headers });

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const actorId = Number(locals.user?.id);
	if (!Number.isSafeInteger(actorId) || actorId < 1) return fail('UNAUTHORIZED', 401);
	const caseId = z.uuid().safeParse(params.id);
	const evidenceId = z.uuid().safeParse(params.evidenceId);
	if (!caseId.success || !evidenceId.success) return fail('NOT_FOUND', 404);
	try {
		if (!(await getAuthorizedCase(caseId.data, actorId))) return fail('NOT_FOUND', 404);
		const [row] = await db
			.select({
				hash: evidence.hash, fileUrl: evidence.fileUrl, fileName: evidence.fileName,
				mimeType: evidence.mimeType, fileType: evidence.fileType, text: evidence.extractedText,
			})
			.from(evidence)
			.where(and(eq(evidence.id, evidenceId.data), eq(evidence.caseId, caseId.data), isNull(evidence.deletedAt)))
			.limit(1);
		if (!row) return fail('NOT_FOUND', 404);
		const mimeType = row.mimeType ?? row.fileType ?? '';
		if (!mimeType.startsWith('image/')) return fail('UNSUPPORTED_MEDIA', 200);
		const sourceRevision = normalizeSha256(row.hash);
		if (!sourceRevision) return fail('SOURCE_HASH_MISSING', 200);

		const locator = buildEvidenceReprocessJobV1({
			evidenceId: evidenceId.data, caseId: caseId.data, fileUrl: row.fileUrl, fileName: row.fileName,
			contentType: mimeType, sourceSha256: sourceRevision, uploadedBy: actorId,
		}).result;
		const bytes = await getFileFromSeaweed({ bucket: locator.object_bucket, objectKey: locator.objectKey, maximumBytes: MAX_BYTES });
		const text = (row.text ?? '').slice(0, MAX_TEXT);
		const wantsText = url.searchParams.get('text') === '1' && text.trim().length > 0;
		const result = await buildCaseLocationCandidatesV1({
			caseId: caseId.data,
			evidenceId: evidenceId.data,
			storedSourceSha256: sourceRevision.slice(7),
			mimeType,
			originalBytes: Buffer.from(bytes),
			// The stored text has no analysis revision of its own, so its exact bytes identify it.
			...(wantsText ? { ocrText: text, analysisRevision: `extracted-text:sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}` } : {}),
			textExtractionEnabled: wantsText,
		});
		return json({
			...empty,
			status: result.status,
			sourceRevision,
			captureLocationCandidate: result.captureLocationCandidate,
			textMentionCandidates: result.textMentionCandidates,
		}, { headers });
	} catch {
		return fail('UNAVAILABLE', 503);
	}
};
