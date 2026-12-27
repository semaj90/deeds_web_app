// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	createCodingVideoJobV1,
	listCodingVideoJobsV1,
	scriptPythonV1,
	whenCodingVideoJobsIdleV1,
	type CodingVideoJobDepsV1,
} from './coding-video-jobs-v1';

const SHA = `sha256:${'ab'.repeat(32)}`;
const input = { stagedPath: 'staged.webm', videoSha256: SHA, fileName: 'Lesson.webm', keyframes: false, ocr: false };
let work: string;

beforeEach(async () => {
	work = await mkdtemp(join(tmpdir(), 'video-jobs-'));
	process.env.ATLAS_VIDEO_WORK_DIR = work;
	process.env.ATLAS_VIDEO_LIBRARY_ROOT = join(work, 'library');
});

afterEach(async () => {
	await whenCodingVideoJobsIdleV1();
	delete process.env.ATLAS_VIDEO_WORK_DIR;
	delete process.env.ATLAS_VIDEO_LIBRARY_ROOT;
	await rm(work, { recursive: true, force: true });
});

/** Stands in for the Python scripts; records each call. */
function scripts(options: { hasAudio?: boolean; free?: number | null; failing?: string } = {}) {
	const calls: { script: string; args: string[] }[] = [];
	const deps: CodingVideoJobDepsV1 = {
		freeVramMiB: async () => (options.free === undefined ? 6000 : options.free),
		async runScript(script, args) {
			calls.push({ script, args });
			if (script === options.failing) throw new Error('boom');
			if (script === 'video_upload_admit_v1.py') {
				return `${JSON.stringify({ relativePath: 'rust/Lesson.webm', hasAudio: options.hasAudio ?? true, duplicate: false })}\n`;
			}
			if (script === 'video_transcript_packet_v1.py') {
				await mkdir(join(work, 'packets'), { recursive: true });
				await writeFile(join(work, 'packets', `${SHA.slice(7, 19)}.packets.jsonl`), '{}\n');
			}
			return '{}';
		},
	};
	return { calls, deps };
}

const statuses = async () => Object.fromEntries((await listCodingVideoJobsV1())[0]!.steps.map((s) => [s.name, s.status]));

describe('coding video jobs', () => {
	it('files, transcribes on the GPU when there is room, and loads into search', async () => {
		const { calls, deps } = scripts();
		await createCodingVideoJobV1(input, deps);
		await whenCodingVideoJobsIdleV1();

		expect(calls.map((c) => c.script)).toEqual([
			'video_upload_admit_v1.py',
			'video_transcript_packet_v1.py',
			'video_transcript_index_v1.py',
		]);
		expect(calls[1]!.args).toContain('cuda');
		expect(calls[2]!.args).toEqual(expect.arrayContaining(['--apply', '--no-snapshot']));
		expect(await statuses()).toEqual({ file: 'done', transcript: 'done', keyframes: 'skipped', search: 'done' });
		expect((await listCodingVideoJobsV1())[0]!.status).toBe('done');
	});

	it('uses the CPU when GPU memory is short or unknown', async () => {
		for (const free of [500, null]) {
			const { calls, deps } = scripts({ free });
			await createCodingVideoJobV1({ ...input, videoSha256: `sha256:${String(free ?? 0).padStart(64, '1')}` }, deps);
			await whenCodingVideoJobsIdleV1();
			expect(calls[1]!.args).toContain('cpu');
		}
	});

	it('reads and saves keyframes only when switched on', async () => {
		const both = scripts();
		await createCodingVideoJobV1({ ...input, keyframes: true, ocr: true }, both.deps);
		await whenCodingVideoJobsIdleV1();
		const read = both.calls.find((c) => c.script === 'video_keyframe_ocr_v1.py')!;
		expect(read.args).toEqual(expect.arrayContaining(['--second-pass', '--save-frames']));

		const framesOnly = scripts();
		await createCodingVideoJobV1({ ...input, keyframes: true }, framesOnly.deps);
		await whenCodingVideoJobsIdleV1();
		const saved = framesOnly.calls.find((c) => c.script === 'video_keyframe_ocr_v1.py')!;
		expect(saved.args).toEqual(expect.arrayContaining(['--engine', 'none', '--save-frames']));
		expect(saved.args).not.toContain('--second-pass');
	});

	it('skips transcript and search for a silent video', async () => {
		const { calls, deps } = scripts({ hasAudio: false });
		await createCodingVideoJobV1(input, deps);
		await whenCodingVideoJobsIdleV1();
		expect(calls).toHaveLength(1);
		expect(await statuses()).toEqual({ file: 'done', transcript: 'skipped', keyframes: 'skipped', search: 'skipped' });
	});

	it('reports a failed step and does not load a missing transcript', async () => {
		const { calls, deps } = scripts({ failing: 'video_transcript_packet_v1.py' });
		await createCodingVideoJobV1({ ...input, ocr: true }, deps);
		await whenCodingVideoJobsIdleV1();
		expect(calls.map((c) => c.script)).not.toContain('video_transcript_index_v1.py');
		expect(await statuses()).toEqual({ file: 'done', transcript: 'failed', keyframes: 'done', search: 'skipped' });
		expect((await listCodingVideoJobsV1())[0]!.status).toBe('failed');
	});

	it('runs one job at a time', async () => {
		let running = 0;
		let most = 0;
		const { deps } = scripts();
		const counted: CodingVideoJobDepsV1 = {
			...deps,
			async runScript(script, args) {
				most = Math.max(most, ++running);
				await new Promise((done) => setTimeout(done, 5));
				running -= 1;
				return deps.runScript(script, args);
			},
		};
		await Promise.all([createCodingVideoJobV1(input, counted), createCodingVideoJobV1(input, counted)]);
		await whenCodingVideoJobsIdleV1();
		expect(most).toBe(1);
	});

	it('shows a job left by a restart as interrupted and keeps the staged path private', async () => {
		await mkdir(join(work, 'jobs'), { recursive: true });
		await writeFile(join(work, 'jobs', 'old.json'), JSON.stringify({ id: 'old', status: 'running', createdAt: '2026-01-01', stagedPath: 'D:/x', steps: [] }));
		const [job] = await listCodingVideoJobsV1();
		expect(job!.status).toBe('interrupted');
		expect(job).not.toHaveProperty('stagedPath');
		expect(await readFile(join(work, 'jobs', 'old.json'), 'utf8')).toContain('"running"');
	});
});

describe('which Python runs a step', () => {
	afterEach(() => {
		delete process.env.ATLAS_OCR_PYTHON;
		delete process.env.ATLAS_PYTHON;
	});

	it('gives only the screen-text step its own environment', () => {
		process.env.ATLAS_PYTHON = 'main-python';
		process.env.ATLAS_OCR_PYTHON = 'ocr-python';
		expect(scriptPythonV1('video_keyframe_ocr_v1.py')).toBe('ocr-python');
		expect(scriptPythonV1('video_transcript_packet_v1.py')).toBe('main-python');
	});
});
