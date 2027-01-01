/**
 * Joins browser-rendered JPEG frames of a synthetic scene into an H.264 MP4 with NVENC.
 * The demonstrative label is burned in here, so a client cannot leave it out.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildSceneAudioFilterArgsV1,
	SCENE_AUDIO_MAX_FILE_BYTES_V1,
	SCENE_AUDIO_MAX_TOTAL_BYTES_V1,
	type SceneAudioTrackV1
} from '$lib/reconstruction/scene-audio-track-v1.js';
import type { SceneRenderReportV1 } from '$lib/reconstruction/scene-render-report-v1.js';
import {
	ENCODER_DURATION_MS_V1,
	ENCODER_FPS_V1,
	ENCODER_MAX_DURATION_MS_V1,
	encoderFrameCountV1,
	isEncoderDurationV1
} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

export const SCENE_VIDEO_MAX_BYTES_V1 = 80 * 1024 * 1024;
/** 20 s at 30 fps. */
export const SCENE_VIDEO_MAX_FRAMES_V1 = encoderFrameCountV1(ENCODER_MAX_DURATION_MS_V1, ENCODER_FPS_V1);
const FRAME_BUDGET_BYTES = 256 * 1024;

/** Caps for one export. 8 s keeps 80 MiB and 120 s; 20 s allows about 150 MiB and 300 s. */
export function sceneVideoLimitsV1(
	durationMs: number = ENCODER_DURATION_MS_V1,
	fps: number = ENCODER_FPS_V1
): { maxBytes: number; timeoutMs: number } {
	if (!isEncoderDurationV1(durationMs)) throw new Error('SCENE_VIDEO_BAD_DURATION');
	const frames = encoderFrameCountV1(durationMs, fps);
	return {
		maxBytes: Math.max(SCENE_VIDEO_MAX_BYTES_V1, frames * FRAME_BUDGET_BYTES),
		timeoutMs: (120_000 * durationMs) / ENCODER_DURATION_MS_V1
	};
}
const LABEL = 'Demonstrative reconstruction - not original footage';

function labelFilter(): string {
	const font = process.platform === 'win32' ? `fontfile='C\\:/Windows/Fonts/arial.ttf':` : '';
	return `drawtext=${font}text='${LABEL}':x=16:y=16:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=8`;
}

export type SceneColourGradeV1 = { saturation: number; brightness: number; contrast: number };

/** Unsigned record of one export. Every field is computed here except `clientAsserted`. */
export type SceneVideoReceiptV1 = {
	schema: 'scene-video-export-receipt.v1';
	inputFramesSha256: string;
	mp4Sha256: string;
	fps: number;
	/** Video samples in the returned MP4, not the number of frames the client sent. */
	frameCount: number;
	grade: SceneColourGradeV1 | null;
	/** Tracks mixed into the MP4. `sha256` and `bytes` were checked against the upload; `ref` is the client's name. */
	audio: SceneAudioReceiptTrackV1[];
	/** Server wall time for encode and audio mux. */
	serverEncodeMs: number | null;
	/** Copied from the request. The server has no manifest or renderer to check it against. */
	clientAsserted: { manifestSha256: string | null; renderReport: SceneRenderReportV1 | null; verified: false };
};

export type SceneAudioFormatV1 = 'wav' | 'mp3' | 'ogg' | 'flac' | 'mov' | 'aac';
export type SceneAudioReceiptTrackV1 = SceneAudioTrackV1 & { format: SceneAudioFormatV1; bytes: number };
export type SceneAudioInputV1 = { track: SceneAudioTrackV1; data: Uint8Array; format: SceneAudioFormatV1 };

/** The FFmpeg demuxer for the file's leading bytes. Anything else, playlists included, is refused. */
export function sniffSceneAudioV1(data: Uint8Array): SceneAudioFormatV1 | null {
	const text = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to));
	if (data.length < 12) return null;
	if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
	if (text(0, 4) === 'OggS') return 'ogg';
	if (text(0, 4) === 'fLaC') return 'flac';
	if (text(4, 8) === 'ftyp') return 'mov';
	if (text(0, 3) === 'ID3') return 'mp3';
	if (data[0] === 0xff && (data[1] & 0xf6) === 0xf0) return 'aac';
	if (data[0] === 0xff && (data[1] & 0xe0) === 0xe0 && (data[1] & 0x06) !== 0) return 'mp3';
	return null;
}

/** Checks each uploaded file against its track. Errors start with a `SCENE_AUDIO_` code. */
export function verifySceneAudioV1(tracks: readonly SceneAudioTrackV1[], files: readonly Uint8Array[]): SceneAudioInputV1[] {
	if (tracks.length !== files.length) throw new Error('SCENE_AUDIO_FILE_COUNT');
	let total = 0;
	return tracks.map((track, i) => {
		const data = files[i];
		total += data.byteLength;
		if (data.byteLength > SCENE_AUDIO_MAX_FILE_BYTES_V1 || total > SCENE_AUDIO_MAX_TOTAL_BYTES_V1) {
			throw new Error('SCENE_AUDIO_TOO_LARGE');
		}
		if (digest(data) !== track.sha256) throw new Error('SCENE_AUDIO_HASH_MISMATCH');
		const format = sniffSceneAudioV1(data);
		if (!format) throw new Error('SCENE_AUDIO_UNSUPPORTED');
		return { track, data, format };
	});
}

/** Error code for a cancelled export. The route maps it to 499. */
export const SCENE_VIDEO_ABORTED_CODE_V1 = 'SCENE_VIDEO_ABORTED';

const abortedError = () => new Error(`${SCENE_VIDEO_ABORTED_CODE_V1}: the request was cancelled`);

/** Adds the mixed tracks to an encoded MP4. The video stream is copied, so the burned-in label stays. */
export async function muxSceneAudioV1(input: {
	video: Buffer;
	fps: number;
	audio: readonly SceneAudioInputV1[];
	ffmpegPath?: string;
	timeoutMs?: number;
	/** Aborting kills FFmpeg and removes the temp directory. */
	signal?: AbortSignal;
}): Promise<Buffer> {
	if (input.signal?.aborted) throw abortedError();
	const durationMs = Math.round((mp4VideoFrameCountV1(input.video) * 1000) / input.fps);
	const filterArgs = buildSceneAudioFilterArgsV1({ tracks: input.audio.map((a) => a.track), durationMs });
	const dir = await mkdtemp(join(tmpdir(), 'scene-audio-'));
	try {
		const videoPath = join(dir, 'video.mp4');
		const output = join(dir, 'scene.mp4');
		await writeFile(videoPath, input.video);
		const audioArgs: string[] = [];
		for (const [i, a] of input.audio.entries()) {
			const path = join(dir, `audio-${i}`); // server-chosen name; nothing from the client
			await writeFile(path, a.data);
			audioArgs.push('-protocol_whitelist', 'file', '-f', a.format, '-i', path);
		}
		const args = [
			'-hide_banner', '-loglevel', 'error', '-y', '-i', videoPath, ...audioArgs, ...filterArgs,
			'-map', '0:v:0', '-c:v', 'copy', '-c:a', 'aac', '-movflags', '+faststart', output
		];
		await runPipeline(
			[{ command: input.ffmpegPath || 'ffmpeg', args, failure: 'SCENE_AUDIO_MUX_FAILED' }],
			new Uint8Array(0),
			input.timeoutMs ?? 120_000,
			input.signal
		);
		return await readFile(output);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const digest = (data: Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

/** Sample count of the first video track (moov > trak > mdia > minf > stbl > stsz). */
export function mp4VideoFrameCountV1(mp4: Buffer): number {
	const boxes = (data: Buffer, type: string): Buffer[] => {
		const found: Buffer[] = [];
		for (let i = 0; i + 8 <= data.length; ) {
			let size = data.readUInt32BE(i);
			let header = 8;
			if (size === 1 && i + 16 <= data.length) {
				size = Number(data.readBigUInt64BE(i + 8));
				header = 16;
			} else if (size === 0) size = data.length - i;
			if (size < header || i + size > data.length) break;
			if (data.toString('latin1', i + 4, i + 8) === type) found.push(data.subarray(i + header, i + size));
			i += size;
		}
		return found;
	};
	for (const trak of boxes(mp4, 'moov').flatMap((moov) => boxes(moov, 'trak'))) {
		const mdia = boxes(trak, 'mdia')[0];
		if (!mdia || boxes(mdia, 'hdlr')[0]?.toString('latin1', 8, 12) !== 'vide') continue;
		const stsz = boxes(boxes(boxes(mdia, 'minf')[0] ?? mdia, 'stbl')[0] ?? mdia, 'stsz')[0];
		if (stsz && stsz.length >= 12) return stsz.readUInt32BE(8);
	}
	throw new Error('SCENE_VIDEO_RECEIPT_FAILED: no video sample table');
}

export function buildSceneVideoReceiptV1(input: {
	frames: Uint8Array;
	video: Buffer;
	fps: number;
	grade?: SceneColourGradeV1;
	clientManifestSha256?: string;
	audio?: readonly SceneAudioInputV1[];
	renderReport?: SceneRenderReportV1;
	serverEncodeMs?: number;
}): SceneVideoReceiptV1 {
	return {
		schema: 'scene-video-export-receipt.v1',
		inputFramesSha256: digest(input.frames),
		mp4Sha256: digest(input.video),
		fps: input.fps,
		frameCount: mp4VideoFrameCountV1(input.video),
		grade: input.grade ?? null,
		audio: (input.audio ?? []).map((a) => ({ ...a.track, format: a.format, bytes: a.data.byteLength })),
		serverEncodeMs: input.serverEncodeMs ?? null,
		clientAsserted: {
			manifestSha256: input.clientManifestSha256 ?? null,
			renderReport: input.renderReport ?? null,
			verified: false
		}
	};
}

/** Reads a request body, stopping as soon as the bytes actually received pass the cap. */
export async function readSceneFrameBytesV1(
	body: ReadableStream<Uint8Array> | null,
	maxBytes: number = SCENE_VIDEO_MAX_BYTES_V1
): Promise<Uint8Array> {
	if (!body) return new Uint8Array(0);
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return Buffer.concat(chunks, total);
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new Error('SCENE_VIDEO_TOO_LARGE');
		}
		chunks.push(value);
	}
}

/**
 * The nearest `services/scene-export-worker/worker.mjs` above this module (source tree or a build
 * inside the repo). The process working directory plays no part.
 */
export function resolveSceneGradeWorkerPathV1(moduleUrl: string = import.meta.url): string {
	for (let dir = dirname(fileURLToPath(moduleUrl)); ; dir = dirname(dir)) {
		const candidate = join(dir, 'services', 'scene-export-worker', 'worker.mjs');
		if (existsSync(candidate) || dirname(dir) === dir) return candidate;
	}
}

/** Frame size from the first JPEG's start-of-frame marker. */
function jpegSize(data: Uint8Array): { width: number; height: number } {
	for (let i = 2; i + 8 < data.length && data[i] === 0xff; ) {
		const marker = data[i + 1];
		if (marker >= 0xc0 && marker <= 0xc2) {
			return { height: (data[i + 5] << 8) | data[i + 6], width: (data[i + 7] << 8) | data[i + 8] };
		}
		i += 2 + ((data[i + 2] << 8) | data[i + 3]);
	}
	throw new Error('SCENE_VIDEO_NOT_JPEG');
}

/**
 * Runs the commands as one stdin-to-stdout pipeline. Any failing stage fails the whole run.
 * An aborted signal or the timeout kills every stage. The promise settles only after every
 * child has closed, so a caller that sees the rejection knows no process is still writing.
 */
function runPipeline(
	stages: { command: string; args: string[]; failure: string }[],
	input: Uint8Array,
	timeoutMs: number,
	signal?: AbortSignal
): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(abortedError());
		const children = stages.map((stage, i) =>
			spawn(stage.command, stage.args, {
				stdio: ['pipe', i === stages.length - 1 ? 'ignore' : 'pipe', 'pipe'],
				windowsHide: true
			})
		);
		let firstError: Error | undefined;
		const piped = children.map(() => 0);
		let open = children.length;
		const fail = (error: Error) => {
			firstError ??= error;
			for (const child of children) child.kill();
		};
		const timer = setTimeout(() => fail(new Error(`${stages[0].failure}: timed out`)), timeoutMs);
		const onAbort = () => fail(abortedError());
		signal?.addEventListener('abort', onAbort, { once: true });
		children.forEach((child, i) => {
			let stderr = '';
			child.stderr!.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
			child.stdin!.on('error', () => {}); // the exit codes carry the failure
			if (i > 0) children[i - 1].stdout!.pipe(child.stdin!);
			child.stdout?.on('data', (chunk) => { piped[i] += chunk.length; });
			child.on('error', (error) => fail(new Error(`${stages[i].failure}: ${error.message}`)));
			child.on('close', (code) => {
				if (code !== 0) fail(new Error(`${stages[i].failure}: exited ${code}: ${stderr.trim()}`));
				if (--open > 0) return;
				clearTimeout(timer);
				signal?.removeEventListener('abort', onAbort);
				// Middle stages map frames one to one, so their output must match what they were given.
				const short = stages.findIndex((_, n) => n > 0 && n < stages.length - 1 && (piped[n] === 0 || piped[n] !== piped[n - 1]));
				if (short !== -1) firstError ??= new Error(`${stages[short].failure}: wrote ${piped[short]} of ${piped[short - 1]} bytes`);
				if (firstError) reject(firstError);
				else resolve();
			});
		});
		children[0].stdin!.end(input);
	});
}

export async function encodeSceneFramesV1(input: {
	frames: Uint8Array;
	fps: number;
	ffmpegPath?: string;
	timeoutMs?: number;
	/** Off when absent. When present, a failing or missing worker fails the export. */
	grade?: SceneColourGradeV1;
	workerPath?: string;
	/** Raises the byte cap and timeout for clips over 8 s. */
	durationMs?: number;
	/** When set, the MP4 must hold exactly this many video frames. */
	expectedFrames?: number;
	/** Aborting kills every FFmpeg and grade worker process and removes the temp directory. */
	signal?: AbortSignal;
}): Promise<Buffer> {
	const { frames, fps } = input;
	const limits = sceneVideoLimitsV1(input.durationMs, fps);
	if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('SCENE_VIDEO_BAD_FPS');
	if (frames.byteLength < 4 || frames[0] !== 0xff || frames[1] !== 0xd8) throw new Error('SCENE_VIDEO_NOT_JPEG');
	if (frames.byteLength > limits.maxBytes) throw new Error('SCENE_VIDEO_TOO_LARGE');
	if (input.signal?.aborted) throw abortedError();

	const ffmpeg = input.ffmpegPath || 'ffmpeg';
	const quiet = ['-hide_banner', '-loglevel', 'error', '-y'];
	const jpegInput = ['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0'];
	const limit = ['-frames:v', String(SCENE_VIDEO_MAX_FRAMES_V1 + 1)];
	const encoder = (output: string, before = '') => [
		'-vf', before + labelFilter(), // applied here, so the label is always drawn after any grade
		'-c:v', 'h264_nvenc', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output
	];

	const workerPath = input.workerPath ?? resolveSceneGradeWorkerPathV1();
	const size = input.grade ? jpegSize(frames) : undefined;
	if (input.grade) {
		await access(workerPath).catch(() => { throw new Error(`SCENE_GRADE_WORKER_MISSING: ${workerPath}`); });
	}

	const dir = await mkdtemp(join(tmpdir(), 'scene-video-'));
	const output = join(dir, 'scene.mp4');
	try {
		const failure = 'SCENE_VIDEO_ENCODE_FAILED';
		const stages = input.grade && size
			? [
				{ command: ffmpeg, failure, args: [...quiet, ...jpegInput, ...limit, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'] },
				{
					command: process.execPath,
					failure: 'SCENE_GRADE_FAILED',
					args: [
						workerPath,
						'--width', String(size.width), '--height', String(size.height),
						// `=` form, so a negative value is not read as another option
						`--saturation=${input.grade.saturation}`,
						`--brightness=${input.grade.brightness}`,
						`--contrast=${input.grade.contrast}`
					]
				},
				{
					command: ffmpeg,
					failure,
					args: [
						...quiet, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size.width}x${size.height}`,
						'-framerate', String(fps), '-i', 'pipe:0',
						// RGB back to full-range BT.601, as the JPEG input of the ungraded export is
						'-color_range', 'pc', '-colorspace', 'bt470bg',
						...encoder(output, 'scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p,')
					]
				}
			]
			: [{ command: ffmpeg, failure, args: [...quiet, ...jpegInput, ...limit, ...encoder(output)] }];
		await runPipeline(stages, frames, input.timeoutMs ?? limits.timeoutMs, input.signal);
		const video = await readFile(output);
		if (input.expectedFrames !== undefined && mp4VideoFrameCountV1(video) !== input.expectedFrames) {
			throw new Error('SCENE_VIDEO_FRAME_COUNT');
		}
		return video;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
