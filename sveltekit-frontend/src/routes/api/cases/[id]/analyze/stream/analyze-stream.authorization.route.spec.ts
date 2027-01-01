import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ where: vi.fn(), limit: vi.fn(), checklist: vi.fn() }));
vi.mock('$lib/server/db/client', () => ({ db: { select: () => ({ from: () => ({ where: (predicate: unknown) => { mocks.where(predicate); return { limit: mocks.limit }; } }) }) } }));
vi.mock('$lib/server/db/schema-postgres.js', () => ({ cases: { id: 'cases.id', userId: 'cases.user_id', assignedAttorney: 'cases.assigned_attorney' } }));
vi.mock('drizzle-orm', () => ({ and: (...args: unknown[]) => ({ and: args }), eq: (...args: unknown[]) => ({ eq: args }), or: (...args: unknown[]) => ({ or: args }) }));
vi.mock('$lib/server/ai-analysis/evidence-checklist-v1.js', () => ({ loadCaseEvidenceChecklistV1: mocks.checklist }));

const caseId = 'b8fbe1be-dad0-4986-b51d-b28338acd71a';
const post = async (userId: string | undefined) => {
	const { POST } = await import('./+server.js');
	return POST({ params: { id: caseId }, locals: { user: userId ? { id: userId } : null },
		request: new Request('http://local/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisType: 'evidence_review' }) }) } as never);
};

describe('case AI analysis authorization boundary', () => {
	beforeEach(() => { vi.clearAllMocks(); mocks.limit.mockResolvedValue([]); });

	it('rejects unauthenticated callers before querying the case or loading review evidence', async () => {
		const response = await post(undefined);
		expect(response.status).toBe(401);
		expect(mocks.where).not.toHaveBeenCalled();
		expect(mocks.checklist).not.toHaveBeenCalled();
	});

	it('rejects a case outside the actor scope before loading evidence-review recommendations', async () => {
		const response = await post('41');
		expect(response.status).toBe(404);
		expect(mocks.checklist).not.toHaveBeenCalled();
		const predicate = mocks.where.mock.calls[0]?.[0];
		expect(predicate.and[0]).toEqual({ eq: ['cases.id', caseId] });
		expect(predicate.and[1].or).toEqual([
			{ eq: ['cases.user_id', 41] },
			{ eq: ['cases.assigned_attorney', 41] }
		]);
	});
});
