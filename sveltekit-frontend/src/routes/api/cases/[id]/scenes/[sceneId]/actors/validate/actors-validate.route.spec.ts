import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetAuthorizedCase = vi.fn();
vi.mock('$lib/server/case-access.js', () => ({
	getAuthorizedCase: (...args: unknown[]) => mockGetAuthorizedCase(...args),
}));

const CASE_ID = '11111111-1111-4111-8111-111111111111';
const SCENE_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_SCENE_ID = '33333333-3333-4333-8333-333333333333';

function makeEvent(body: unknown, overrides?: { userId?: string | null; caseId?: string; sceneId?: string }) {
	return {
		locals: overrides?.userId === null ? {} : { user: { id: overrides?.userId ?? '42' } },
		params: { id: overrides?.caseId ?? CASE_ID, sceneId: overrides?.sceneId ?? SCENE_ID },
		request: new Request(`http://localhost/api/cases/${CASE_ID}/scenes/${SCENE_ID}/actors/validate`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		}),
	} as never;
}

describe('POST /api/cases/[id]/scenes/[sceneId]/actors/validate', () => {
	beforeEach(() => {
		mockGetAuthorizedCase.mockReset();
		mockGetAuthorizedCase.mockResolvedValue({ id: CASE_ID });
	});

	it('returns 401 when unauthenticated', async () => {
		const { POST } = await import('./+server.js');
		const res = await POST(makeEvent({}, { userId: null }));
		expect(res.status).toBe(401);
	});

	it('rejects personal names with 400 at the API boundary', async () => {
		const { POST } = await import('./+server.js');
		const res = await POST(makeEvent({
			caseId: CASE_ID,
			sources: [],
			actors: [
				{
					sceneId: SCENE_ID,
					actorId: 'ACTOR-A',
					label: 'John Smith',
					placeholder: { meshKey: 'generic-person', illustrative: true, isEvidence: false },
					portrait: null,
				},
			],
		}));
		expect(res.status).toBe(400);
		const body = await res.json();
		expect(body.success).toBe(false);
		expect(body.message).toMatch(/generic pseudonym/i);
	});

	it('accepts valid generic pseudonyms with canonicalAuthority=false and writesPerformed=false', async () => {
		const { POST } = await import('./+server.js');
		const res = await POST(makeEvent({
			caseId: CASE_ID,
			sources: [],
			actors: [
				{
					sceneId: SCENE_ID,
					actorId: 'ACTOR-A',
					label: 'Unidentified person A',
					placeholder: { meshKey: 'generic-person', illustrative: true, isEvidence: false },
					portrait: null,
				},
			],
		}));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.success).toBe(true);
		expect(body.data.canonicalAuthority).toBe(false);
		expect(body.data.writesPerformed).toBe(false);
		expect(body.data.actors[0].identityEstablished).toBe(false);
		expect(body.data.registrySha256).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('returns 409 on actor sceneId mismatch', async () => {
		const { POST } = await import('./+server.js');
		const res = await POST(makeEvent({
			caseId: CASE_ID,
			sources: [],
			actors: [
				{
					sceneId: OTHER_SCENE_ID,
					actorId: 'ACTOR-A',
					label: 'Unidentified person A',
					placeholder: { meshKey: 'generic-person', illustrative: true, isEvidence: false },
					portrait: null,
				},
			],
		}));
		expect(res.status).toBe(409);
	});
});
