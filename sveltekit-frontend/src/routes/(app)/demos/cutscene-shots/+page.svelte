<script lang="ts">
	import { dev } from '$app/environment';
	import GeminiPrivacyAvatarView from '$lib/components/evidence/GeminiPrivacyAvatarView.svelte';
	import CutsceneModal from '$lib/components/reconstruction/CutsceneModal.svelte';
	import CutsceneMarkerScene from '$lib/components/reconstruction/CutsceneMarkerScene.svelte';
	import CrimeSceneViewer3D from '$lib/components/evidence/CrimeSceneViewer3D.svelte';
	import type { SceneDynamicsV1 } from '$lib/reconstruction/scene-dynamics-v1.js';
	import { createPackedPoseClipV1, packedPoseKeyframesV1, type PoseV1 } from '$lib/reconstruction/packed-pose-clip-v1.js';
	import { MODE7_FLOOR_MEMORY_V1 } from '$lib/splat/mode7-floor-three-v1.js';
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
	const objectTips = [
		{ id: 'tip-crate', text: 'Check the linked frame for the crate before relying on this position.', factIds: ['crate'] },
		{ id: 'tip-crate-uncited', text: 'The crate was moved on purpose.', factIds: [] }
	];
	// Made-up objects and links, to show each kind of origin.
	const saved = [
		{ objectId: 'crate', name: 'Crate', position: [2, 0, 2] as const },
		{ objectId: 'chair', name: 'Chair', position: [-2.2, 0, 2] as const }
	];
	const links = [{ objectId: 'crate', sourceBinding: { evidenceId: 'fixture-video', observationId: 'fixture-observation-1', frameTimeUs: 1_250_000, coordinateStatus: 'ILLUSTRATIVE_UNCALIBRATED' } }];
	const origins = Object.fromEntries(saved.map((object) => [object.objectId, savedObjectOriginV1(object, links)]));
	// Made-up movement: a crate slides into the doorway and the pane there is swapped for its broken pieces.
	const CRATE = '11111111-1111-4111-8111-111111111111', PANE = '44444444-4444-4444-8444-444444444444', PIECES = '55555555-5555-4555-8555-555555555555', CART = '66666666-6666-4666-8666-666666666666';
	const CART_STEP_MS = 250;
	const cartPoses = Array.from({ length: 25 }, (_, i): PoseV1 => {
		const turn = (i / 24) * 2 * Math.PI;
		return [-2.2 + 0.6 * Math.sin(turn), 0, 0.6 * Math.cos(turn), 0, Math.sin(turn / 2), 0, Math.cos(turn / 2), 1, 1, 1];
	});
	const cartClip = createPackedPoseClipV1(cartPoses, [-3, 0, -1, 1, 1, 1], [-1, 0, 1, 1, 1, 1]);
	const movingObjects = savedObjectPlaceholdersV1([
		{ objectId: CRATE, name: 'Crate', position: [-2.5, 0, 2] },
		{ objectId: PANE, name: 'Pane', position: [2.5, 0, 2] },
		{ objectId: PIECES, name: 'Broken pane', position: [2.5, 0, 0.5] },
		{ objectId: CART, name: 'Cart', position: [-2.2, 0, 0.6] }
	]);
	const movement: SceneDynamicsV1 = {
		schema: 'parent-atlas.scene-dynamics.v1', timeBasis: 'SCENE_RELATIVE', visualizationStatus: 'UNREVIEWED_ILLUSTRATION', tickHz: 60, durationMs: 6_000,
		moon: { startAzElDeg: [20, 20], endAzElDeg: [60, 45], startMs: 0, endMs: 6_000, colorHex: '#b8d0ff', intensity: 0.6 },
		splineMovers: [{ moverId: 'crate-slide', objectId: CRATE, pointsMeters: [[-2.5, 0, 2], [0, 0, 2.4], [1.5, 0, 2]], startMs: 1_000, endMs: 4_000 }],
		keyframeActors: [{ actorId: 'cart-loop', objectId: CART, clipName: 'cart-loop', keyframes: packedPoseKeyframesV1(cartClip, CART_STEP_MS) }],
		triggers: [{ triggerId: 'doorway', shape: 'box', centerMeters: [1.5, 0, 2], sizeMeters: [1, 2, 1], watchObjectIds: [CRATE] }],
		destructibles: [{ destructibleId: 'pane', intactObjectId: PANE, shardsObjectId: PIECES, breakOn: { kind: 'TRIGGER_ENTER', triggerId: 'doorway' } }]
	};
	const kib = (bytes: number) => (bytes / 1024).toFixed(1);
	let showMovement = $state(false);
	let showPrivacy = $state(false);
	let movementMs = $state(0);
	let tileFloor = $state(false);
	let floorTurn = $state(25);
	let floorZoom = $state(1);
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
		<CutsceneMarkerScene {markers} cutscenes={{ 'missing-file': { shots, tips } }} objects={savedObjectPlaceholdersV1(saved)} {origins} {objectTips} sourceRevision="fixture:cutscene-shots-demo" />
	{/if}

	<h2>Moving scene</h2>
	<button type="button" aria-expanded={showMovement} onclick={() => (showMovement = !showMovement)}>Show moving scene</button>
	{#if showMovement}
		<div class="moving-frame">
			<CrimeSceneViewer3D
				sceneLayers={{ evidence: false, markers: false, measurements: false, reconstruction: false, environment: true }}
				caseMarkers={[]}
				shotObjects={movingObjects}
				sceneDynamics={movement}
				sceneDynamicsTimeMs={movementMs}
				mode7Floor={tileFloor ? { degrees: floorTurn, zoom: floorZoom } : null}
			/>
		</div>
		<label>Scene time <input type="range" min="0" max={movement.durationMs} step="50" bind:value={movementMs} /> {(movementMs / 1000).toFixed(2)} s</label>
		<label><input type="checkbox" bind:checked={tileFloor} /> Mode 7 tile floor</label>
		{#if tileFloor}
			<label>Floor turn <input type="range" min="-180" max="180" bind:value={floorTurn} /> {floorTurn}°</label>
			<label>Floor zoom <input type="range" min="0.5" max="3" step="0.1" bind:value={floorZoom} /> {floorZoom.toFixed(1)}×</label>
		{/if}
		<p data-testid="packed-sizes">Cart path: {cartPoses.length} poses, {cartClip.data.byteLength} bytes packed. Floor tiles: {kib(MODE7_FLOOR_MEMORY_V1.packedBytes)} KiB packed, {kib(MODE7_FLOOR_MEMORY_V1.decodedBytes)} KiB unpacked, about {kib(MODE7_FLOOR_MEMORY_V1.estimatedTextureBytes)} KiB as a texture (estimated, not measured).</p>
		<p>Made-up movement, not reviewed. It does not show that any event happened.</p>
	{/if}
	{#if dev}
		<h2>Gemini privacy preview</h2>
		<p class="asset-handoffs">
			<a href="/demos/catalog-search?q=ocean&amp;kind=texture">Ocean textures</a>
			<a href="/demos/catalog-search?viewer=glb">Import a Nock3D GLB</a>
		</p>
		<button type="button" aria-expanded={showPrivacy} onclick={() => (showPrivacy = !showPrivacy)}>
			{showPrivacy ? 'Close privacy preview' : 'Open privacy preview'}
		</button>
		{#if showPrivacy}
			<div class="privacy-frame">
				<CrimeSceneViewer3D>
					{#snippet viewport()}
						<GeminiPrivacyAvatarView />
					{/snippet}
				</CrimeSceneViewer3D>
			</div>
		{/if}
	{/if}
</main>

<style>
	.asset-handoffs { display: flex; flex-wrap: wrap; gap: 1rem; }
	.asset-handoffs a { text-decoration: underline; }
	.privacy-frame { max-width: 1000px; margin-top: 0.75rem; }
	.moving-frame { height: min(56vh, 520px); margin: 0.75rem 0; }
	main { padding: 2rem; }
	button { min-height: 2.5rem; padding: 0 1rem; border: 1px solid currentColor; border-radius: 6px; }
</style>
