// @vitest-environment node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** One in-memory analysis_jobs row store. The real worker loop and the real job module run against it. */
type Row = { id: string; evidenceId: string; caseId: string; jobType: string; status: string; result: Record<string, unknown>; error: string | null };
const state = vi.hoisted(() => ({
	jobs: new Map<string, Row>(), evidence: null as Record<string, unknown> | null, objects: new Map<string, Uint8Array>(),
	outages: 0, corruptReadback: false, puts: 0, broker: 0,
	case: { userId: 7 as number | null, assignedAttorney: null as number | null }, roles: new Map<number, string>(),
}));

vi.mock('$lib/server/env.server.js', async (original) => ({
	...await original<object>(), ENV: { SEAWEED_EVIDENCE_BUCKET: 'legal-evidence', SEAWEED_ARTIFACTS_BUCKET: 'artifacts', SCENE_GENERATION_JOBS_ENABLED: false },
}));
/** The evidence query runs the real case filter: its rendered SQL and parameters decide who gets a row and which role. */
vi.mock('$lib/server/db/client.js', () => ({
	pgRows: (value: unknown) => (Array.isArray(value) ? value : (value as { rows?: unknown[] }).rows ?? []),
	db: { select: (fields: Record<string, unknown>) => {
		const render = (condition: unknown) => new PgDialect().sqlToQuery(condition as Parameters<PgDialect['sqlToQuery']>[0]);
		const bound = (condition: unknown, column: string) => {
			const { sql, params } = render(condition);
			const index = new RegExp(`${column} = \\$(\\d+)`).exec(sql)?.[1];
			return index ? params[Number(index) - 1] : undefined;
		};
		let role: string | null = null;
		let member = false;
		const query = {
			from: () => query, innerJoin: () => query,
			leftJoin: (_table: unknown, on: unknown) => { role = state.roles.get(Number(bound(on, '"users"."id"'))) ?? null; return query; },
			where: (condition: unknown) => {
				member = [['"cases"."user_id"', state.case.userId], ['"cases"."assigned_attorney"', state.case.assignedAttorney]]
					.some(([column, value]) => value !== null && bound(condition, String(column)) === value);
				return query;
			},
			limit: async () => {
				if ('status' in fields) return [...state.jobs.values()];
				return state.evidence && member ? [{ ...state.evidence, caseOwnerId: state.case.userId, actorRole: role }] : [];
			},
		};
		return query;
	} },
}));
vi.mock('$lib/server/storage/seaweed.js', () => ({
	getFileFromSeaweed: async ({ bucket, objectKey }: { bucket: string; objectKey: string }) => {
		if (state.outages > 0) { state.outages -= 1; throw Object.assign(new Error('down'), { $metadata: { httpStatusCode: 503 } }); }
		const bytes = state.objects.get(`${bucket}/${objectKey}`);
		if (!bytes) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
		return bucket === 'artifacts' && state.corruptReadback ? new Uint8Array(bytes.length) : bytes;
	},
	putFileToSeaweed: async ({ bucket, objectKey, bytes }: { bucket: string; objectKey: string; bytes: Uint8Array }) => {
		state.puts += 1;
		state.objects.set(`${bucket}/${objectKey}`, bytes);
	},
}));
vi.mock('./analysis-jobs.js', async (original) => ({
	...await original<object>(),
	resetStaleJobs: async () => 0,
	updateAnalysisJob: async () => {},
	enqueueJob: async (job: { reuseId: string; evidenceId: string; caseId: string; jobType: string; result: Record<string, unknown> }) => {
		if (!state.jobs.has(job.reuseId)) state.jobs.set(job.reuseId, { ...job, id: job.reuseId, status: 'queued', error: null });
		return job.reuseId;
	},
	claimBatch: async (jobType: string, limit: number) => [...state.jobs.values()]
		.filter((job) => job.jobType === jobType && job.status === 'queued').slice(0, limit)
		.map((job) => { job.status = 'running'; return { ...job }; }),
	completeAnalysisJob: async (id: string, result: Record<string, unknown>) => { Object.assign(state.jobs.get(id)!, { status: 'completed', result }); },
	failAnalysisJob: async (id: string, error: string) => { Object.assign(state.jobs.get(id)!, { status: 'failed', error }); },
	requeueAnalysisJobV1: async (move: { jobId: string; from: string; attemptCount: number; actorId?: number }) => {
		const job = state.jobs.get(move.jobId);
		if (job?.status !== move.from) return false;
		Object.assign(job, { status: 'queued', error: null, result: { ...job.result, attemptCount: move.attemptCount, ...(move.actorId ? { actorId: move.actorId } : {}) } });
		return true;
	},
}));
vi.mock('pg', async (original) => ({
	...await original<object>(),
	Client: class { on() { return this; } async connect() { throw new Error('no listener in tests'); } async end() {} },
}));
vi.mock('$lib/server/evidence/evidence-multimodal-vector-projection-worker-v1.js', () => ({ projectEvidenceMultimodalVectorOutboxBatchV1: async () => {} }));
vi.mock('$lib/server/vector/qdrant-manager.js', () => ({ qdrant: {} }));
vi.mock('$lib/server/queue/rabbitmq-manager-fixed.js', () => { state.broker += 1; throw new Error('broker offline'); });

import { startWorker, stopWorker } from './worker.js';
import { enqueueSpzEncodeJobV1, executeSpzEncodeJobV1, reopenSpzEncodeJobV1, spzEncodeJobIdV1 } from './spz-encode-job-v1.js';

const bytes = new Uint8Array(readFileSync('src/lib/splat/fixtures/niantic-official-degree0-5pt.spz'));
const sourceRevision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const source = { actorId: 7, caseId: '10000000-0000-4000-8000-000000000001', evidenceId: '20000000-0000-4000-8000-000000000002' };
const rights = { intendedUse: 'PRODUCT' as const, source: { status: 'VERIFIED' as const, reference: 'agreement-1' }, model: null };
const request = { profileId: 'spz-8mib-v1' as const, sourceRevision, rights };
const jobId = spzEncodeJobIdV1({ ...source, ...request });
const originalKey = 'legal-evidence/evidence/case/scene.spz';

/** Run one worker poll and wait for the claimed jobs to settle. */
async function runWorker() {
	stopWorker();
	startWorker();
	await vi.waitFor(() => expect([...state.jobs.values()].some((job) => job.status === 'running')).toBe(false), { timeout: 20_000 });
	await vi.waitFor(() => expect(state.jobs.get(jobId)?.status).not.toBe('running'));
	await new Promise((resolve) => setTimeout(resolve, 100));
}
const artifacts = () => [...state.objects.keys()].filter((key) => key.startsWith('artifacts/'));

beforeEach(() => {
	state.jobs.clear();
	state.objects.clear();
	state.roles.clear();
	Object.assign(state, { outages: 0, corruptReadback: false, puts: 0, broker: 0, case: { userId: 7, assignedAttorney: null } });
	state.evidence = { hash: sourceRevision, fileUrl: 'evidence/case/scene.spz', fileName: 'scene.spz', mime: 'model/x-spz', fileType: null };
	state.objects.set(originalKey, bytes);
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { stopWorker(); vi.restoreAllMocks(); });

describe('SPZ encode job through the analysis worker', () => {
	it('stores one verified derived artifact and leaves the original untouched', async () => {
		await expect(enqueueSpzEncodeJobV1(source, request)).resolves.toMatchObject({ status: 'ACCEPTED', jobId, jobStatus: 'queued' });
		await runWorker();
		expect(state.jobs.get(jobId)?.error).toBeNull();
		const opened = await reopenSpzEncodeJobV1(source, jobId, true);
		expect(opened).toMatchObject({ status: 'READY', manifest: {
			evidentiary: false, representation: 'DERIVED_FROM_CAPTURE', budgetStatus: 'BUDGET_MET', eligibility: 'READY_FOR_REVIEW',
			settings: { thresholdReview: 'UNREVIEWED' }, source: { sha256: sourceRevision }, rights: { declaredBy: 7 },
		} });
		expect(artifacts()).toHaveLength(1);
		expect(state.objects.get(originalKey)).toBe(bytes);
	});

	it('reuses the job and its output on a duplicate request or delivery', async () => {
		state.case.assignedAttorney = 8;
		state.roles.set(8, 'admin');
		await enqueueSpzEncodeJobV1(source, request);
		await runWorker();
		const first = structuredClone(state.jobs.get(jobId)!.result);
		await expect(enqueueSpzEncodeJobV1({ ...source, actorId: 8 }, request)).resolves.toMatchObject({ jobId, jobStatus: 'completed' });
		await expect(executeSpzEncodeJobV1(source.evidenceId, first, jobId)).resolves.toEqual(first);
		await runWorker();
		expect(state.jobs.size).toBe(1);
		expect(state.puts).toBe(1);
	});

	it('retries a storage outage and completes the same job', async () => {
		state.outages = 1;
		await enqueueSpzEncodeJobV1(source, request);
		await runWorker();
		expect(state.jobs.get(jobId)).toMatchObject({ status: 'queued', result: { attemptCount: 2 } });
		await runWorker();
		expect(state.jobs.get(jobId)?.status).toBe('completed');
		expect(artifacts()).toHaveLength(1);
	});

	it('stops after three attempts, then a new request starts again', async () => {
		state.outages = 3;
		await enqueueSpzEncodeJobV1(source, request);
		for (let attempt = 0; attempt < 4; attempt += 1) await runWorker();
		expect(state.outages).toBe(0);
		await expect(reopenSpzEncodeJobV1(source, jobId, false)).resolves.toMatchObject({ status: 'FAILED', failureCode: 'STORAGE_TEMPORARY_FAILURE' });
		await expect(enqueueSpzEncodeJobV1(source, request)).resolves.toMatchObject({ status: 'ACCEPTED', jobStatus: 'queued' });
		await runWorker();
		expect(state.jobs.get(jobId)?.status).toBe('completed');
	});

	it.each([
		['a missing source object', () => state.objects.delete(originalKey), 'SOURCE_MISSING'],
		['source bytes that do not match the recorded hash', () => state.objects.set(originalKey, bytes.slice().fill(0, 40, 41)), 'SOURCE_HASH_MISMATCH'],
		['a source revision that changed after the request', () => { state.evidence!.hash = `sha256:${'b'.repeat(64)}`; }, 'SOURCE_CHANGED'],
		['a stored artifact that fails readback', () => { state.corruptReadback = true; }, 'ENCODE_FAILED'],
	])('fails for good on %s', async (_name, breakIt, failureCode) => {
		await enqueueSpzEncodeJobV1(source, request);
		breakIt();
		await runWorker();
		const failed = state.jobs.get(jobId)!;
		expect(failed).toMatchObject({ status: 'failed', error: expect.stringMatching(new RegExp(`^${failureCode}: `)) });
		if (failureCode === 'SOURCE_CHANGED') return;
		await expect(enqueueSpzEncodeJobV1(source, request)).resolves.toEqual({ status: 'FAILED', jobId, failureCode });
		expect(failed.status).toBe('failed');
	});

	it('blocks unverified rights at the request and again in the worker', async () => {
		const blocked = { ...request, rights: { ...rights, source: { status: 'UNKNOWN' as const, reference: null } } };
		await expect(enqueueSpzEncodeJobV1(source, blocked)).resolves.toEqual({ status: 'RIGHTS_BLOCKED', reasons: ['SOURCE_RIGHTS_UNVERIFIED'] });
		expect(state.jobs.size).toBe(0);
		const id = spzEncodeJobIdV1({ ...source, ...blocked });
		const result = { ...source, ...blocked, procedureId: 'spz.budget.encode.v1' };
		state.jobs.set(id, { id, evidenceId: source.evidenceId, caseId: source.caseId, jobType: 'spz_encode', status: 'running', result, error: null });
		await expect(executeSpzEncodeJobV1(source.evidenceId, result, id)).rejects.toThrow('SPZ_ENCODE_RIGHTS_BLOCKED');
		expect(state.puts).toBe(0);
	});
});

describe('who may declare rights', () => {
	const attorney = { ...source, actorId: 8 };
	const forbidden = { status: 'RIGHTS_DECLARATION_FORBIDDEN' };
	beforeEach(() => { state.case.assignedAttorney = 8; });

	it('lets the case owner declare whatever their role is', async () => {
		state.roles.set(7, 'viewer');
		await expect(enqueueSpzEncodeJobV1(source, request)).resolves.toMatchObject({ status: 'ACCEPTED' });
		expect(state.jobs.get(jobId)?.result).toMatchObject({ actorId: 7 });
	});

	it.each(['admin', 'superadmin'])('lets an attached %s declare', async (role) => {
		state.roles.set(8, role);
		await expect(enqueueSpzEncodeJobV1(attorney, request)).resolves.toMatchObject({ status: 'ACCEPTED' });
		expect(state.jobs.get(jobId)?.result).toMatchObject({ actorId: 8 });
	});

	it.each([undefined, 'prosecutor', 'promotion_gate'])('refuses another case member with role %s and queues nothing', async (role) => {
		if (role) state.roles.set(8, role);
		await expect(enqueueSpzEncodeJobV1(attorney, request)).resolves.toEqual(forbidden);
		await expect(enqueueSpzEncodeJobV1(attorney, { ...request, sourceRevision: `sha256:${'c'.repeat(64)}` })).resolves.toEqual(forbidden);
		expect(state.jobs.size).toBe(0);
	});

	it('hides the case from anyone without access, including an admin who is not attached to it', async () => {
		state.roles.set(9, 'admin');
		for (const actorId of [9, 10]) {
			await expect(enqueueSpzEncodeJobV1({ ...source, actorId }, request)).resolves.toEqual({ status: 'NOT_FOUND' });
			await expect(reopenSpzEncodeJobV1({ ...source, actorId }, jobId, false)).resolves.toEqual({ status: 'NOT_FOUND' });
		}
		expect(state.jobs.size).toBe(0);
	});

	it('still lets another case member read the status and download the result', async () => {
		await enqueueSpzEncodeJobV1(source, request);
		await expect(reopenSpzEncodeJobV1(attorney, jobId, false)).resolves.toMatchObject({ status: 'PENDING', jobStatus: 'queued' });
		await runWorker();
		const opened = await reopenSpzEncodeJobV1(attorney, jobId, true);
		expect(opened).toMatchObject({ status: 'READY', manifest: { rights: { declaredBy: 7 } } });
		expect('bytes' in opened && opened.bytes?.length).toBeGreaterThan(0);
	});

	it('does not let another case member restart a failed job, and records an admin who does', async () => {
		state.outages = 3;
		await enqueueSpzEncodeJobV1(source, request);
		for (let attempt = 0; attempt < 3; attempt += 1) await runWorker();
		const failed = structuredClone(state.jobs.get(jobId)!);
		expect(failed.status).toBe('failed');
		await expect(enqueueSpzEncodeJobV1(attorney, request)).resolves.toEqual(forbidden);
		expect(state.jobs.get(jobId)).toEqual(failed);
		state.roles.set(8, 'admin');
		await expect(enqueueSpzEncodeJobV1(attorney, request)).resolves.toMatchObject({ status: 'ACCEPTED', jobStatus: 'queued' });
		await runWorker();
		await expect(reopenSpzEncodeJobV1(source, jobId, false)).resolves.toMatchObject({ status: 'READY', manifest: { rights: { declaredBy: 8 } } });
	});

	it('rechecks the declarer in the worker, then lets the new owner start the job again', async () => {
		await enqueueSpzEncodeJobV1(source, request);
		state.case = { userId: 8, assignedAttorney: 7 };
		await runWorker();
		await expect(reopenSpzEncodeJobV1(source, jobId, false)).resolves.toMatchObject({ status: 'FAILED', failureCode: 'RIGHTS_DECLARATION_FORBIDDEN' });
		expect(state.puts).toBe(0);
		await expect(enqueueSpzEncodeJobV1(source, request)).resolves.toEqual(forbidden);
		await expect(enqueueSpzEncodeJobV1(attorney, request)).resolves.toMatchObject({ status: 'ACCEPTED', jobStatus: 'queued' });
		await runWorker();
		expect(state.jobs.get(jobId)).toMatchObject({ status: 'completed', result: { manifest: { rights: { declaredBy: 8 } } } });
	});
});

describe('PostgreSQL owns job state', () => {
	it('completes a job without loading the message broker', async () => {
		await enqueueSpzEncodeJobV1(source, request);
		await runWorker();
		expect(state.jobs.get(jobId)?.status).toBe('completed');
		expect(state.broker).toBe(0);
	});

	it('changes job status only in the job owner module', () => {
		const writers: string[] = [];
		const visit = (directory: string) => {
			for (const entry of readdirSync(directory, { withFileTypes: true })) {
				const path = join(directory, entry.name);
				if (entry.isDirectory()) visit(path);
				else if (/\.(ts|js)$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name) &&
					/UPDATE\s+(public\.)?analysis_jobs|\.update\(\s*analysisJobs\s*\)/.test(readFileSync(path, 'utf8'))) {
					writers.push(path.replaceAll('\\', '/'));
				}
			}
		};
		visit('src/lib/server');
		visit('src/routes');
		expect(writers).toEqual(['src/lib/server/analysis/analysis-jobs.ts']);
	}, 60_000);

	it('requeues only a row that is still in the expected state', async () => {
		const { requeueAnalysisJobV1 } = await vi.importActual<typeof import('./analysis-jobs.js')>('./analysis-jobs.js');
		const execute = vi.fn(async (_query: unknown) => ({ rows: [] as unknown[] }));
		await expect(requeueAnalysisJobV1({ jobId, jobType: 'spz_encode', from: 'running', attemptCount: 2 }, { execute })).resolves.toBe(false);
		const query = new PgDialect().sqlToQuery(execute.mock.calls[0][0] as Parameters<PgDialect['sqlToQuery']>[0]);
		expect(query.sql).toMatch(/WHERE id = \$2::uuid AND job_type = \$3 AND status = \$4/);
		expect(query.params).toEqual([2, jobId, 'spz_encode', 'running']);
		await requeueAnalysisJobV1({ jobId, jobType: 'spz_encode', from: 'failed', attemptCount: 1, actorId: 8 }, { execute });
		const restarted = new PgDialect().sqlToQuery(execute.mock.calls[1][0] as Parameters<PgDialect['sqlToQuery']>[0]);
		expect(restarted.sql).toContain("jsonb_build_object('attemptCount', $1::int, 'actorId', $2::int)");
		expect(restarted.params).toEqual([1, 8, jobId, 'spz_encode', 'failed']);
	});
});
