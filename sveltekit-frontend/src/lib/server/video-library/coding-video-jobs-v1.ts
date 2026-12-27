/**
 * Coding-video jobs: file an upload into the video library, transcribe it, optionally save and
 * read its keyframes, and load the transcript into search.
 *
 * One job runs at a time, so there is one GPU job at a time. Job state is one JSON file per job;
 * there is no database table. The work itself is done by the existing scripts in scripts/atlas.
 * Separate from legal case evidence; every output is a proposal (canonicalAuthority: false).
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

export const CUDA_MIN_FREE_MIB = 2000;
const STEP_NAMES = ['file', 'transcript', 'keyframes', 'search'] as const;
const execFileAsync = promisify(execFile);

export type CodingVideoStepNameV1 = (typeof STEP_NAMES)[number];
export type CodingVideoStepStatusV1 = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface CodingVideoJobV1 {
	schemaVersion: 'atlas.coding-video-job.v1';
	id: string;
	status: 'queued' | 'running' | 'done' | 'failed' | 'interrupted';
	fileName: string;
	videoSha256: string;
	stagedPath: string;
	options: { keyframes: boolean; ocr: boolean };
	relativePath: string | null;
	steps: { name: CodingVideoStepNameV1; status: CodingVideoStepStatusV1; detail: string }[];
	createdAt: string;
	updatedAt: string;
	canonicalAuthority: false;
}

export interface CodingVideoJobDepsV1 {
	runScript(script: string, args: string[]): Promise<string>;
	freeVramMiB(): Promise<number | null>;
}

export function findRepoRootV1(start = process.cwd()): string {
	for (let folder = resolve(start); ; folder = dirname(folder)) {
		if (existsSync(join(folder, 'scripts', 'atlas', 'video_upload_admit_v1.py'))) return folder;
		if (dirname(folder) === folder) throw new Error('VIDEO_SCRIPTS_NOT_FOUND');
	}
}

export function codingVideoPathsV1() {
	const work = process.env.ATLAS_VIDEO_WORK_DIR?.trim() || join(findRepoRootV1(), '.tmp', 'video-catalog');
	return {
		library: process.env.ATLAS_VIDEO_LIBRARY_ROOT?.trim() || 'D:/video-library',
		work,
		jobs: join(work, 'jobs'),
		packets: join(work, 'packets'),
	};
}

/** Screen text is read in its own environment (newer OCR engine) when that environment is there. */
export function scriptPythonV1(script: string): string | undefined {
	if (script === 'video_keyframe_ocr_v1.py') {
		const own = join(homedir(), '.venvs', 'rapidocr-v6', 'Scripts', 'python.exe');
		const ocr = process.env.ATLAS_OCR_PYTHON?.trim() || (existsSync(own) ? own : '');
		if (ocr) return ocr;
	}
	return process.env.ATLAS_PYTHON?.trim() || undefined;
}

const defaultDeps: CodingVideoJobDepsV1 = {
	async runScript(script, args) {
		const repo = findRepoRootV1();
		const python = scriptPythonV1(script);
		try {
			const { stdout } = await execFileAsync(
				python || 'py',
				[...(python ? [] : ['-3.13']), '-X', 'utf8', join(repo, 'scripts', 'atlas', script), ...args],
				{ cwd: repo, maxBuffer: 32 * 1024 * 1024, windowsHide: true }
			);
			return stdout;
		} catch (error) {
			const failed = error as { stdout?: string; stderr?: string; message: string };
			const reported = /"error":\s*"((?:[^"\\]|\\.)*)"/.exec(failed.stdout ?? '')?.[1];
			const lastLine = (failed.stderr ?? '').trim().split(/\r?\n/).at(-1);
			throw new Error(reported || lastLine || failed.message);
		}
	},
	async freeVramMiB() {
		try {
			const { stdout } = await execFileAsync(
				'nvidia-smi',
				['--query-gpu=memory.free', '--format=csv,noheader,nounits'],
				{ timeout: 10_000, windowsHide: true }
			);
			const free = Number(stdout.trim().split(/\r?\n/)[0]);
			return Number.isFinite(free) ? free : null;
		} catch {
			return null;
		}
	},
};

/** Survives dev-server module reloads, so a reload cannot start a second job beside a running one. */
const state = ((globalThis as Record<symbol, unknown>)[Symbol.for('atlas.coding-video-jobs.v1')] ??= {
	tail: Promise.resolve(),
	live: new Set<string>(),
}) as { tail: Promise<unknown>; live: Set<string> };

async function save(job: CodingVideoJobV1): Promise<void> {
	const { jobs } = codingVideoPathsV1();
	await mkdir(jobs, { recursive: true });
	job.updatedAt = new Date().toISOString();
	const partial = join(jobs, `${job.id}.partial`);
	await writeFile(partial, JSON.stringify(job, null, 2), 'utf8');
	await rename(partial, join(jobs, `${job.id}.json`));
}

async function runStep(
	job: CodingVideoJobV1,
	name: CodingVideoStepNameV1,
	work: () => Promise<{ status: 'done' | 'skipped'; detail: string }>
): Promise<boolean> {
	const step = job.steps.find((candidate) => candidate.name === name)!;
	step.status = 'running';
	await save(job);
	try {
		Object.assign(step, await work());
	} catch (error) {
		step.status = 'failed';
		step.detail = (error instanceof Error ? error.message : String(error)).slice(0, 300);
	}
	await save(job);
	return step.status !== 'failed';
}

async function runJob(job: CodingVideoJobV1, deps: CodingVideoJobDepsV1): Promise<void> {
	const paths = codingVideoPathsV1();
	const jobDir = join(paths.jobs, job.id);
	const catalog = join(jobDir, 'catalog.jsonl');
	const stem = job.videoSha256.slice(7, 19);
	const packets = join(paths.packets, `${stem}.packets.jsonl`);
	let hasAudio = false;
	job.status = 'running';

	const filed = await runStep(job, 'file', async () => {
		const stdout = await deps.runScript('video_upload_admit_v1.py', [
			'--staged', job.stagedPath, '--name', job.fileName, '--sha256', job.videoSha256,
			'--root', paths.library, '--job-dir', jobDir,
		]);
		const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!) as {
			relativePath: string; hasAudio: boolean | null; duplicate: boolean;
		};
		job.relativePath = result.relativePath;
		hasAudio = result.hasAudio === true;
		return { status: 'done', detail: `${result.relativePath}${result.duplicate ? ' (already in the library)' : ''}` };
	});

	const transcribed = filed && await runStep(job, 'transcript', async () => {
		if (!hasAudio) return { status: 'skipped', detail: 'no audio track' };
		if (existsSync(packets)) return { status: 'skipped', detail: 'transcript already exists' };
		const free = await deps.freeVramMiB();
		const device = free !== null && free >= CUDA_MIN_FREE_MIB ? 'cuda' : 'cpu';
		await deps.runScript('video_transcript_packet_v1.py', [
			'--root', paths.library, '--catalog', catalog, '--out', paths.packets,
			'--video', job.relativePath!, '--device', device,
		]);
		return { status: 'done', detail: `transcribed on ${device}` };
	});

	if (filed) {
		await runStep(job, 'keyframes', async () => {
			const { keyframes, ocr } = job.options;
			if (!keyframes && !ocr) return { status: 'skipped', detail: 'switched off' };
			const out = join(paths.work, ocr ? 'ocr-rapidocr' : 'keyframes');
			const haveText = !ocr || existsSync(join(out, `${stem}.ocr.jsonl`));
			const haveImages = !keyframes || existsSync(join(out, stem));
			if (haveText && haveImages) return { status: 'skipped', detail: 'already done' };
			await deps.runScript('video_keyframe_ocr_v1.py', [
				'--video', join(paths.library, job.relativePath!), '--out', out,
				...(ocr ? ['--second-pass'] : ['--engine', 'none']),
				...(keyframes ? ['--save-frames'] : []),
			]);
			return { status: 'done', detail: ocr ? (keyframes ? 'frames saved and read' : 'screen text read') : 'frames saved' };
		});
	}

	if (transcribed) {
		await runStep(job, 'search', async () => {
			if (!existsSync(packets) || (await stat(packets)).size === 0) return { status: 'skipped', detail: 'no speech found' };
			const apply = process.env.ATLAS_VIDEO_INDEX_APPLY !== 'false';
			await deps.runScript('video_transcript_index_v1.py', [
				'--packets-dir', paths.packets, '--catalog', catalog, '--video', job.relativePath!,
				'--receipt', join(jobDir, 'index-receipt.json'), '--no-snapshot', ...(apply ? ['--apply'] : []),
			]);
			return { status: 'done', detail: apply ? 'loaded into search' : 'dry run, nothing written' };
		});
	}

	for (const step of job.steps) {
		if (step.status === 'pending') Object.assign(step, { status: 'skipped', detail: 'an earlier step failed' });
	}
	job.status = job.steps.some((step) => step.status === 'failed') ? 'failed' : 'done';
	await save(job);
}

export async function createCodingVideoJobV1(
	input: { stagedPath: string; videoSha256: string; fileName: string; keyframes: boolean; ocr: boolean },
	deps: CodingVideoJobDepsV1 = defaultDeps
): Promise<CodingVideoJobV1> {
	const now = new Date().toISOString();
	const job: CodingVideoJobV1 = {
		schemaVersion: 'atlas.coding-video-job.v1',
		id: randomUUID(),
		status: 'queued',
		fileName: input.fileName,
		videoSha256: input.videoSha256,
		stagedPath: input.stagedPath,
		options: { keyframes: input.keyframes, ocr: input.ocr },
		relativePath: null,
		steps: STEP_NAMES.map((name) => ({ name, status: 'pending', detail: '' })),
		createdAt: now,
		updatedAt: now,
		canonicalAuthority: false,
	};
	state.live.add(job.id);
	await save(job);
	const queued = structuredClone(job);
	state.tail = state.tail
		.then(() => runJob(job, deps))
		.catch((error) => console.error('[coding-video-jobs]', job.id, error))
		.finally(() => state.live.delete(job.id));
	return queued;
}

/** Resolves when every queued job has finished. */
export async function whenCodingVideoJobsIdleV1(): Promise<void> {
	await state.tail;
}

/** Newest first. A job left unfinished by a server restart reads as interrupted. */
export async function listCodingVideoJobsV1(limit = 30): Promise<Omit<CodingVideoJobV1, 'stagedPath'>[]> {
	const { jobs } = codingVideoPathsV1();
	const names = await readdir(jobs).catch(() => [] as string[]);
	const found: CodingVideoJobV1[] = [];
	for (const name of names.filter((candidate) => candidate.endsWith('.json'))) {
		try {
			found.push(JSON.parse(await readFile(join(jobs, name), 'utf8')) as CodingVideoJobV1);
		} catch {
			// a damaged job file must not hide the others
		}
	}
	return found
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
		.slice(0, limit)
		.map(({ stagedPath: _stagedPath, ...job }) =>
			(job.status === 'queued' || job.status === 'running') && !state.live.has(job.id)
				? { ...job, status: 'interrupted' as const }
				: job
		);
}
