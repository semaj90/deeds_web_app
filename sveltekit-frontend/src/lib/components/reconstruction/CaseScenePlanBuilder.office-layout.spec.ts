import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';

const requestScenePreviewV1 = vi.hoisted(() => vi.fn());
vi.mock('$lib/reconstruction/request-scene-preview-v1.js', () => ({
	requestScenePreviewV1,
	ScenePreviewRequestErrorV1: class extends Error { sourceStale = false; }
}));

/** Record the props each canvas instance receives; no WebGL in unit tests. */
const canvases = vi.hoisted(() => [] as Array<Record<string, any>>);
vi.mock('./SceneRuntimeRecipeCanvas.svelte', () => ({
	default: (_anchor: unknown, props: Record<string, any>) => { canvases.push(props); }
}));

import CaseScenePlanBuilder from './CaseScenePlanBuilder.svelte';

const caseId = '11111111-1111-4111-8111-111111111111';
const LABEL = 'Show illustrative office layout (not evidence)';

function answer(kind: 'indoor' | 'beach') {
	let plan: ReturnType<typeof buildSceneGenerationPlanV1> | undefined;
	requestScenePreviewV1.mockImplementationOnce(async (input: { buildCandidate: (p: unknown) => unknown }) => {
		plan = buildSceneGenerationPlanV1(input.buildCandidate({
			schema: 'parent-atlas.case-scene-fetch-parameters/v1', caseId, requestHash: 'b'.repeat(64), compiler: 'procedural-three-scene-v1', caseIntake: null,
			brief: { who: [], what: [], why: { status: 'unknown', evidenceIds: [] }, how: { status: 'unknown', evidenceIds: [] } },
			sourceEvidence: [], environment: { kind, cellSizeMeters: 32, coordinateStatus: 'illustrative_uncalibrated' },
			interpretation: { who: 'pseudonymous_visual_handles', why: 'hypothesis_or_unknown', clocks: 'source_local_unaligned', geometry: 'illustrative_uncalibrated' }
		}));
		return plan;
	});
	return () => plan!;
}

async function openPreview(kind: 'indoor' | 'beach') {
	const plan = answer(kind);
	const view = render(CaseScenePlanBuilder, { caseId, caseSceneIntake: null, evidenceItems: [], scenePersistenceEnabled: true });
	const select = [...view.container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'indoor'))!;
	await fireEvent.change(select, { target: { value: kind } });
	await fireEvent.click(await view.findByRole('button', { name: 'Prepare scene proposal' }));
	await fireEvent.click(await view.findByRole('button', { name: 'Generate Preview' }));
	await waitFor(() => expect(canvases.length).toBeGreaterThan(0));
	return { view, plan };
}

afterEach(() => { cleanup(); requestScenePreviewV1.mockReset(); canvases.length = 0; });

describe('CaseScenePlanBuilder illustrative office layout', () => {
	it('is unchecked for an indoor case and only changes the displayed recipe when opted in', async () => {
		const { view, plan } = await openPreview('indoor');
		const box = view.getByLabelText(LABEL) as HTMLInputElement;
		expect(box.checked).toBe(false);
		expect(canvases.at(-1)!.recipe.prefabAssemblies).toBeUndefined();
		expect(canvases.at(-1)!.persistenceEnabled).toBe(true);
		const planBefore = JSON.stringify(plan());

		await fireEvent.click(box);
		await waitFor(() => expect(canvases.at(-1)!.recipe.prefabAssemblies).toHaveLength(1));
		const shown = canvases.at(-1)!;
		expect(shown.recipe.planHash).toBe(shown.plan.planHash);
		expect(JSON.stringify(shown.plan)).toBe(planBefore);
		expect(shown.persistenceEnabled).toBe(false);
		shown.annotations = [{ text: 'made on the layout' }];
		expect(shown.annotations).toEqual([]);

		await fireEvent.click(view.getByLabelText(LABEL));
		await waitFor(() => expect(canvases.at(-1)!.recipe.prefabAssemblies).toBeUndefined());
		expect(canvases.at(-1)!.persistenceEnabled).toBe(true);
	});

	it('does not offer the layout for a non-indoor preview', async () => {
		const { view } = await openPreview('beach');
		expect(view.queryByLabelText(LABEL)).toBeNull();
	});
});
