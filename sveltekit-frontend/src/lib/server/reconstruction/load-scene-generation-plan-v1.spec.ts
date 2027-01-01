import { beforeEach, describe, expect, it, vi } from 'vitest';

const getAuthorizedCase = vi.hoisted(() => vi.fn());
const readSceneDocumentRevisionV1 = vi.hoisted(() => vi.fn());

vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase }));
vi.mock('$lib/server/scene-document-revisions-v1.js', () => ({ readSceneDocumentRevisionV1 }));

import { loadSceneGenerationPlanV1, SceneGenerationPlanLoadErrorV1 } from './load-scene-generation-plan-v1.js';

const caseId = '89317a13-5ec2-4919-8795-1128bb01fdce';
const foreignEvidenceId = '79317a13-5ec2-4919-8795-1128bb01fdce';

/** Mimics the loader's scoped query: rows are filtered by case, so a foreign evidence ID yields none. */
function mockDatabase(rowsForCase: unknown[]) {
	const where = vi.fn(() => Promise.resolve(rowsForCase));
	const from = vi.fn(() => ({ where }));
	const select = vi.fn(() => ({ from }));
	return { database: { select, execute: vi.fn() } as never, select, where };
}

describe('loadSceneGenerationPlanV1 foreign-case evidence', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getAuthorizedCase.mockResolvedValue({ id: caseId, metadata: {} });
		readSceneDocumentRevisionV1.mockResolvedValue({ revision: 3 });
	});

	it('rejects a foreign-case evidence ID with 404 and queries evidence scoped to the requested case', async () => {
		const { database, select, where } = mockDatabase([]);
		const candidate = {
			caseId,
			sceneId: 'scene-1',
			expectedSceneRevision: 3,
			sources: [{ evidenceId: foreignEvidenceId }],
			reviewedObservations: [],
			events: [],
		};

		const error = await loadSceneGenerationPlanV1(
			{ caseId, actorId: 7, candidate: candidate as never },
			database,
		).catch((e: unknown) => e);

		expect(error).toBeInstanceOf(SceneGenerationPlanLoadErrorV1);
		expect((error as SceneGenerationPlanLoadErrorV1).status).toBe(404);
		expect((error as Error).message).toBe('Selected evidence is missing or outside this case');
		expect(select).toHaveBeenCalledTimes(1);
		expect(where).toHaveBeenCalledTimes(1);
	});

	it('returns 404 before touching evidence when the actor has no access to the case', async () => {
		getAuthorizedCase.mockResolvedValue(null);
		const { database, select } = mockDatabase([]);

		const error = await loadSceneGenerationPlanV1(
			{
				caseId,
				actorId: 8,
				candidate: { caseId, sceneId: 'scene-1', sources: [{ evidenceId: foreignEvidenceId }], reviewedObservations: [], events: [] } as never,
			},
			database,
		).catch((e: unknown) => e);

		expect((error as SceneGenerationPlanLoadErrorV1).status).toBe(404);
		expect(select).not.toHaveBeenCalled();
	});
});
