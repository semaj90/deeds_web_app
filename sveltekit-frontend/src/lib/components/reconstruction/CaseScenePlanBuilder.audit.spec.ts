import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditCaseScenePlanV1 } from '$lib/server/scene/case-scene-plan-audit-v1.js';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';

const requestScenePreviewV1 = vi.hoisted(() => vi.fn());
vi.mock('$lib/reconstruction/request-scene-preview-v1.js', () => ({
	requestScenePreviewV1,
	ScenePreviewRequestErrorV1: class extends Error { sourceStale = false; }
}));

import CaseScenePlanBuilder from './CaseScenePlanBuilder.svelte';

const caseId = '11111111-1111-4111-8111-111111111111';
const parameters = { schema: 'parent-atlas.case-scene-fetch-parameters/v1', caseId, requestHash: 'b'.repeat(64), compiler: 'procedural-three-scene-v1', caseIntake: null,
	brief: { who: [], what: [], why: { status: 'unknown', evidenceIds: [] }, how: { status: 'unknown', evidenceIds: [] } },
	sourceEvidence: [], environment: { kind: 'beach', cellSizeMeters: 32, coordinateStatus: 'illustrative_uncalibrated' },
	interpretation: { who: 'pseudonymous_visual_handles', why: 'hypothesis_or_unknown', clocks: 'source_local_unaligned', geometry: 'illustrative_uncalibrated' } };

/** Stand in for the plans route: the real plan builder and audit, with optional extra blockers. */
function answerWith(extraBlockers: string[]) {
	requestScenePreviewV1.mockImplementationOnce(async (input: { buildCandidate: (p: unknown) => unknown; onAudit: (audit: unknown) => void }) => {
		const plan = buildSceneGenerationPlanV1(input.buildCandidate(parameters));
		const audit = auditCaseScenePlanV1(plan);
		input.onAudit({ ...audit, blockers: [...audit.blockers, ...extraBlockers] });
		return plan;
	});
}

afterEach(() => { cleanup(); requestScenePreviewV1.mockReset(); });

describe('CaseScenePlanBuilder plan check (CASE-SCENE-E2E-02b)', () => {
	it('shows the epistemic split and budgets, and leaves the queue available without blockers', async () => {
		answerWith([]);
		const view = render(CaseScenePlanBuilder, { caseId, caseSceneIntake: null, evidenceItems: [], sceneGenerationJobsEnabled: true });
		await fireEvent.click(await view.findByRole('button', { name: 'Prepare scene proposal' }));
		const audit = await view.findByTestId('plan-audit');
		expect(audit.textContent).toContain('Based on a reviewed source event: 0');
		expect(audit.textContent).toContain('Your own blockout, not observed');
		expect(audit.textContent).toMatch(/Instances \d+ of \d+/);
		expect(audit.textContent).not.toContain('Blocks the worker queue');
		expect((view.getByRole('button', { name: /queue/i }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('names each blocker and disables the queue button', async () => {
		answerWith(['TEST_BLOCKER']);
		const view = render(CaseScenePlanBuilder, { caseId, caseSceneIntake: null, evidenceItems: [], sceneGenerationJobsEnabled: true });
		await fireEvent.click(await view.findByRole('button', { name: 'Prepare scene proposal' }));
		expect((await view.findByTestId('plan-audit')).textContent).toContain('Blocks the worker queue: TEST_BLOCKER');
		expect((view.getByRole('button', { name: /queue/i }) as HTMLButtonElement).disabled).toBe(true);
	});
});
