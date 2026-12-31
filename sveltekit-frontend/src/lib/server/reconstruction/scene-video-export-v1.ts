/**
 * Joins browser-rendered JPEG frames of a synthetic scene into an H.264 MP4 with NVENC.
 * The demonstrative label is burned in here, so a client cannot leave it out.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCENE_VIDEO_MAX_BYTES_V1 = 80 * 1024 * 1024;
export const SCENE_VIDEO_MAX_FRAMES_V1 = 600;
const LABEL = 'Demonstrative reconstruction - not original footage';

function labelFilter(): string {
	const font = process.platform === 'win32' ? `fontfile='C\\:/Windows/Fonts/arial.ttf':` : '';
	return `drawtext=${font}text='${LABEL}':x=16:y=16:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=8`;
}

export type SceneColourGradeV1 = { saturation: number; brightness: number; contrast: number };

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

/** Runs the commands as one stdin-to-stdout pipeline. Any failing stage fails the whole run. */
function runPipeline(
	stages: { command: string; args: string[]; failure: string }[],
	input: Uint8Array,
	timeoutMs: number
): Promise<void> {
	return new Promise((resolve, reject) => {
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
		const timer = setTimeout(() => fail(new Error('SCENE_VIDEO_ENCODE_FAILED: timed out')), timeoutMs);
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
}): Promise<Buffer> {
	const { frames, fps } = input;
	if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('SCENE_VIDEO_BAD_FPS');
	if (frames.byteLength < 4 || frames[0] !== 0xff || frames[1] !== 0xd8) throw new Error('SCENE_VIDEO_NOT_JPEG');
	if (frames.byteLength > SCENE_VIDEO_MAX_BYTES_V1) throw new Error('SCENE_VIDEO_TOO_LARGE');

	const ffmpeg = input.ffmpegPath || 'ffmpeg';
	const quiet = ['-hide_banner', '-loglevel', 'error', '-y'];
	const jpegInput = ['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0'];
	const limit = ['-frames:v', String(SCENE_VIDEO_MAX_FRAMES_V1)];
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
		await runPipeline(stages, frames, input.timeoutMs ?? 120_000);
		return await readFile(output);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
