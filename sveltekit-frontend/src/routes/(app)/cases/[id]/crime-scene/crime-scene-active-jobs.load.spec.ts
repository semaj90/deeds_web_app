// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mocked-DB spec for the crime-scene load: the live-connection list is capped at 8 jobs,
// while the total active count must cover every queued/running job in this case.

const state = vi.hoisted(() => ({
	jobs: [] as Array<Record<string, unknown>>,
	total: 0,
	wheres: [] as unknown[],
	limits: [] as number[],
}));

vi.mock('$lib/server/db/client.js', async () => {
	const { analysisJobs } = await import('$lib/server/db/schema-postgres.js');
	function query(selection: Record<string, unknown> | undefined) {
		let table: unknown = null;
		let limitArg: number | undefined;
		const result = () => {
			if (table !== analysisJobs) return [];
			if (selection && 'count' in selection) return [{ count: state.total }];
			const rows = limitArg === undefined ? state.jobs : state.jobs.slice(0, limitArg);
			return rows;
		};
		const builder: Record<string, unknown> = {
			from(t: unknown) { table = t; return builder; },
			innerJoin() { return builder; },
			where(clause: unknown) {
				if (table === analysisJobs) state.wheres.push(clause);
				return builder;
			},
			orderBy() { return builder; },
			limit(n: number) {
				if (table === analysisJobs) state.limits.push(n);
				limitArg = n;
				return builder;
			},
			then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
				return Promise.resolve(result()).then(resolve, reject);
			},
		};
		return builder;
	}
	return { db: { select: (selection?: Record<string, unknown>) => query(selection) } };
});

vi.mock('$lib/server/env.server.js', () => ({
	ENV: { SCENE_PERSISTENCE_ENABLED: false, SCENE_GENERATION_JOBS_ENABLED: false },
}));
vi.mock('$lib/server/investigation/investigation-v1.js', () => ({
	listInvestigation: vi.fn(async () => null),
	listSummaryExports: vi.fn(async () => []),
}));
vi.mock('$lib/server/scene-document-revisions-v1.js', () => ({
	listLatestSceneDocumentSourceProjectionsV1: vi.fn(async () => ({ scenes: [], unavailableRevisionCount: 0 })),
	readSavedImageStorybookChapterV1: vi.fn(async () => null),
	readSavedStorybookChapterV1: vi.fn(async () => null),
}));
vi.mock('$lib/server/evidence-source-revision-v1.js', () => ({
	formatEvidenceSourceRevisionV1: vi.fn(() => 'sha256:' + 'a'.repeat(64)),
}));
vi.mock('$lib/server/features/evidence/video/video-storybook-coverage-v1.js', () => ({
	buildVideoStorybookCoverageV1: vi.fn(() => null),
}));

import { load } from './+page.server.js';

const CASE_ID = '11111111-1111-4111-8111-111111111111';

function activeJobs(n: number) {
	return Array.from({ length: n }, (_, i) => ({
		jobId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
		evidenceId: `22222222-2222-4222-8222-${String(i + 1).padStart(12, '0')}`,
		jobType: 'upload_pipeline',
		status: i % 2 === 0 ? 'queued' : 'running',
		progress: '0',
	}));
}

function callLoad() {
	return load({
		params: { id: CASE_ID },
		parent: async () => ({ caseData: { title: 'Case', caseNumber: 'C-1', metadata: {} } }),
		url: new URL(`https://example.test/cases/${CASE_ID}/crime-scene`),
	} as unknown as Parameters<typeof load>[0]) as Promise<Record<string, unknown>>;
}

describe('crime-scene load: active evidence jobs', () => {
	beforeEach(() => {
		state.jobs = [];
		state.total = 0;
		state.wheres = [];
		state.limits = [];
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it('returns at most 8 live jobs but the full active count when more than 8 are active', async () => {
		state.jobs = activeJobs(12);
		state.total = 12;

		const data = await callLoad();

		expect(state.limits).toContain(8);
		expect(data.evidenceProcessingJobs).toHaveLength(8);
		expect(data.activeEvidenceJobCount).toBe(12);
		expect(data.loadError).toBeNull();
	});

	it('uses the same case-scoped filter for the live list and the total count', async () => {
		state.jobs = activeJobs(9);
		state.total = 9;

		await callLoad();

		expect(state.wheres).toHaveLength(2);
		expect(state.wheres[1]).toEqual(state.wheres[0]);
	});

	it('reports a zero count when no jobs are active', async () => {
		const data = await callLoad();

		expect(data.evidenceProcessingJobs).toEqual([]);
		expect(data.activeEvidenceJobCount).toBe(0);
	});

	it('returns a stable zero count on the degraded path', async () => {
		const { db } = await import('$lib/server/db/client.js');
		const original = db.select;
		(db as { select: unknown }).select = () => {
			throw new Error('db down');
		};
		try {
			const data = await callLoad();
			expect(data.loadError).toBe('Crime-scene data is temporarily unavailable.');
			expect(data.evidenceProcessingJobs).toEqual([]);
			expect(data.activeEvidenceJobCount).toBe(0);
		} finally {
			(db as { select: unknown }).select = original;
		}
	});
});
