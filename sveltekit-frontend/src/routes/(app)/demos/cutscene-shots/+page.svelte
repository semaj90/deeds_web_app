<script lang="ts">
	import CutsceneModal from '$lib/components/reconstruction/CutsceneModal.svelte';
	import { parseCutsceneCsvV1 } from '$lib/reconstruction/cutscene-csv-v1.js';
	import { buildCutsceneShotsV1 } from '$lib/reconstruction/cutscene-shots-v1.js';

	const csv = `start_ms,end_ms,actor,action,line,camera,prop,actor_pos,prop_pos
0,1500,Clerk,enters,,wide,case file,-2 0 0,1 0 0
1500,3000,Clerk,stops at the desk,"The file was here, on the desk.",close,case file,0 0 0,1 0 0
3000,4500,Clerk,leaves,,side,case file,0 0 -2,1 0 0
`;
	const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(csv));
	let open = $state(false);
</script>

<svelte:head><title>Cutscene shots demo</title></svelte:head>

<main>
	<h1>Cutscene shots</h1>
	<p>Fictional three-shot scene. Synthetic data, not case evidence.</p>
	<button type="button" onclick={() => (open = true)}>Open cutscene</button>
	<CutsceneModal bind:open title="The missing file" {shots} sourceRevision="fixture:cutscene-shots-demo" />
</main>

<style>
	main { padding: 2rem; }
	button { min-height: 2.5rem; padding: 0 1rem; border: 1px solid currentColor; border-radius: 6px; }
</style>
