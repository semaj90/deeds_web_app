import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { enqueueSpzEncodeJobV1, reopenSpzEncodeJobV1, spzEncodeRequestSchemaV1 } from '$lib/server/analysis/spz-encode-job-v1.js';

const sourceSchema = z.object({
	actorId: z.number().int().positive(),
	caseId: z.uuid().transform((value) => value.toLowerCase()),
	evidenceId: z.uuid().transform((value) => value.toLowerCase()),
});
type SpzSource = { actorId: number; caseId: string; evidenceId: string };
const locatorSchema = z.object({
	jobId: z.uuid().transform((value) => value.toLowerCase()), download: z.literal('1').optional(),
}).strict();
const headers = { 'Cache-Control': 'private, no-store' };
const ENQUEUE_STATUS = {
	ACCEPTED: 202, RIGHTS_DECLARATION_FORBIDDEN: 403, NOT_FOUND: 404, STALE_SOURCE: 409, JOB_CONFLICT: 409, FAILED: 409, UNSUPPORTED_MEDIA: 415, RIGHTS_BLOCKED: 422,
} as const;

export const POST: RequestHandler = async ({ params, locals, request }) => {
	if (!locals.user?.id) return json({ status: 'UNAUTHORIZED' }, { status: 401, headers });
	const source = sourceSchema.safeParse({ actorId: Number(locals.user.id), caseId: params.id, evidenceId: params.evidenceId });
	const payload = spzEncodeRequestSchemaV1.safeParse(await request.json().catch(() => null));
	if (!source.success || !payload.success) return json({ status: 'INVALID_REQUEST' }, { status: 400, headers });
	try {
		const result = await enqueueSpzEncodeJobV1(source.data as SpzSource, payload.data);
		return json(result, { status: ENQUEUE_STATUS[result.status], headers });
	} catch {
		return json({ status: 'UNAVAILABLE' }, { status: 503, headers });
	}
};

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const respond = (status: string, code: number, fields: Record<string, unknown> = {}) =>
		json({ status, jobStatus: null, failureCode: null, manifest: null, manifestSha256: null, ...fields }, { status: code, headers });
	if (!locals.user?.id) return respond('UNAUTHORIZED', 401);
	const source = sourceSchema.safeParse({ actorId: Number(locals.user.id), caseId: params.id, evidenceId: params.evidenceId });
	const locator = locatorSchema.safeParse(Object.fromEntries(url.searchParams));
	if (!source.success || !locator.success) return respond('INVALID_REQUEST', 400);
	const { jobId, download } = locator.data as { jobId: string; download?: '1' };
	try {
		const result = await reopenSpzEncodeJobV1(source.data as SpzSource, jobId, download === '1');
		if (result.status === 'NOT_FOUND') return respond(result.status, 404);
		if (result.status === 'STALE_SOURCE') return respond(result.status, 409);
		if (result.status === 'FAILED') return respond(result.status, 200, { jobStatus: result.jobStatus, failureCode: result.failureCode });
		if (result.status === 'PENDING') return respond(result.status, 200, { jobStatus: result.jobStatus });
		if (result.bytes) {
			return new Response(new Uint8Array(result.bytes), { headers: {
				...headers, 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
				'Content-Disposition': 'attachment; filename="derived-scene.spz"',
				'X-Derived-Representation': result.manifest.representation,
			} });
		}
		return respond(result.status, result.status === 'NOT_STORED' ? 409 : 200, {
			jobStatus: 'completed', manifest: result.manifest, manifestSha256: result.manifestSha256,
		});
	} catch {
		return respond('UNAVAILABLE', 503);
	}
};
