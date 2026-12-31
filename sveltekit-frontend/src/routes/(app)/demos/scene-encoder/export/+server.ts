import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { ENV } from '$lib/server/env.server.js';
import { ENCODER_FPS_V1 } from '$lib/reconstruction/scene-encoder-keyframes-v1.js';
import { encodeSceneFramesV1, SCENE_VIDEO_MAX_BYTES_V1 } from '$lib/server/reconstruction/scene-video-export-v1.js';
import type { RequestHandler } from './$types';

const gradeSchema = z
	.object({
		saturation: z.coerce.number().min(0).max(2),
		brightness: z.coerce.number().min(-0.5).max(0.5),
		contrast: z.coerce.number().min(0).max(2)
	})
	.strict();

/**
 * Body: concatenated JPEG frames. Reply: an MP4 of the synthetic scene.
 * A colour grade is applied only when saturation, brightness and contrast are in the query.
 */
export const POST: RequestHandler = async ({ request, locals, url }) => {
	if (!locals.user) throw error(401, 'Sign in to export a video');
	if (request.headers.get('content-type') !== 'application/octet-stream') throw error(415, 'Expected JPEG frames');
	const declared = Number(request.headers.get('content-length') ?? 0);
	if (declared > SCENE_VIDEO_MAX_BYTES_V1) throw error(413, 'Too many frame bytes');
	const grade = url.searchParams.size ? gradeSchema.safeParse(Object.fromEntries(url.searchParams)) : undefined;
	if (grade && !grade.success) throw error(400, 'Invalid colour grade');
	try {
		const video = await encodeSceneFramesV1({
			frames: new Uint8Array(await request.arrayBuffer()),
			fps: ENCODER_FPS_V1,
			ffmpegPath: ENV.FFMPEG_PATH,
			grade: grade?.data
		});
		return new Response(new Uint8Array(video), { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } });
	} catch (cause) {
		const message = cause instanceof Error ? cause.message : String(cause);
		console.error('[scene-encoder/export]', message);
		return json({ error: message.split(':')[0] }, { status: message.startsWith('SCENE_VIDEO_NOT_JPEG') ? 400 : 500 });
	}
};
