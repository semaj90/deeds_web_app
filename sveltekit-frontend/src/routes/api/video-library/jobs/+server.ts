/** Progress of coding-video jobs, newest first. */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listCodingVideoJobsV1 } from '$lib/server/video-library/coding-video-jobs-v1.js';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ jobs: [] }, { status: 401 });
	try {
		return json({ jobs: await listCodingVideoJobsV1() });
	} catch (error) {
		console.error('[video-library jobs]', error);
		return json({ jobs: [] });
	}
};
