<script lang="ts">
	import CrimeSceneViewer3D from '$lib/components/evidence/CrimeSceneViewer3D.svelte';
	import CutsceneModal from './CutsceneModal.svelte';
	import { citedTipsV1, clickMarkerV1, closeMarkerV1, NO_MARKER_VISIT_V1, tipsAboutV1, walkMarkersV1, type CutsceneMarkerV1, type CutsceneTipV1, type TipChoiceV1 } from '$lib/reconstruction/cutscene-markers-v1.js';
	import { applyShotBudgetV1, type SavedObjectOriginV1, type ShotObjectV1, type ShotV1 } from '$lib/reconstruction/cutscene-shots-v1.js';

	type Cutscene = { shots: readonly ShotV1[]; tips?: readonly CutsceneTipV1[] };
	let { markers, cutscenes, sourceRevision, objects = [], origins = {}, objectTips = [] }: {
		markers: readonly CutsceneMarkerV1[]; cutscenes: Readonly<Record<string, Cutscene>>; sourceRevision: string; objects?: readonly ShotObjectV1[]; origins?: Readonly<Record<string, SavedObjectOriginV1>>;
		/** Suggestions about the scene's objects. Each must cite object IDs from this scene. */
		objectTips?: readonly CutsceneTipV1[];
	} = $props();

	const ORIGIN_LABELS = { observed: 'Observed', source: 'Linked to evidence, no observation', illustrative: 'Illustrative, no evidence link' } as const;
	const LAYERS = { evidence: false, markers: true, measurements: false, reconstruction: false, environment: true };
	let visit = $state.raw(NO_MARKER_VISIT_V1);
	let walking = $state(false);
	// Kept for this page visit only; no store or evidence record is touched.
	let tipChoices = $state<Record<string, Record<string, TipChoiceV1>>>({});

	const sceneMarkers = $derived(markers.map(({ marker_id, pos }) => ({ id: marker_id, posX: pos[0], posY: pos[1], posZ: pos[2] })));
	const placed = $derived(applyShotBudgetV1(objects));
	let selectedId = $state<string | null>(null);
	const selected = $derived(placed.visible.find(({ id }) => id === selectedId));
	const origin = $derived(selected && origins[selected.id]);
	const checkedObjectTips = $derived(citedTipsV1(objectTips, objects.map(({ id }) => id)));
	const selectedTips = $derived(selected ? tipsAboutV1(checkedObjectTips.accepted, [selected.id]) : []);
	const active = $derived(markers.find(({ marker_id }) => marker_id === visit.openId));
	const cutscene = $derived(active ? cutscenes[active.cutscene_id] : undefined);
	const open = (id: string) => (visit = clickMarkerV1(visit, id));
</script>

<div class="viewer-frame">
	<CrimeSceneViewer3D
		sceneLayers={LAYERS}
		caseMarkers={sceneMarkers}
		shotObjects={objects.length ? placed.visible : null}
		guideAction={walking ? 'Walk' : 'Idle'}
		onCaseMarkerSelect={open}
		onShotObjectSelect={(id) => (selectedId = id)}
		onGuideMove={(x, z) => (visit = walkMarkersV1(visit, markers, x, z))}
	/>
</div>
<button type="button" aria-pressed={walking} onclick={() => (walking = !walking)}>Walk the scene</button>
<ul>
	{#each markers as marker (marker.marker_id)}
		<li><button type="button" onclick={() => open(marker.marker_id)}>{marker.label}</button> {marker.description}</li>
	{/each}
</ul>

{#if objects.length}
	<h3>Objects in this scene</h3>
	<ul>
		{#each placed.visible as object (object.id)}
			<li data-scene-object={object.id}><button type="button" aria-pressed={object.id === selectedId} onclick={() => (selectedId = object.id)}>{object.label}</button> <small>Illustrative placeholder box at the saved position</small></li>
		{/each}
	</ul>
	{#if placed.hidden.length}<p role="status">{placed.hidden.length} more not drawn, over budget.</p>{/if}
	<div aria-live="polite">
		{#if selected}
			<dl data-testid="object-origin">
				<dt>Object</dt><dd>{selected.label}</dd>
				<dt>Origin</dt><dd>{origin ? ORIGIN_LABELS[origin.status] : 'Not recorded'}</dd>
				<dt>Evidence</dt><dd>{origin?.evidenceIds.join(', ') || 'None'}</dd>
				<dt>Observation ID</dt><dd>{origin?.observationId ?? 'None'}</dd>
				<dt>Frame time</dt><dd>{origin?.frameTimeUs == null ? 'Not recorded' : `${(origin.frameTimeUs / 1e6).toFixed(3)} s`}</dd>
				<dt>Position</dt><dd>{origin?.calibrated ? 'Saved as calibrated' : 'Not calibrated'}</dd>
			</dl>
			{#if objectTips.length}
				<h4>AI suggestions, not findings</h4>
				<ul data-testid="object-tips">
					{#each selectedTips as tip (tip.id)}
						<li>{tip.text} <small>Based on {tip.factIds.join(', ')}</small></li>
					{:else}
						<li>None for this object.</li>
					{/each}
				</ul>
				{#if checkedObjectTips.rejectedIds.length}<p>{checkedObjectTips.rejectedIds.length} not shown: no valid source cited.</p>{/if}
			{/if}
		{/if}
	</div>
{/if}

{#if active}
	{#key active.marker_id}
		<CutsceneModal
			bind:open={() => true, (next) => { if (!next) visit = closeMarkerV1(visit); }}
			title={active.label}
			shots={cutscene?.shots ?? []}
			tips={cutscene?.tips}
			tipChoices={tipChoices[active.cutscene_id]}
			onTipChoice={(tipId, choice) => (tipChoices[active.cutscene_id] = { ...tipChoices[active.cutscene_id], [tipId]: choice })}
			{sourceRevision}
		/>
	{/key}
{/if}

<style>
	.viewer-frame { height: min(56vh, 520px); margin: 0.75rem 0; }
	button { min-height: 2.5rem; padding: 0 0.9rem; border: 1px solid currentColor; border-radius: 6px; }
	button[aria-pressed='true'] { outline: 2px solid currentColor; font-weight: 700; }
	dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; color: var(--dossier-text-main, #141312); }
	dt { font-weight: 700; }
	dd { margin: 0; overflow-wrap: anywhere; }
	li { margin: 0.5rem 0; color: var(--dossier-text-main, #141312); }
</style>
