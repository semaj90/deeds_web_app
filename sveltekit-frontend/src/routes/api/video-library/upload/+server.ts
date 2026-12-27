/**
 * Upload one coding video. The file is the request body, so it is streamed to disk and hashed
 * as it arrives, never held in memory. Separate from legal evidence upload.
 */
import { json } from '@sveltejs/kit';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import {
	LOCAL_VIDEO_VAULT_MAX_BYTES_V1,
	writeLocalVideoVaultStreamV1,
} from '$lib/server/features/evidence/video/local-video-vault-v1.js';
import { codingVideoPathsV1, createCodingVideoJobV1 } from '$lib/server/video-library/coding-video-jobs-v1.js';

const uploadHeaders = z.object({
	fileName: z.string().min(1).max(255).regex(/\.(webm|mkv|mp4|mov|avi|m4v)$/i, 'Not a video file'),
	keyframes: z.enum(['true', 'false']),
	ocr: z.enum(['true', 'false']),
});

const refuse = (status: number, error: string) => json({ ok: false, error }, { status });

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return refuse(401, 'Sign in to upload videos');
	if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/octet-stream') {
		return refuse(415, 'Send the video file as the request body');
	}
	let fileName: string;
	try {
		fileName = decodeURIComponent(request.headers.get('x-video-file-name') ?? '');
	} catch {
		return refuse(400, 'Invalid encoded file name');
	}
	const parsed = uploadHeaders.safeParse({
		fileName,
		keyframes: request.headers.get('x-video-keyframes') ?? 'false',
		ocr: request.headers.get('x-video-ocr') ?? 'false',
	});
	if (!parsed.success) return refuse(400, parsed.error.issues[0]?.message ?? 'Invalid upload');

	const contentLength = Number(request.headers.get('content-length'));
	if (!Number.isSafeInteger(contentLength) || contentLength <= 0 || !request.body) {
		return refuse(411, 'The upload needs its length');
	}
	if (contentLength > LOCAL_VIDEO_VAULT_MAX_BYTES_V1) return refuse(413, 'Videos are limited to 2 GB');

	try {
		const stored = await writeLocalVideoVaultStreamV1({
			root: join(codingVideoPathsV1().library, '_uploads'),
			stream: Readable.fromWeb(request.body as import('node:stream/web').ReadableStream),
			fileName: parsed.data.fileName,
			contentLength,
		});
		const job = await createCodingVideoJobV1({
			stagedPath: stored.path,
			videoSha256: `sha256:${stored.sha256}`,
			fileName: parsed.data.fileName,
			keyframes: parsed.data.keyframes === 'true',
			ocr: parsed.data.ocr === 'true',
		});
		return json({ ok: true, jobId: job.id, videoSha256: job.videoSha256 }, { status: 202 });
	} catch (error) {
		const code = error instanceof Error ? error.message : '';
		if (code === 'VIDEO_VAULT_CAPACITY_PREFLIGHT_FAILED') return refuse(507, 'Not enough free space in the video library');
		if (code === 'VIDEO_VAULT_STREAM_LENGTH_MISMATCH') return refuse(400, 'The upload was cut short');
		if (code === 'VIDEO_VAULT_STREAM_LIMIT_EXCEEDED') return refuse(413, 'The upload is larger than allowed');
		console.error('[video-library upload]', error);
		return refuse(500, 'Upload failed');
	}
};
