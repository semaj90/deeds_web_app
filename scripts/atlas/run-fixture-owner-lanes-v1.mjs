#!/usr/bin/env node
/**
 * Run existing Parent Atlas owner regression suites in bounded parallel lanes.
 *
 * This maps the 13 synthetic FX acceptance specifications to current owners; it
 * does not consume them as tasks, create training data, call live services, or
 * promote fixture results. Each lane runs its existing focused suites in order;
 * independent lanes run concurrently in separate child processes.
 */
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { spawn } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FRONTEND = path.join(ROOT, 'sveltekit-frontend');
const VITEST = path.join(FRONTEND, 'node_modules', 'vitest', 'vitest.mjs');
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_CAPTURE_CHARS = 16_000;

const lanes = [
	{
		id: 'FX-01-04',
		name: 'task-search-and-batch-planning',
		jobs: [
			{
			runtime: 'vitest',
				files: [
					'src/lib/server/atlas/retrieval/agentic-patch-recommendation-pipeline-v1.spec.ts',
					'src/lib/server/atlas/agentic/kmeans-batch-cohort-planner-v1.spec.ts',
					'src/lib/server/atlas/agentic/batch-task-e2e-orchestrator-v1.spec.ts',
					'src/routes/api/admin/atlas/batch-error-fix/batch-error-fix.spec.ts',
				],
			},
		],
		limits: ['No canonical task lookup or dispatch', 'KMeans is a grouping hint only'],
	},
	{
		id: 'FX-05-07',
		name: 'source-readback-ace-and-simba',
		jobs: [
			{
			runtime: 'vitest',
				files: [
					'src/lib/server/atlas/context/task-evidence-brief-v1.spec.ts',
					'src/lib/server/atlas/graph/context-manifest-v2.spec.ts',
					'src/lib/server/atlas/execution/live-source-fetch-port-v1.spec.ts',
				],
			},
			{ runtime: 'python', files: ['python/tests/test_gepa_frozen_corpus_adapter_v1.py'] },
		],
		limits: [
			'Fixture tokenizer coverage is not proof of the selected model tokenizer',
			'Offline SIMBA tests do not establish recommendation quality',
		],
	},
	{
		id: 'FX-08-10',
		name: 'learning-and-reward-refusal',
		jobs: [
			{
				runtime: 'python',
				files: [
					'python/tests/test_task_prefill_ace_qlora_packet_v1.py',
					'python/tests/test_mcts_grpo_array_queue_v1.py',
				],
			},
		],
		limits: [
			'No DPO/PPO training is run',
			'Unknown outcomes are not converted to negative rewards',
			'Existing GRPO/QLoRA contract tests do not prove DPO/PPO readiness',
		],
	},
	{
		id: 'FX-11',
		name: 'video-keyframe-seam',
		jobs: [
			{
				runtime: 'vitest',
				files: [
					'src/lib/server/features/evidence/video/__tests__/adaptive-keyframe-selector-v1.spec.ts',
					'src/lib/server/features/evidence/video/__tests__/durable-video-analysis-v1.spec.ts',
				],
			},
		],
		limits: [
			'Unit fixtures only; no real media or case-authorized video is opened',
			'Video evidence stays outside engineering training',
		],
	},
	{
		id: 'FX-12-13',
		name: 'graph-proposals-and-low-rank-retrieval',
		jobs: [
			{
				runtime: 'python',
				files: [
					'python/tests/test_oak_hypergraph_rag_pipeline_v1.py',
					'python/tests/test_lowrank_tile_projection_v1.py',
				],
			},
			{
				runtime: 'vitest',
				files: [
					'src/lib/server/atlas/agentic/contracts/agentic-hypergraph-expansion-v1.spec.ts',
					'src/lib/server/atlas/tournament/retrieval-tournament-evaluator-v1.spec.ts',
				],
			},
		],
		limits: [
			'Graph and low-rank results remain proposal-only',
			'No current admitted graph or judged retrieval corpus is implied',
		],
	},
];

function parseArgs(argv) {
	const result = { workers: Math.min(2, cpus().length || 1), timeoutMs: DEFAULT_TIMEOUT_MS, planOnly: false, out: null };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--plan-only') result.planOnly = true;
		else if (arg === '--workers') result.workers = Number(argv[++i]);
		else if (arg === '--timeout-ms') result.timeoutMs = Number(argv[++i]);
		else if (arg === '--out') result.out = argv[++i];
		else throw new Error(`UNKNOWN_ARGUMENT:${arg}`);
	}
	if (!Number.isSafeInteger(result.workers) || result.workers < 1 || result.workers > 8) {
		throw new Error('WORKERS_MUST_BE_INTEGER_1_TO_8');
	}
	if (!Number.isSafeInteger(result.timeoutMs) || result.timeoutMs < 1000) {
		throw new Error('TIMEOUT_MS_MUST_BE_AT_LEAST_1000');
	}
	return result;
}

async function checkInputs() {
	const required = [
		VITEST,
		...lanes.flatMap((lane) => lane.jobs.flatMap((job) => job.files.map((file) =>
			job.runtime === 'vitest' ? path.join(FRONTEND, file) : path.join(ROOT, file),
		))),
	];
	for (const filename of new Set(required)) {
		try {
			if (!(await stat(filename)).isFile()) throw new Error(`NOT_A_FILE:${filename}`);
		} catch {
			throw new Error(`REQUIRED_OWNER_SUITE_MISSING:${path.relative(ROOT, filename)}`);
		}
	}
}

function commandFor(job) {
	if (job.runtime === 'vitest') {
		return {
			command: process.execPath,
			args: [VITEST, 'run', '--pool=threads', '--maxWorkers=1', '--minWorkers=1', ...job.files],
			cwd: FRONTEND,
		};
	}
	const py = process.env.ATLAS_FIXTURE_PYTHON;
	return {
		command: py || (process.platform === 'win32' ? 'py' : 'python3'),
		args: [...(!py && process.platform === 'win32' ? ['-3.13'] : []), '-m', 'pytest', '-q', ...job.files],
		cwd: ROOT,
		env: { PYTHONPATH: [path.join(ROOT, 'python'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) },
	};
}

function runCommand(spec, timeoutMs) {
	return new Promise((resolve) => {
		const started = Date.now();
		let output = '';
		let spawnError = null;
		let timedOut = false;
		const child = spawn(spec.command, spec.args, {
			cwd: spec.cwd,
			env: { ...process.env, ...spec.env },
			stdio: ['ignore', 'pipe', 'pipe'],
			shell: false,
			windowsHide: true,
		});
		const append = (chunk) => {
			output = (output + chunk.toString('utf8')).slice(-MAX_CAPTURE_CHARS);
		};
		child.stdout.on('data', append);
		child.stderr.on('data', append);
		child.once('error', (error) => { spawnError = error.message; });
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, timeoutMs);
		child.once('close', (code, signal) => {
			clearTimeout(timer);
			resolve({
				status: timedOut ? 'TIMED_OUT' : code === 0 ? 'PASSED' : 'FAILED',
				exitCode: code,
				signal,
				spawnError,
				durationMs: Date.now() - started,
				outputTail: output,
			});
		});
	});
}

async function runLane(lane, timeoutMs) {
	const jobs = [];
	for (const job of lane.jobs) {
		const spec = commandFor(job);
		const result = await runCommand(spec, timeoutMs);
		jobs.push({ runtime: job.runtime, files: job.files, ...result });
	}
	return {
		id: lane.id,
		name: lane.name,
		status: jobs.every((job) => job.status === 'PASSED') ? 'PASSED' : 'FAILED',
		jobs,
		limits: lane.limits,
	};
}

async function runPool(items, workers, fn) {
	const results = new Array(items.length);
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
		while (true) {
			const index = next++;
			if (index >= items.length) return;
			results[index] = await fn(items[index]);
		}
	}));
	return results;
}

async function writeReceipt(receipt, outputPath) {
	const absolute = path.resolve(ROOT, outputPath);
	const scratchRoot = path.resolve(ROOT, '.tmp', 'atlas') + path.sep;
	if (!absolute.startsWith(scratchRoot)) {
		throw new Error('OUTPUT_MUST_STAY_UNDER_.tmp/atlas');
	}
	try {
		await stat(absolute);
		throw new Error(`REFUSE_OVERWRITE:${path.relative(ROOT, absolute)}`);
	} catch (error) {
		if (error?.message?.startsWith('REFUSE_OVERWRITE:')) throw error;
	}
	await mkdir(path.dirname(absolute), { recursive: true });
	const body = `${JSON.stringify(receipt, null, 2)}\n`;
	await writeFile(absolute, body, { flag: 'wx' });
	return { path: path.relative(ROOT, absolute), sha256: `sha256:${createHash('sha256').update(body).digest('hex')}` };
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const plan = {
		schema: 'atlas.fixture-owner-lane-plan.v1',
		mode: 'OFFLINE_OWNER_REGRESSION_SUITES_ONLY',
		workers: options.workers,
		parallelism: 'bounded child-process lanes; one Vitest worker per lane',
		lanes: lanes.map(({ id, name, jobs, limits }) => ({ id, name, jobs, limits })),
		fixtureSpecsConsumed: false,
		canonicalAuthority: false,
		dispatchAuthorized: false,
		writesPerformed: false,
		gpuExecuted: false,
		modelTraining: false,
		colabUploaded: false,
	};
	if (options.planOnly) {
		process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
		return;
	}
	await checkInputs();
	const startedAt = new Date().toISOString();
	const results = await runPool(lanes, options.workers, (lane) => runLane(lane, options.timeoutMs));
	const receipt = {
		schema: 'atlas.fixture-owner-lane-run-receipt.v1',
		startedAt,
		finishedAt: new Date().toISOString(),
		mode: plan.mode,
		status: results.every((lane) => lane.status === 'PASSED') ? 'OWNER_REGRESSION_SUITES_PASSED' : 'OWNER_REGRESSION_SUITES_FAILED',
		workers: options.workers,
		results,
		fixtureSpecsConsumed: false,
		canonicalAuthority: false,
		dispatchAuthorized: false,
		writesPerformed: false,
		gpuExecuted: false,
		modelTraining: false,
		colabUploaded: false,
		knownCoverageGaps: [
			'The 13 FX descriptions are acceptance specifications; this runner maps existing owner regression suites but does not consume a fixture JSONL.',
			'No current-model tokenizer, DPO/PPO training, real-media, live authorized retrieval, GPU, or independent production execution receipt is established.',
			'Passing these suites is not OpenSpec task completion or production readiness.',
		],
	};
	const defaultPath = path.join('.tmp', 'atlas', 'fixture-owner-lanes-v1', `receipt-${new Date().toISOString().replaceAll(':', '').replaceAll('.', '-')}.json`);
	const saved = await writeReceipt(receipt, options.out ?? defaultPath);
	process.stdout.write(`${JSON.stringify({ ...saved, status: receipt.status, lanes: results.map(({ id, status }) => ({ id, status })) }, null, 2)}\n`);
	if (receipt.status !== 'OWNER_REGRESSION_SUITES_PASSED') process.exitCode = 1;
}

main().catch((error) => {
	process.stderr.write(`${error?.stack ?? error}\n`);
	process.exitCode = 1;
});
