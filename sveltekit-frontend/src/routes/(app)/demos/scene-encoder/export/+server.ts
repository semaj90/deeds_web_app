import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { ENV } from '$lib/server/env.server.js';
import {
	ENCODER_DURATION_MS_V1,
	ENCODER_FPS_V1,
	encoderFrameCountV1,
	isEncoderDurationV1,
	isEncoderFpsV1
} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';
import { parseSceneRenderReportV1 } from '$lib/reconstruction/scene-render-report-v1.js';
import {
	buildSceneVideoReceiptV1,
	encodeSceneFramesV1,
	muxSceneAudioV1,
	readSceneFrameBytesV1,
	sceneVideoLimitsV1,
	verifySceneAudioV1
} from '$lib/server/reconstruction/scene-video-export-v1.js';
import {
	SCENE_AUDIO_MAX_TOTAL_BYTES_V1,
	SCENE_AUDIO_MAX_TRACKS_V1,
	sceneAudioTrackSchemaV1
} from '$lib/reconstruction/scene-audio-track-v1.js';
import type { RequestHandler } from './$types';

const gradeSchema = z
	.object({
		saturation: z.coerce.number().min(0).max(2),
		brightness: z.coerce.number().min(-0.5).max(0.5),
		contrast: z.coerce.number().min(0).max(2)
	})
	.strict();

const durationSchema = z.coerce.number().refine(isEncoderDurationV1).default(ENCODER_DURATION_MS_V1);

const fpsSchema = z.coerce.number().refine(isEncoderFpsV1).default(ENCODER_FPS_V1);

const manifestHashSchema = z.string().regex(/^[0-9a-f]{64}$/).optional();

const tracksSchema = z.array(sceneAudioTrackSchemaV1).min(1).max(SCENE_AUDIO_MAX_TRACKS_V1);
/** Room beside the frames for audio, the track JSON and multipart boundaries. */
const MULTIPART_EXTRA_BYTES = SCENE_AUDIO_MAX_TOTAL_BYTES_V1 + 1024 * 1024;

/** The capped body is read first, so parsing never buffers more than the cap. */
async function readMultipart(body: Uint8Array, contentType: string) {
	const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } })
		.formData()
		.catch(() => { throw new Error('SCENE_AUDIO_BAD_FORM'); });
	const frames = form.get('frames');
	const json = form.get('tracks');
	const files = form.getAll('audio');
	if (!(frames instanceof Blob) || typeof json !== 'string' || !files.every((f) => f instanceof Blob)) {
		throw new Error('SCENE_AUDIO_BAD_FORM');
	}
	let value: unknown;
	try { value = JSON.parse(json); } catch { throw new Error('SCENE_AUDIO_BAD_TRACKS'); }
	const tracks = tracksSchema.safeParse(value);
	if (!tracks.success) throw new Error('SCENE_AUDIO_BAD_TRACKS');
	const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
	return {
		frames: await bytes(frames),
		audio: verifySceneAudioV1(tracks.data, await Promise.all((files as Blob[]).map(bytes)))
	};
}

function statusFor(code: string): number {
	if (code === 'SCENE_VIDEO_TOO_LARGE' || code === 'SCENE_AUDIO_TOO_LARGE') return 413;
	if (code === 'SCENE_AUDIO_UNSUPPORTED') return 415;
	if (code === 'SCENE_VIDEO_ABORTED') return 499;
	if (code === 'SCENE_AUDIO_MUX_FAILED') return 422;
	if (code === 'SCENE_VIDEO_FRAME_COUNT') return 400;
	if (code === 'SCENE_VIDEO_NOT_JPEG' || code.startsWith('SCENE_AUDIO_')) return 400;
	return 500;
}

/** JSON for a header: header values must be ASCII, and a track `ref` may not be. */
const headerJson = (value: unknown) =>
	JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * Body: concatenated JPEG frames (`application/octet-stream`), or multipart with `frames`,
 * `tracks` (JSON array) and one `audio` file per track, in track order. Reply: an MP4 of the synthetic scene, with its
 * receipt as JSON in `X-Scene-Export-Receipt`. A client may send its manifest
 * digest in `X-Scene-Manifest-Sha256`; the receipt marks it client-asserted.
 * A colour grade is applied only when saturation, brightness and contrast are in the query.
 * With `durationMs` the MP4 must hold exactly duration x fps frames. `X-Scene-Render-Report` is an
 * optional bounded client report, echoed under the receipt's `clientAsserted`.
 * A clip over 8 s must say so with `durationMs` (8000 to 20000, whole seconds) in the query,
 * which raises the upload cap and encode timeout. `fps` (15, 24 or 30) defaults to 30.
 * A client that disconnects mid-export aborts the request: FFmpeg and grade workers are killed,
 * temp files are removed, and the reply is 499 `SCENE_VIDEO_ABORTED`.
 */
export const POST: RequestHandler = async ({ request, locals, url }) => {
	if (!locals.user) throw error(401, 'Sign in to export a video');
	const contentType = request.headers.get('content-type') ?? '';
	const multipart = contentType.startsWith('multipart/form-data;');
	if (!multipart && contentType !== 'application/octet-stream') throw error(415, 'Expected JPEG frames');
	const query = new URLSearchParams(url.searchParams);
	const expectedFrames = query.has('durationMs');
	const duration = durationSchema.safeParse(query.get('durationMs') ?? undefined);
	if (!duration.success) throw error(400, 'Invalid duration');
	query.delete('durationMs');
	const rate = fpsSchema.safeParse(query.get('fps') ?? undefined);
	if (!rate.success) throw error(400, 'Invalid frame rate');
	query.delete('fps');
	const fps = rate.data;
	const limits = sceneVideoLimitsV1(duration.data, fps);
	const maxBytes = limits.maxBytes + (multipart ? MULTIPART_EXTRA_BYTES : 0);
	const declared = Number(request.headers.get('content-length') ?? 0);
	if (declared > maxBytes) throw error(413, 'Upload too large');
	const grade = query.size ? gradeSchema.safeParse(Object.fromEntries(query)) : undefined;
	if (grade && !grade.success) throw error(400, 'Invalid colour grade');
	const manifestHash = manifestHashSchema.safeParse(request.headers.get('x-scene-manifest-sha256') ?? undefined);
	if (!manifestHash.success) throw error(400, 'Invalid manifest hash');
	const report = parseSceneRenderReportV1(request.headers.get('x-scene-render-report'));
	if (report === false) throw error(400, 'Invalid render report');
	try {
		const body = await readSceneFrameBytesV1(request.body, maxBytes);
		const { frames, audio } = multipart ? await readMultipart(body, contentType) : { frames: body, audio: [] };
		const started = performance.now();
		let video = await encodeSceneFramesV1({
			frames,
			fps,
			ffmpegPath: ENV.FFMPEG_PATH,
			grade: grade?.data,
			durationMs: duration.data,
			expectedFrames: expectedFrames ? encoderFrameCountV1(duration.data, fps) : undefined,
			signal: request.signal
		});
		if (audio.length) {
			video = await muxSceneAudioV1({
				video, fps, audio, ffmpegPath: ENV.FFMPEG_PATH, timeoutMs: limits.timeoutMs, signal: request.signal
			});
		}
		const receipt = buildSceneVideoReceiptV1({
			frames,
			video,
			fps,
			grade: grade?.data,
			clientManifestSha256: manifestHash.data,
			renderReport: report ?? undefined,
			serverEncodeMs: Math.round(performance.now() - started),
			audio
		});
		return new Response(new Uint8Array(video), {
			headers: {
				'Content-Type': 'video/mp4',
				'Cache-Control': 'no-store',
				'X-Scene-Export-Receipt': headerJson(receipt)
			}
		});
	} catch (cause) {
		const message = cause instanceof Error ? cause.message : String(cause);
		if (request.signal.aborted) return json({ error: 'SCENE_VIDEO_ABORTED' }, { status: 499 });
		console.error('[scene-encoder/export]', message);
		const code = message.split(':')[0];
		return json({ error: code }, { status: statusFor(code) });
	}
};
