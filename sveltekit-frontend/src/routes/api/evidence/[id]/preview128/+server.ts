import type { RequestHandler } from './$types';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { cases, evidence } from '$lib/server/db/schema-postgres.js';
import { ENV } from '$lib/server/env.server.js';
import { formatEvidenceSourceRevisionV1 } from '$lib/server/evidence-source-revision-v1.js';
import { readEvidenceImagePreviewV1 } from '$lib/server/rendering/evidence-image-preview-v1.js';
import { getFileFromSeaweed } from '$lib/server/storage/seaweed.js';
import { isUuid } from '$lib/server/validation.js';

const failure = (error: string, status: number) =>
	Response.json({ success: false, error }, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** 128 px placeholder made at upload. Same access rule as the thumbnail route. */
export const GET: RequestHandler = async ({ params, locals }) => {
	const userId = Number(locals.user?.id);
	if (!Number.isSafeInteger(userId) || userId <= 0) return failure('UNAUTHORIZED', 401);
	const evidenceId = params.id;
	if (!isUuid(evidenceId)) return failure('INVALID_EVIDENCE_ID', 400);

	try {
		const [source] = await db
			.select({ hash: evidence.hash, fileUrl: evidence.fileUrl })
			.from(evidence)
			.leftJoin(cases, eq(evidence.caseId, cases.id))
			.where(
				and(
					eq(evidence.id, evidenceId),
					isNull(evidence.deletedAt),
					or(
						eq(evidence.userId, userId),
						eq(evidence.uploadedBy, userId),
						and(isNotNull(evidence.caseId), or(eq(cases.userId, userId), eq(cases.assignedAttorney, userId)))
					)
				)
			)
			.limit(1);
		if (!source) return failure('EVIDENCE_NOT_FOUND', 404);

		const prefix = `seaweed://${ENV.SEAWEED_EVIDENCE_BUCKET}/`;
		// /api/evidence/upload stores a full locator; the /evidence page action stores the bare object key.
		const originalObjectKey = source.fileUrl?.startsWith(prefix)
			? source.fileUrl.slice(prefix.length)
			: source.fileUrl?.startsWith('evidence/') ? source.fileUrl : null;
		if (!source.hash || !originalObjectKey) return failure('PREVIEW_NOT_FOUND', 404);

		const bytes = await readEvidenceImagePreviewV1({
			evidenceId,
			sourceRevision: formatEvidenceSourceRevisionV1(source.hash),
			originalObjectKey,
			get: (objectKey, maximumBytes) =>
				getFileFromSeaweed({ bucket: ENV.SEAWEED_EVIDENCE_BUCKET, objectKey, maximumBytes })
		});
		if (!bytes) return failure('PREVIEW_NOT_FOUND', 404);
		return new Response(new Uint8Array(bytes), {
			headers: {
				'Content-Type': 'image/png',
				'Content-Length': String(bytes.byteLength),
				'Cache-Control': 'private, no-store',
				'X-Content-Type-Options': 'nosniff',
				'Cross-Origin-Resource-Policy': 'same-origin'
			}
		});
	} catch {
		// Uploads made before previews existed have no object; the viewer just shows the original.
		return failure('PREVIEW_NOT_FOUND', 404);
	}
};
