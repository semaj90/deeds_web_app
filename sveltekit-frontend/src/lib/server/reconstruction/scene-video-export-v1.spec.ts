// @vitest-environment node
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawn }));

import {
	buildSceneVideoReceiptV1,
	encodeSceneFramesV1,
	muxSceneAudioV1,
	mp4VideoFrameCountV1,
	readSceneFrameBytesV1,
	resolveSceneGradeWorkerPathV1,
	SCENE_VIDEO_MAX_BYTES_V1,
	SCENE_VIDEO_MAX_FRAMES_V1,
	sceneVideoLimitsV1
} from './scene-video-export-v1.js';

const LABEL = 'Demonstrative reconstruction - not original footage';
const WORKER = resolve(__dirname, '../../../../../services/scene-export-worker/worker.mjs');
const GRADE = { saturation: 1, brightness: 0, contrast: 1 };

// SOI, then a start-of-frame marker saying 64x32, then EOI.
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x00, 0x20, 0x00, 0x40, 0x01, 0xff, 0xd9]);

const isWorker = (args: string[]) => args[0].endsWith('worker.mjs');

/** Fake processes: ffmpeg writes its output file; a middle stage passes bytes through. */
function fakeSpawn(workerExit = 0) {
	spawn.mockImplementation((_command: string, args: string[]) => {
		const child = Object.assign(new EventEmitter(), {
			stdin: new PassThrough(),
			stdout: new PassThrough(),
			stderr: new PassThrough(),
			kill: () => {}
		});
		const failing = isWorker(args) && workerExit !== 0;
		const output = args.at(-1)!;
		child.stdin.on('data', (chunk) => {
			if (!failing && (isWorker(args) || output === 'pipe:1')) child.stdout.write(chunk);
		});
		child.stdin.on('end', () => {
			if (output.endsWith('.mp4')) writeFileSync(output, 'mp4');
			if (failing) child.stderr.write('NO_ADAPTER');
			child.stdout.end();
			setImmediate(() => child.emit('close', failing ? workerExit : 0));
		});
		return child;
	});
}

const stageArgs = () => spawn.mock.calls.map((call) => call[1] as string[]);

describe('encodeSceneFramesV1', () => {
	beforeEach(() => {
		spawn.mockReset();
		fakeSpawn();
	});

	it('rejects frames that are not JPEG before starting a process', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
		await expect(encodeSceneFramesV1({ frames: png, fps: 30 })).rejects.toThrow('SCENE_VIDEO_NOT_JPEG');
		await expect(encodeSceneFramesV1({ frames: new Uint8Array(0), fps: 30 })).rejects.toThrow('SCENE_VIDEO_NOT_JPEG');
		expect(spawn).not.toHaveBeenCalled();
	});

	it('rejects input over the size cap before starting a process', async () => {
		const frames = new Uint8Array(SCENE_VIDEO_MAX_BYTES_V1 + 1);
		frames.set([0xff, 0xd8]);
		await expect(encodeSceneFramesV1({ frames, fps: 30 })).rejects.toThrow('SCENE_VIDEO_TOO_LARGE');
		expect(spawn).not.toHaveBeenCalled();
	});

	it('puts the demonstrative label in the ffmpeg filter', async () => {
		await expect(encodeSceneFramesV1({ frames: jpeg, fps: 30 })).resolves.toEqual(Buffer.from('mp4'));
		const [args] = stageArgs();
		expect(args[args.indexOf('-vf') + 1]).toContain(`text='${LABEL}'`);
	});

	it('draws the label in the stage after the grade worker', async () => {
		await encodeSceneFramesV1({ frames: jpeg, fps: 30, grade: GRADE });
		const stages = stageArgs();
		expect(stages).toHaveLength(3);
		expect(stages[1][0]).toBe(WORKER);
		expect(stages[0].join(' ')).not.toContain(LABEL);
		expect(stages[2][stages[2].indexOf('-vf') + 1]).toContain(`text='${LABEL}'`);
	});

	it('fails when the grade worker is missing', async () => {
		const workerPath = join(tmpdir(), 'no-such-scene-worker.mjs');
		await expect(encodeSceneFramesV1({ frames: jpeg, fps: 30, grade: GRADE, workerPath })).rejects.toThrow(
			'SCENE_GRADE_WORKER_MISSING'
		);
		expect(spawn).not.toHaveBeenCalled();
	});

	it('fails when the grade worker exits with an error', async () => {
		fakeSpawn(1);
		await expect(encodeSceneFramesV1({ frames: jpeg, fps: 30, grade: GRADE })).rejects.toThrow(
			'SCENE_GRADE_FAILED: exited 1: NO_ADAPTER'
		);
	});
});

describe('resolveSceneGradeWorkerPathV1', () => {
	it('does not depend on the working directory', () => {
		const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmpdir());
		try {
			expect(resolveSceneGradeWorkerPathV1()).toBe(WORKER);
		} finally {
			cwd.mockRestore();
		}
	});

	it('finds the worker from a build output inside the repo', () => {
		const chunk = pathToFileURL(resolve(__dirname, '../../../../build/server/chunks/x.js')).href;
		expect(resolveSceneGradeWorkerPathV1(chunk)).toBe(WORKER);
	});
});

const FFMPEG = process.env.FFMPEG_PATH || 'C:/Users/james/.stacher/ffmpeg.exe';

describe.skipIf(!existsSync(FFMPEG))('export receipt on a real MP4', () => {
	it('records digests, the encoded frame count and an unverified client hash', () => {
		const dir = mkdtempSync(join(tmpdir(), 'scene-receipt-spec-'));
		try {
			const output = join(dir, 'a.mp4');
			execFileSync(FFMPEG, [
				'-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x32:r=30', '-f', 'lavfi', '-i', 'sine',
				'-frames:v', '7', '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', '-movflags', '+faststart', output
			]);
			const video = readFileSync(output);
			const receipt = buildSceneVideoReceiptV1({ frames: jpeg, video, fps: 30, clientManifestSha256: 'a'.repeat(64) });
			expect(receipt).toEqual({
				schema: 'scene-video-export-receipt.v1',
				inputFramesSha256: `sha256:${createHash('sha256').update(jpeg).digest('hex')}`,
				mp4Sha256: `sha256:${createHash('sha256').update(video).digest('hex')}`,
				fps: 30,
				frameCount: 7,
				grade: null,
				audio: [],
				serverEncodeMs: null,
				clientAsserted: { manifestSha256: 'a'.repeat(64), renderReport: null, verified: false }
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('refuses bytes without a video sample table', () => {
		expect(() => mp4VideoFrameCountV1(Buffer.from('mp4'))).toThrow('SCENE_VIDEO_RECEIPT_FAILED');
	});
});

describe('readSceneFrameBytesV1', () => {
	const stream = (chunks: number, size: number, onCancel = () => {}) => {
		let sent = 0;
		return new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent++ < chunks) controller.enqueue(new Uint8Array(size));
				else controller.close();
			},
			cancel: onCancel
		});
	};

	it('joins the chunks up to the cap', async () => {
		await expect(readSceneFrameBytesV1(stream(2, 4), 8)).resolves.toHaveLength(8);
	});

	it('stops reading once the received bytes pass the cap', async () => {
		const cancelled = vi.fn();
		await expect(readSceneFrameBytesV1(stream(1000, 4, cancelled), 8)).rejects.toThrow('SCENE_VIDEO_TOO_LARGE');
		expect(cancelled).toHaveBeenCalled();
	});
});

describe('sceneVideoLimitsV1', () => {
	it('keeps the 8 s caps and scales them to 20 s', () => {
		expect(sceneVideoLimitsV1()).toEqual({ maxBytes: SCENE_VIDEO_MAX_BYTES_V1, timeoutMs: 120_000 });
		expect(sceneVideoLimitsV1(20000)).toEqual({ maxBytes: 600 * 256 * 1024, timeoutMs: 300_000 });
		expect(SCENE_VIDEO_MAX_FRAMES_V1).toBe(600);
		expect(() => sceneVideoLimitsV1(60000)).toThrow('SCENE_VIDEO_BAD_DURATION');
	});
});

/** Real child processes whose PIDs we can check after an abort. */
type RealChild = import('node:child_process').ChildProcess;

async function realSpawnRecording(children: RealChild[], controller: AbortController) {
	const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
	let scheduled = false;
	spawn.mockImplementation((command: string, args: string[], options: object) => {
		const child = actual.spawn(command, args, options as never);
		children.push(child);
		// Abort on the next loop turn: every stage is spawned and running, none can have exited yet.
		if (!scheduled) {
			scheduled = true;
			setImmediate(() => controller.abort());
		}
		return child;
	});
}

const tempEntries = (prefix: string) => readdirSync(tmpdir()).filter((name) => name.startsWith(prefix));
const exited = (child: RealChild) => child.exitCode !== null || child.signalCode !== null;

describe.skipIf(!existsSync(FFMPEG))('abort on real FFmpeg and grade worker processes', () => {
	beforeEach(() => {
		spawn.mockReset();
	});

	it('returns SCENE_VIDEO_ABORTED without starting any process when already aborted', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(encodeSceneFramesV1({ frames: jpeg, fps: 30, signal: controller.signal })).rejects.toThrow(
			'SCENE_VIDEO_ABORTED'
		);
		expect(spawn).not.toHaveBeenCalled();
	});

	it('kills the FFmpeg and grade worker children and removes temp files on abort mid-encode', async () => {
		// Real JPEG frames, so the decoder runs and the grade stage is alive when the abort lands.
		const frames = execFileSync(
			FFMPEG,
			['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=30:d=2', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
			{ maxBuffer: 64 * 1024 * 1024 }
		);
		const before = tempEntries('scene-video-');
		const controller = new AbortController();
		const children: RealChild[] = [];
		await realSpawnRecording(children, controller);

		await expect(
			encodeSceneFramesV1({
				frames: new Uint8Array(frames),
				fps: 30,
				ffmpegPath: FFMPEG,
				grade: GRADE,
				workerPath: WORKER,
				signal: controller.signal
			})
		).rejects.toThrow('SCENE_VIDEO_ABORTED');

		expect(children).toHaveLength(3); // decode, grade worker, encode
		expect(children.every(exited)).toBe(true);
		expect(tempEntries('scene-video-').filter((name) => !before.includes(name))).toEqual([]);
	}, 60_000);

	it('kills the mux FFmpeg and removes its temp directory on abort', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'scene-video-abort-fixture-'));
		try {
			const video = join(dir, 'v.mp4');
			const tone = join(dir, 't.wav');
			execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x32:r=30:d=2', '-c:v', 'mpeg4', video]);
			execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', tone]);
			const before = tempEntries('scene-audio-');
			const controller = new AbortController();
			const children: RealChild[] = [];
			await realSpawnRecording(children, controller);
			const wav = readFileSync(tone);
			const sha256 = `sha256:${createHash('sha256').update(wav).digest('hex')}`;

			await expect(
				muxSceneAudioV1({
					video: readFileSync(video),
					fps: 30,
					ffmpegPath: FFMPEG,
					signal: controller.signal,
					audio: [
						{
							track: { ref: 'tone.wav', sha256, inMs: 0, outMs: 500, offsetMs: 0, gain: 1, fadeInMs: 0, fadeOutMs: 0 },
							data: wav,
							format: 'wav'
						}
					]
				})
			).rejects.toThrow('SCENE_VIDEO_ABORTED');

			expect(children).toHaveLength(1);
			expect(exited(children[0])).toBe(true);
			expect(tempEntries('scene-audio-').filter((name) => !before.includes(name))).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);
});
