<script lang="ts">
	import CrimeSceneViewer3D from '$lib/components/evidence/CrimeSceneViewer3D.svelte';
	import CutsceneModal from './CutsceneModal.svelte';
	import { clickMarkerV1, closeMarkerV1, NO_MARKER_VISIT_V1, walkMarkersV1, type CutsceneMarkerV1, type CutsceneTipV1, type TipChoiceV1 } from '$lib/reconstruction/cutscene-markers-v1.js';
	import { applyShotBudgetV1, type ShotObjectV1, type ShotV1 } from '$lib/reconstruction/cutscene-shots-v1.js';

	type Cutscene = { shots: readonly ShotV1[]; tips?: readonly CutsceneTipV1[] };
	let { markers, cutscenes, sourceRevision, objects = [] }: {
		markers: readonly CutsceneMarkerV1[]; cutscenes: Readonly<Record<string, Cutscene>>; sourceRevision: string; objects?: readonly ShotObjectV1[];
	} = $props();

	const LAYERS = { evidence: false, markers: true, measurements: false, reconstruction: false, environment: true };
	let visit = $state.raw(NO_MARKER_VISIT_V1);
	let walking = $state(false);
	// Kept for this page visit only; no store or evidence record is touched.
	let tipChoices = $state<Record<string, Record<string, TipChoiceV1>>>({});

	const sceneMarkers = $derived(markers.map(({ marker_id, pos }) => ({ id: marker_id, posX: pos[0], posY: pos[1], posZ: pos[2] })));
	const placed = $derived(applyShotBudgetV1(objects));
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
			<li data-scene-object={object.id}>{object.label} <small>Illustrative placeholder box at the saved position</small></li>
		{/each}
	</ul>
	{#if placed.hidden.length}<p role="status">{placed.hidden.length} more not drawn, over budget.</p>{/if}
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
	li { margin: 0.5rem 0; color: var(--dossier-text-main, #141312); }
</style>
