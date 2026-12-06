import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbMocks = vi.hoisted(() => {
	const limit = vi.fn();
	const orderBy = vi.fn(() => ({ limit }));
	const where = vi.fn((_condition?: unknown) => ({ orderBy }));
	const from = vi.fn(() => ({ where }));
	const select = vi.fn(() => ({ from }));
	return { limit, orderBy, where, from, select };
});

vi.mock('$lib/server/db/client.js', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, db: { select: dbMocks.select } };
});

import { executeACPTool, getACPToolSchema, toolSupportsDryRun } from './ACPToolRegistry.js';
import { requiredAcpToolPermission } from './acp-tool-permissions.js';

const row = {
	proposalId: 'p-1',
	taskId: 'task-1',
	candidateId: 'c-1',
	actionId: 'AST_EXPAND',
	title: 'Expand AST',
	rationale: 'r',
	rank: 1,
	relativeScoreShare: '0.7500',
	confidence: null,
	workspaceRevision: 'sha256:' + 'b'.repeat(64),
	sourceRevision: 'sha256:' + 'a'.repeat(64),
	evidenceRefs: ['src/x.ts'],
	requiredTools: [],
	prerequisites: [],
	status: 'PROPOSAL_ONLY',
	executionAllowed: false,
	qualification: 'ADVISORY',
	contextManifestChecksum: null,
	rankerRevision: 'ranker-v1',
	threadId: null,
	turnId: null,
	runId: null,
	receiptRef: null,
	createdAt: new Date('2026-12-06T00:00:00.000Z'),
};

describe('contextual_proposals:list ACP tool', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		dbMocks.limit.mockResolvedValue([row]);
	});

	it('is registered, dry-run capable, and proposal-tier (never search-tier)', () => {
		expect(getACPToolSchema('contextual_proposals:list')?.name).toBe('contextual_proposals:list');
		expect(toolSupportsDryRun('contextual_proposals:list')).toBe(true);
		expect(requiredAcpToolPermission('contextual_proposals:list')).toBe('code:propose');
	});

	it('plans a read in dry-run mode without touching the database', async () => {
		const result = await executeACPTool('contextual_proposals:list', { limit: 5 }, { dryRun: true });
		expect(result.success).toBe(true);
		expect(result.kind).toBe('plan');
		expect(dbMocks.select).not.toHaveBeenCalled();
	});

	it('returns proposal-only rows with null confidence, no execution, and no writes', async () => {
		const result = await executeACPTool('contextual_proposals:list', { limit: 5 });
		expect(result.success).toBe(true);
		const data = result.data as Record<string, any>;
		expect(data).toMatchObject({
			schema: 'atlas.contextual-proposals-list.v1',
			count: 1,
			advisoryOnly: true,
			canonicalAuthority: false,
			writesPerformed: false,
		});
		expect(data.proposals[0]).toMatchObject({
			proposalId: 'p-1',
			relativeScoreShare: 0.75,
			confidence: null,
			status: 'PROPOSAL_ONLY',
			executionAllowed: false,
			qualification: 'ADVISORY',
			contextManifestChecksum: null,
			rankerRevision: 'ranker-v1',
			createdAt: '2026-12-06T00:00:00.000Z',
		});
		expect(dbMocks.limit).toHaveBeenCalledWith(5);
	});

	it('clamps the limit to 50 and defaults to 10', async () => {
		await executeACPTool('contextual_proposals:list', { limit: 9999 });
		expect(dbMocks.limit).toHaveBeenLastCalledWith(50);
		await executeACPTool('contextual_proposals:list', {});
		expect(dbMocks.limit).toHaveBeenLastCalledWith(10);
	});

	it('applies the task filter only when one is given', async () => {
		await executeACPTool('contextual_proposals:list', {});
		expect(dbMocks.where).toHaveBeenLastCalledWith(undefined);
		await executeACPTool('contextual_proposals:list', { task_id: 'task-1' });
		expect(dbMocks.where.mock.calls.at(-1)?.[0]).toBeDefined();
	});

	it('reports a failed read instead of throwing', async () => {
		dbMocks.limit.mockRejectedValue(new Error('relation does not exist'));
		const result = await executeACPTool('contextual_proposals:list', {});
		expect(result.success).toBe(false);
		expect(String(result.error)).toContain('contextual_proposals read failed');
	});
});

describe('contextual_proposals:from_workboard ACP tool', () => {
	it('is registered, dry-run capable, proposal-tier, and plans without reading anything', async () => {
		expect(getACPToolSchema('contextual_proposals:from_workboard')?.name).toBe('contextual_proposals:from_workboard');
		expect(toolSupportsDryRun('contextual_proposals:from_workboard')).toBe(true);
		expect(requiredAcpToolPermission('contextual_proposals:from_workboard')).toBe('code:propose');
		const result = await executeACPTool('contextual_proposals:from_workboard', { limit: 3 }, { dryRun: true });
		expect(result.success).toBe(true);
		expect(result.kind).toBe('plan');
		expect(dbMocks.select).not.toHaveBeenCalled();
	});

	it('never persists: a real call returns proposals or a clean failure, with no database access', async () => {
		const result = await executeACPTool('contextual_proposals:from_workboard', { limit: 2 });
		expect(dbMocks.select).not.toHaveBeenCalled();
		if (result.success) {
			expect(result.data).toMatchObject({ schema: 'atlas.contextual-proposals-from-workboard.v1', persisted: false, writesPerformed: false, advisoryOnly: true, canonicalAuthority: false });
			for (const p of (result.data as { proposals: Array<Record<string, unknown>> }).proposals) {
				expect(p).toMatchObject({ status: 'PROPOSAL_ONLY', executionAllowed: false, confidence: null, qualification: 'ADVISORY', contextManifestChecksum: null });
				expect(String(p.sourceRevision)).toMatch(/^sha256:[a-f0-9]{64}$/);
			}
		} else {
			expect(String(result.error)).toContain('contextual_proposals from_workboard failed');
		}
	});
});
