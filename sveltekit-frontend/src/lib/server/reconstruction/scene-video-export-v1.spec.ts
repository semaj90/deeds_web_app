// @vitest-environment node
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawn }));

import {
	encodeSceneFramesV1,
	resolveSceneGradeWorkerPathV1,
	SCENE_VIDEO_MAX_BYTES_V1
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
