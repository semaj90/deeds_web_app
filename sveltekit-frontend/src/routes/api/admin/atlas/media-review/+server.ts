import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { readTaskboardMediaReviewV1 } from '$lib/server/atlas/openspec-board/taskboard-media-review-v1.js';
import { mediaReviewRequestV1Schema } from '$lib/shared/taskboard-media-review-v1.js';

const headers = { 'Cache-Control': 'private, no-store' };

export const POST: RequestHandler = async (event) => {
	requireAdmin(event);
	const parsed = mediaReviewRequestV1Schema.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) return json({ status: 'ERROR', item: null, error: 'Invalid media review selection.' }, { status: 400, headers });
	try {
		const signal = AbortSignal.any([event.request.signal, AbortSignal.timeout(30_000)]);
		const result = await readTaskboardMediaReviewV1(parsed.data, event.fetch, signal);
		return json(result, { status: result.status === 'VERIFIED' ? 200 : 409, headers });
	} catch {
		return json({ status: 'ERROR', item: null, error: 'Could not check the current evidence.' }, { status: 503, headers });
	}
};
