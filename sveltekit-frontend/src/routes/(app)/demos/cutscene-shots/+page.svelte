<script lang="ts">
	import CutsceneModal from '$lib/components/reconstruction/CutsceneModal.svelte';
	import CutsceneMarkerScene from '$lib/components/reconstruction/CutsceneMarkerScene.svelte';
	import { parseCutsceneMarkersV1 } from '$lib/reconstruction/cutscene-markers-v1.js';
	import { CUTSCENE_DEMO_CSV_V1 } from '$lib/reconstruction/cutscene-demo-fixture-v1.js';
	import { parseCutsceneCsvV1 } from '$lib/reconstruction/cutscene-csv-v1.js';
	import { buildCutsceneShotsV1, savedObjectOriginV1, savedObjectPlaceholdersV1 } from '$lib/reconstruction/cutscene-shots-v1.js';

	const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(CUTSCENE_DEMO_CSV_V1));
	const markers = parseCutsceneMarkersV1(`marker_id,label,description,pos,cutscene_id
desk,The desk,Where the file was last seen,0.6 0 0.5,missing-file
door,The side door,No cutscene has been written yet,2.6 0 -1.8,side-door
`);
	// Hand-written examples; no model produced these.
	const tips = [
		{ id: 'tip-desk', text: 'Compare where the clerk stops with where the file is.', factIds: ['shot-2:actor', 'shot-2:prop'] },
		{ id: 'tip-uncited', text: 'The clerk took the file.', factIds: [] }
	];
	// Made-up objects and links, to show each kind of origin.
	const saved = [
		{ objectId: 'crate', name: 'Crate', position: [2, 0, 2] as const },
		{ objectId: 'chair', name: 'Chair', position: [-2.2, 0, 2] as const }
	];
	const links = [{ objectId: 'crate', sourceBinding: { evidenceId: 'fixture-video', observationId: 'fixture-observation-1', frameTimeUs: 1_250_000, coordinateStatus: 'ILLUSTRATIVE_UNCALIBRATED' } }];
	const origins = Object.fromEntries(saved.map((object) => [object.objectId, savedObjectOriginV1(object, links)]));
	let open = $state(false);
	let showMarkers = $state(false);
</script>

<svelte:head><title>Cutscene shots demo</title></svelte:head>

<main>
	<h1>Cutscene shots</h1>
	<p>Fictional three-shot scene. Synthetic data, not case evidence.</p>
	<button type="button" onclick={() => (open = true)}>Open cutscene</button>
	<CutsceneModal bind:open title="The missing file" {shots} sourceRevision="fixture:cutscene-shots-demo" />

	<h2>Scene markers</h2>
	<button type="button" aria-expanded={showMarkers} onclick={() => (showMarkers = !showMarkers)}>Show marker scene</button>
	{#if showMarkers}
		<CutsceneMarkerScene {markers} cutscenes={{ 'missing-file': { shots, tips } }} objects={savedObjectPlaceholdersV1(saved)} {origins} sourceRevision="fixture:cutscene-shots-demo" />
	{/if}
</main>

<style>
	main { padding: 2rem; }
	button { min-height: 2.5rem; padding: 0 1rem; border: 1px solid currentColor; border-radius: 6px; }
</style>
