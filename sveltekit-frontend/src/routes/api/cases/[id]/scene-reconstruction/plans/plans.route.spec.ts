import { describe, expect, it, vi } from 'vitest';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';
import { loadSceneGenerationPlanV1 } from '$lib/server/reconstruction/load-scene-generation-plan-v1.js';
import { POST } from './+server.js';

vi.mock('$lib/server/reconstruction/load-scene-generation-plan-v1.js', async (original) => ({
	...await original<typeof import('$lib/server/reconstruction/load-scene-generation-plan-v1.js')>(),
	loadSceneGenerationPlanV1: vi.fn(),
}));

const caseId = '11111111-1111-4111-8111-111111111111';
const plan = buildSceneGenerationPlanV1({
	schema: 'parent-atlas.scene-generation-plan/v1', caseId, sceneId: '22222222-2222-4222-8222-222222222222', expectedSceneRevision: 0,
	generator: 'procedural-three-scene-v1', caseIntake: null,
	narrative: { why: { status: 'unknown' }, how: { status: 'unknown' } },
	sources: [], actors: [], primitives: [{ objectId: 'OBJECT-01', registryId: 'box' }], placements: [], events: [],
	environment: { kind: 'indoor', seed: 7, cellSizeMeters: 32, extentMeters: { x: 32, z: 32 }, coordinateStatus: 'illustrative_uncalibrated' },
	quality: { profile: 'retro', maxTextureDimension: 128, maxTriangles: 1, maxInstances: 10, activeSceneMemoryMiB: 8 },
	provenance: { intakeStatus: 'USER_INTAKE_UNVERIFIED', clockPolicy: 'source_local_unaligned', identityPolicy: 'pseudonymous_visual_handles', motivePolicy: 'unknown_or_cited_hypothesis' },
});
const { planHash: _hash, ...body } = plan;
const call = (user: unknown, payload: unknown) => POST({
	params: { id: caseId }, locals: { user }, request: new Request('http://t/', { method: 'POST', body: JSON.stringify(payload) }),
} as unknown as Parameters<typeof POST>[0]) as Promise<Response>;

describe('scene generation plan route', () => {
	it('returns the audit of the server-resolved plan, not of the submitted one', async () => {
		vi.mocked(loadSceneGenerationPlanV1).mockResolvedValueOnce(plan);
		const reply = await (await call({ id: '7' }, { ...body, quality: { ...body.quality, maxTriangles: 50_000 } })).json();
		expect(reply).toMatchObject({ ok: true, error: null, audit: { planHash: plan.planHash, canonicalAuthority: false, blockers: ['TRIANGLE_BUDGET_EXCEEDED'] } });
		expect(reply.audit.warnings).toContain('PRIMITIVE_NOT_PLACED:OBJECT-01');
	});

	it('keeps the same keys when it refuses', async () => {
		const response = await call(null, body);
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ ok: false, plan: null, audit: null, error: 'Unauthorized' });
	});
});
