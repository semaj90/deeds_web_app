<script lang="ts">
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import AssetFactoryPacketPanel from '$lib/components/reconstruction/AssetFactoryPacketPanel.svelte';
	import { applySceneCameraPoseV1 } from '$lib/reconstruction/scene-camera-cue-v1.js';
	import { buildEncoderSceneV1, ENCODER_LAYERS_V1, type EncoderLayerIdV1, type EncoderMaterialLookV1 } from '$lib/reconstruction/scene-encoder-scene-three-v1.js';
	import { buildGasStationPresetV1, PromptBlockoutPlanV1Schema, type PromptBlockoutPlanV1 } from '$lib/reconstruction/prompt-blockout-v1.js';
	import {
		buildBspFromCenteredBoxesV1,
		inspectBspCacheBudgetV1,
		walkBspIdsV1
	} from '$lib/spatial/bsp-tree-v1.js';
	import {
		buildCarPrefabV1,
		classifyWorldEnvironmentV1,
		inferCarSpecFromPromptV1
	} from '$lib/reconstruction/world-scene-taxonomy-v1.js';
	import {
		ENCODER_DURATION_MS_V1, ENCODER_FPS_V1, ENCODER_KEYFRAME_NAMES_V1, ENCODER_LAST_FRAME_V1, ENCODER_TRACK_V1,
		activeKeyframeV1, buildKeyframeDocumentV1, clampFrameV1, encoderPoseAtV1, formatTimecodeV1, frameToMsV1,
		gzipJsonV1, keyframeFrameV1, stepKeyframeFrameV1, vehiclePositionAtV1
	} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

	let canvas: HTMLCanvasElement;
	let frame = $state(0);
	let playing = $state(false);
	let hidden = $state<EncoderLayerIdV1[]>(['tiles']);
	let hiddenBlockoutIds = $state<string[]>([]);
	let thumbnails = $state<string[]>([]);
	let encodeStatus = $state('');
	let videoUrl = $state('');
	let exporting = $state(false);
	let gradeOn = $state(false);
	let grade = $state({ saturation: 1, brightness: 0, contrast: 1 });
	let renderError = $state('');
	let blockoutPrompt = $state('');
	let isGeneratingBlockout = $state(false);
	let blockoutError = $state('');
	let blockoutMeta = $state<{ modelId: string; elapsedMs: number } | null>(null);
	let activeBlockout = $state<PromptBlockoutPlanV1 | null>(null);
	let streetAngle = $state(false);
	let materialLook = $state<EncoderMaterialLookV1>('flat');
	let materialStats = $state({ pages: 0, packedBytes: 0, decodedBytes: 0, cachedDecodedBytes: 0 });

	const ms = $derived(frameToMsV1(frame));
	const basePose = $derived(encoderPoseAtV1(ms));
	const pose = $derived(
		streetAngle
			? { ...basePose, position: [10.5, 3.2, 13.5] as [number, number, number], lookAt: [0, 1.4, -1.0] as [number, number, number], fov: 50 }
			: basePose
	);
	const active = $derived(activeKeyframeV1(frame));
	const activeEnvironment = $derived(activeBlockout ? classifyWorldEnvironmentV1(activeBlockout.prompt) : null);
	const activeCarSpec = $derived(activeBlockout ? inferCarSpecFromPromptV1(activeBlockout.prompt) : null);
	const activeCarPrefab = $derived(activeCarSpec ? buildCarPrefabV1(activeCarSpec) : null);
	const bspTree = $derived(
		activeBlockout
			? buildBspFromCenteredBoxesV1(
					activeBlockout.items.map((item) => ({
						id: item.id,
						position: item.position,
						size: item.size,
						illustrative: item.illustrative
					}))
				)
			: null
	);
	const bspReport = $derived(bspTree ? inspectBspCacheBudgetV1(bspTree) : null);
	const bspFrontToBack = $derived(
		bspTree ? walkBspIdsV1(bspTree, [pose.position[0], pose.position[2]], 'frontToBack') : []
	);
	const vec = (v: readonly number[]) => v.map((n) => n.toFixed(1)).join(', ');

	let draw: () => void = () => {};
	let drawThumbnails: () => void = () => {};
	let applyLayer: (id: EncoderLayerIdV1, visible: boolean) => void = () => {};
	let applyBlockout: (plan: PromptBlockoutPlanV1 | null) => void = () => {};
	let applyMaterialLook: (look: EncoderMaterialLookV1) => void = () => {};
	let setBlockoutItemVisible: (id: string, visible: boolean) => void = () => {};
	let setSceneryVisible: (visible: boolean) => void = () => {};
	let raf = 0;
	let renderExportFrames: (() => Promise<Blob>) | null = null;

	onMount(() => {
		let renderer: THREE.WebGLRenderer;
		try {
			renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
		} catch (error) {
			renderError = `WebGL2 is unavailable: ${error instanceof Error ? error.message : String(error)}`;
			return;
		}
		const built = buildEncoderSceneV1();
		const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
		const target = new THREE.Vector3();
		const render = (at: number) => {
			built.vehicle.position.set(...vehiclePositionAtV1(at));
			const p = streetAngle
				? { ...encoderPoseAtV1(at), position: [10.5, 3.2, 13.5] as [number, number, number], lookAt: [0, 1.4, -1.0] as [number, number, number], fov: 50 }
				: encoderPoseAtV1(at);
			applySceneCameraPoseV1(camera, target, p);
			renderer.render(built.scene, camera);
		};
		draw = () => render(frameToMsV1(frame));
		drawThumbnails = () => {
			const small = document.createElement('canvas');
			small.width = 320;
			small.height = 180;
			const context = small.getContext('2d');
			if (!context) return;
			thumbnails = ENCODER_TRACK_V1.keyframes.map((k) => {
				render(k.t);
				context.drawImage(renderer.domElement, 0, 0, small.width, small.height);
				return small.toDataURL('image/jpeg', 0.85);
			});
			draw();
		};
		applyLayer = built.setLayer;
		applyBlockout = (plan) => { materialStats = built.applyBlockoutPlan(plan); };
		applyMaterialLook = (look) => { materialStats = built.setMaterialLook(look); };
		setBlockoutItemVisible = built.setBlockoutItemVisible;
		setSceneryVisible = built.setSceneryVisible;
		for (const { id } of ENCODER_LAYERS_V1) applyLayer(id, !hidden.includes(id));

		const resize = () => {
			const { clientWidth: w, clientHeight: h } = canvas;
			if (!w || !h) return;
			renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
			renderer.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			draw();
		};
		const observer = new ResizeObserver(resize);
		observer.observe(canvas);
		resize();
		renderExportFrames = async () => {
			const out = document.createElement('canvas');
			out.width = 1280;
			out.height = 720;
			const context = out.getContext('2d');
			if (!context) throw new Error('2D canvas is unavailable');
			const frames: Blob[] = [];
			observer.disconnect();
			renderer.setPixelRatio(1);
			renderer.setSize(out.width, out.height, false);
			camera.aspect = out.width / out.height;
			camera.updateProjectionMatrix();
			try {
				for (let f = 0; f <= ENCODER_LAST_FRAME_V1; f++) {
					render(frameToMsV1(f));
					context.drawImage(renderer.domElement, 0, 0);
					frames.push(await new Promise<Blob>((resolve, reject) =>
						out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Frame capture failed'))), 'image/jpeg', 0.9)));
					if (f % 15 === 0) encodeStatus = `Rendering frame ${f} of ${ENCODER_LAST_FRAME_V1}…`;
				}
			} finally {
				observer.observe(canvas);
				resize();
			}
			return new Blob(frames, { type: 'application/octet-stream' });
		};
		drawThumbnails();

		return () => {
			cancelAnimationFrame(raf);
			observer.disconnect();
			draw = drawThumbnails = () => {};
			renderExportFrames = null;
			if (videoUrl) URL.revokeObjectURL(videoUrl);
			applyLayer = () => {};
			applyBlockout = () => {};
			applyMaterialLook = () => {};
			setBlockoutItemVisible = () => {};
			setSceneryVisible = () => {};
			built.dispose();
			renderer.dispose();
			renderer.forceContextLoss();
		};
	});

	function seek(next: number) {
		pause();
		frame = clampFrameV1(next);
		draw();
	}

	function pause() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function togglePlay() {
		if (playing) return pause();
		const from = frame >= ENCODER_LAST_FRAME_V1 ? 0 : frame;
		let start: number | null = null;
		playing = true;
		const tick = (now: number) => {
			start ??= now;
			const next = clampFrameV1(from + ((now - start) * ENCODER_FPS_V1) / 1000);
			if (next !== frame) {
				frame = next;
				draw();
			}
			if (next >= ENCODER_LAST_FRAME_V1) playing = false;
			else raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
	}

	function setHidden(next: EncoderLayerIdV1[]) {
		hidden = next;
		for (const { id } of ENCODER_LAYERS_V1) applyLayer(id, !next.includes(id));
		const hideScenery = (['trees', 'grass', 'hills', 'clouds'] as const).every((id) => next.includes(id));
		setSceneryVisible(!hideScenery);
		drawThumbnails();
	}

	async function generateBlockout(event?: SubmitEvent) {
		event?.preventDefault();
		const trimmed = blockoutPrompt.trim();
		if (trimmed.length < 3) {
			blockoutError = 'Describe the scene in at least 3 characters.';
			return;
		}
		blockoutError = '';
		isGeneratingBlockout = true;
		try {
			const res = await fetch('/api/reconstruction/blockout', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ prompt: trimmed })
			});
			const payload = (await res.json().catch(() => null)) as {
				ok?: boolean;
				modelId?: string | null;
				elapsedMs?: number;
				plan?: PromptBlockoutPlanV1 | null;
				error?: string | null;
			} | null;
			if (!res.ok || !payload?.ok || !payload.plan) {
				blockoutError = payload?.error ?? `Blockout generation failed (HTTP ${res.status}).`;
				return;
			}
			const plan = PromptBlockoutPlanV1Schema.parse(payload.plan);
			activeBlockout = plan;
			hiddenBlockoutIds = [];
			blockoutMeta = { modelId: payload.modelId ?? payload.plan.modelId, elapsedMs: payload.elapsedMs ?? 0 };
			applyBlockout(plan);
			drawThumbnails();
		} catch (err) {
			blockoutError = err instanceof Error ? err.message : 'Unable to reach /api/reconstruction/blockout.';
		} finally {
			isGeneratingBlockout = false;
		}
	}

	function loadGasStation() {
		const plan = buildGasStationPresetV1();
		activeBlockout = plan;
		blockoutError = '';
		blockoutMeta = { modelId: plan.modelId, elapsedMs: 0 };
		hiddenBlockoutIds = [];
		streetAngle = true;
		applyBlockout(plan);
		setMaterialLook('n64');
	}

	function setMaterialLook(look: EncoderMaterialLookV1) {
		materialLook = look;
		applyMaterialLook(look);
		drawThumbnails();
	}

	function resetBlockout() {
		activeBlockout = null;
		hiddenBlockoutIds = [];
		blockoutMeta = null;
		blockoutError = '';
		streetAngle = false;
		applyBlockout(null);
		drawThumbnails();
	}

	function toggleBlockoutItem(id: string) {
		const isHidden = hiddenBlockoutIds.includes(id);
		hiddenBlockoutIds = isHidden
			? hiddenBlockoutIds.filter((item) => item !== id)
			: [...hiddenBlockoutIds, id];
		setBlockoutItemVisible(id, isHidden);
		drawThumbnails();
	}

	function toggleStreetAngle() {
		streetAngle = !streetAngle;
		draw();
	}

	const toggle = (id: EncoderLayerIdV1) =>
		setHidden(hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
	const illustrativeIds = ENCODER_LAYERS_V1.filter((l) => l.illustrative).map((l) => l.id);
	const sceneryOff = $derived(
		activeBlockout
			? activeBlockout.items.some((i) => i.illustrative) &&
				activeBlockout.items.filter((i) => i.illustrative).every((i) => hiddenBlockoutIds.includes(i.id))
			: illustrativeIds.every((id) => hidden.includes(id))
	);
	const toggleScenery = () => {
		if (activeBlockout) {
			const ids = activeBlockout.items.filter((i) => i.illustrative).map((i) => i.id);
			const show = sceneryOff;
			hiddenBlockoutIds = show
				? hiddenBlockoutIds.filter((id) => !ids.includes(id))
				: [...new Set([...hiddenBlockoutIds, ...ids])];
			for (const id of ids) setBlockoutItemVisible(id, show);
			drawThumbnails();
			return;
		}
		setHidden(
			sceneryOff
				? hidden.filter((id) => !(illustrativeIds as EncoderLayerIdV1[]).includes(id))
				: [...new Set([...hidden, ...illustrativeIds])]
		);
	};

	async function exportVideo() {
		if (!renderExportFrames || exporting) return;
		exporting = true;
		pause();
		try {
			const body = await renderExportFrames();
			encodeStatus = 'Encoding video…';
			const query = gradeOn
				? `?${new URLSearchParams(Object.entries(grade).map(([key, value]) => [key, String(value)]))}`
				: '';
			const res = await fetch(`/demos/scene-encoder/export${query}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/octet-stream' },
				body
			});
			if (!res.ok) {
				const detail = await res.json().catch(() => null);
				throw new Error(`Export failed (HTTP ${res.status}) ${detail?.error ?? ''}`.trim());
			}
			const video = await res.blob();
			if (videoUrl) URL.revokeObjectURL(videoUrl);
			videoUrl = URL.createObjectURL(video);
			encodeStatus = `Video ready: ${video.size.toLocaleString()} bytes.`;
		} catch (error) {
			encodeStatus = error instanceof Error ? error.message : String(error);
		} finally {
			exporting = false;
		}
	}

	async function encode() {
		try {
			const payload = {
				...buildKeyframeDocumentV1(hidden),
				...(activeBlockout ? { blockoutPlan: activeBlockout, materialLook } : {})
			};
			const { blob, rawBytes } = await gzipJsonV1(payload);
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = 'scene-keyframes-v1.json.gz';
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			encodeStatus = `Downloaded ${link.download}: ${blob.size} bytes gzip from ${rawBytes} bytes JSON.`;
		} catch (error) {
			encodeStatus = `Encoding failed: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
</script>

<svelte:head><title>3D Scene Keyframe Animation Encoder</title></svelte:head>

<div class="se-encoder">
	<header class="se-hero">
		<div>
			<p class="se-chips"><span>Synthetic scene</span><span>Three.js · WebGL2</span></p>
			<h1>3D Scene Keyframe Animation Encoder</h1>
			<p class="se-notice">
				<strong>Demonstrative reconstruction — not original footage.</strong>
				This scene is synthetic: it is built from primitives and depicts no real place, person or event.
			</p>
		</div>
		<div>
			<button type="button" class="se-primary" onclick={encode}>Encode Scene Keyframes</button>
			<button type="button" class="se-primary" onclick={exportVideo} disabled={exporting || !!renderError}>
				{exporting ? 'Exporting…' : 'Export Video'}
			</button>
		</div>
	</header>
	<p class="se-status" role="status">{encodeStatus}</p>

	<fieldset class="se-grade" disabled={exporting}>
		<label><input type="checkbox" bind:checked={gradeOn} /> Colour grade on export</label>
		{#if gradeOn}
			<label>Saturation <input type="range" min="0" max="2" step="0.05" bind:value={grade.saturation} /> {grade.saturation}</label>
			<label>Brightness <input type="range" min="-0.5" max="0.5" step="0.01" bind:value={grade.brightness} /> {grade.brightness}</label>
			<label>Contrast <input type="range" min="0" max="2" step="0.05" bind:value={grade.contrast} /> {grade.contrast}</label>
		{/if}
	</fieldset>

	<form class="se-blockout-bar" onsubmit={generateBlockout}>
		<label class="se-blockout-label" for="blockout-prompt">Prompt → Primitive Blockout</label>
		<input
			id="blockout-prompt"
			type="text"
			bind:value={blockoutPrompt}
			placeholder="e.g. Night gas station with awning, 2 fuel pumps, parked sedan, 2 block figures, streetlight, hedges"
			maxlength="800"
			disabled={isGeneratingBlockout}
		/>
		<button type="submit" class="se-play" disabled={isGeneratingBlockout}>
			{isGeneratingBlockout ? 'Generating…' : 'Generate Blockout'}
		</button>
		<button type="button" onclick={loadGasStation} disabled={isGeneratingBlockout}>Night Gas Station</button>
		{#if activeBlockout}
			<button type="button" onclick={resetBlockout} disabled={isGeneratingBlockout}>Reset Demo</button>
		{/if}
	</form>
	{#if activeBlockout}
		<div class="se-blockout-bar">
			<label for="material-look">Material look</label>
			<select id="material-look" bind:value={() => materialLook, setMaterialLook}>
				<option value="flat">Flat colors</option>
				<option value="ps1">PS1 inspired · 32² nearest</option>
				<option value="n64">N64 inspired · 32² / 64² filtered</option>
				<option value="preview128">128² preview</option>
			</select>
			<span aria-live="polite" data-testid="scene-material-bytes">
				{materialStats.pages} active tiles · {materialStats.packedBytes.toLocaleString()} B packed estimate ·
				{materialStats.decodedBytes.toLocaleString()} B active RGBA8 · {materialStats.cachedDecodedBytes.toLocaleString()} B cached RGBA8
			</span>
		</div>
	{/if}
	{#if blockoutError}
		<p class="se-blockout-error" role="alert">{blockoutError}</p>
	{:else if activeBlockout && blockoutMeta}
		<p class="se-blockout-meta" data-testid="blockout-summary">
			<strong>{blockoutMeta.modelId}</strong> · {activeBlockout.items.length} primitives
			({activeBlockout.items.filter((item) => item.illustrative).length} illustrative) · {(blockoutMeta.elapsedMs / 1000).toFixed(1)}s —
			{activeBlockout.summary}
			{#if activeEnvironment}
				· <span>env: <strong>{activeEnvironment.id}</strong> ({activeEnvironment.conceptId})</span>
			{/if}
			{#if activeCarPrefab}
				· <span>vehicle: <strong>{activeCarPrefab.partCounts.wheels}W/{activeCarPrefab.partCounts.doors}D/{activeCarPrefab.partCounts.windows}Win</strong> ({activeCarPrefab.partCounts.totalComponents} parts · {activeCarPrefab.texture.shaderTarget})</span>
			{/if}
		</p>
	{/if}

	<div class="se-columns">
		<div class="se-main">
			<section class="se-viewport" data-testid="viewport" data-frame={frame}>
				<div class="se-viewbar">
					<span>KF-0{active + 1} · {ENCODER_KEYFRAME_NAMES_V1[active]}</span>
					<span>FOV {pose.fov.toFixed(0)}°</span>
				</div>
				<div class="se-screen">
					<canvas bind:this={canvas} aria-label="Synthetic 3D street scene"></canvas>
					<span class="se-hud se-left">{formatTimecodeV1(ms)} / {formatTimecodeV1(ENCODER_DURATION_MS_V1)}</span>
					<span class="se-hud se-right">POS ({vec(pose.position)})</span>
					<span class="se-hud se-top">Synthetic · not original footage</span>
				</div>
				{#if renderError}<p class="se-error" role="alert">{renderError}</p>{/if}
			</section>

			{#if videoUrl}
				<section class="se-card">
					<h2>Exported video</h2>
					<!-- svelte-ignore a11y_media_has_caption -->
					<video src={videoUrl} controls playsinline style="width:100%"></video>
					<a href={videoUrl} download="scene-encoder-demonstrative.mp4">Download MP4</a>
				</section>
			{/if}

			<section class="se-card">
				<div class="se-transport">
					<button type="button" class="se-play" onclick={togglePlay}>{playing ? 'Pause' : 'Preview Sequence'}</button>
					<button type="button" aria-label="Previous keyframe" onclick={() => seek(stepKeyframeFrameV1(frame, -1))}>Prev</button>
					<button type="button" aria-label="Next keyframe" onclick={() => seek(stepKeyframeFrameV1(frame, 1))}>Next</button>
					<button type="button" aria-pressed={streetAngle} onclick={toggleStreetAngle}>
						{streetAngle ? 'Keyframe Camera' : 'Street Angle'}
					</button>
					<span class="se-meta">{ENCODER_FPS_V1} FPS · cubic in-out · frame {frame} / {ENCODER_LAST_FRAME_V1}</span>
				</div>
				<input
					type="range" min="0" max={ENCODER_LAST_FRAME_V1} step="1" value={frame}
					aria-label="Timeline frame" oninput={(e) => seek((e.currentTarget as HTMLInputElement).valueAsNumber)}
				/>
				<div class="se-keyframes">
					{#each ENCODER_TRACK_V1.keyframes as keyframe, i (keyframe.t)}
						<button type="button" class="se-keyframe" class:se-active={active === i} aria-pressed={active === i} onclick={() => seek(keyframeFrameV1(i))}>
							{#if thumbnails[i]}<img src={thumbnails[i]} alt="Render at {ENCODER_KEYFRAME_NAMES_V1[i]}" />{/if}
							<span class="se-row"><b>KF-0{i + 1}</b><span>{formatTimecodeV1(keyframe.t)}</span></span>
							<span>{ENCODER_KEYFRAME_NAMES_V1[i]}</span>
						</button>
					{/each}
				</div>
			</section>
		</div>

		<aside>
			<section class="se-card">
				<h2>Camera Transform <em>KF-0{active + 1}</em></h2>
				<dl>
					<div class="se-wide"><dt>Position (x, y, z)</dt><dd data-testid="position">{vec(pose.position)}</dd></div>
					<div class="se-wide"><dt>Target (x, y, z)</dt><dd data-testid="target">{vec(pose.lookAt)}</dd></div>
					<div><dt>Timestamp</dt><dd>{formatTimecodeV1(ms)}</dd></div>
					<div><dt>Easing</dt><dd>Cubic in-out</dd></div>
				</dl>
			</section>

			<section class="se-card" data-testid="scene-layers-card">
				<h2>Scene Graph Layers <em>{activeBlockout ? `${activeBlockout.items.length} PARTS` : `${ENCODER_LAYERS_V1.length} DEFAULT`}</em></h2>
				<button type="button" class="se-scenery" aria-pressed={sceneryOff} onclick={toggleScenery}>
					{sceneryOff ? 'Show illustrative scenery' : 'Hide all illustrative scenery'}
				</button>
				{#if activeBlockout}
					<ul>
						{#each activeBlockout.items as item (item.id)}
							<li>
								<label>
									<input type="checkbox" checked={!hiddenBlockoutIds.includes(item.id)} onchange={() => toggleBlockoutItem(item.id)} />
									<span class="se-name">{item.label}</span>
									<span class="se-tag" class:se-illustrative={item.illustrative}>{item.illustrative ? 'ILLUSTRATIVE' : item.layer.toUpperCase()}</span>
								</label>
							</li>
						{/each}
					</ul>
				{:else}
					<ul>
						{#each ENCODER_LAYERS_V1 as layer (layer.id)}
							<li>
								<label>
									<input type="checkbox" checked={!hidden.includes(layer.id)} onchange={() => toggle(layer.id)} />
									<span class="se-name">{layer.label}</span>
									<span class="se-tag" class:se-illustrative={layer.illustrative}>{layer.illustrative ? 'ILLUSTRATIVE' : layer.motion}</span>
								</label>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="se-card">
				<h2>Encoding Spec</h2>
				<dl>
					<div><dt>Format</dt><dd>Keyframe JSON v1</dd></div>
					<div><dt>Duration</dt><dd>{(ENCODER_DURATION_MS_V1 / 1000).toFixed(2)} s at {ENCODER_FPS_V1} fps</dd></div>
					<div><dt>Renderer</dt><dd>Three.js WebGL2</dd></div>
					<div><dt>Compression</dt><dd>gzip</dd></div>
				</dl>
				<p class="se-small">The download holds camera keyframes, the vehicle move and hidden layers. Export Video makes a separate MP4.</p>
			</section>

			{#if bspReport}
				<section class="se-card" data-testid="bsp-readout">
					<h2>BSP Cache &amp; Draw Order <em data-testid="bsp-tier">{bspReport.tier}</em></h2>
					<dl>
						<div><dt>Nodes</dt><dd>{bspReport.nodeCount}</dd></div>
						<div><dt>Stride / Packed</dt><dd>{bspReport.nodeStrideBytes} B · {bspReport.packedBytes} B</dd></div>
						<div class="se-wide">
							<dt>Front-to-back from camera XZ ({pose.position[0].toFixed(1)}, {pose.position[2].toFixed(1)})</dt>
							<dd class="se-bsp-order" data-testid="bsp-order">{bspFrontToBack.slice(0, 8).join(' → ')}{bspFrontToBack.length > 8 ? ` (+${bspFrontToBack.length - 8})` : ''}</dd>
						</div>
					</dl>
					<p class="se-small">64-byte stride per node (JS ArrayBuffer; physical base alignment belongs to native C++ AlignedSlabArena).</p>
				</section>
			{/if}

			<AssetFactoryPacketPanel />
		</aside>
	</div>
</div>

<style>
	/* Image 6-8 hybrid: slim dark YoRHa hero + flat 1px #1A1917 cream dossier cards, 2px radius, no shadows. */
	.se-encoder { min-height: 100vh; padding: 0 0 24px; background: #ECE7DC; color: #141312; }
	.se-encoder :is(h1, h2, p, span, b, strong, em, dt, dd, label, li) { color: inherit; }
	.se-hero {
		display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap;
		padding: 14px 24px; background: linear-gradient(180deg, #161C25 0%, #1D2531 65%, #1A1917 100%);
		border-bottom: 1px solid #1A1917; box-shadow: inset 0 -1px 0 #C9A86A; color: #FAF8F3;
	}
	.se-encoder .se-hero :is(h1, p, span) { color: #FAF8F3; }
	.se-encoder .se-hero .se-notice { margin: 0; font-size: 12px; color: rgba(250, 248, 243, 0.84); }
	.se-encoder .se-hero .se-notice strong { color: #FFE59A; }
	h1 { margin: 4px 0 3px; font-family: Georgia, 'Century Schoolbook', Cambria, serif; font-size: 22px; font-weight: 700; letter-spacing: 0.01em; }
	h2 { display: flex; justify-content: space-between; align-items: center; margin: 0 0 10px; padding: 4px 8px; background: #1A1917; color: #FAF8F3; border-radius: 2px; font-family: Georgia, 'Century Schoolbook', Cambria, serif; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; font-weight: 700; }
	.se-encoder h2 { color: #FAF8F3; }
	.se-encoder h2 em { font-style: normal; color: #FFE59A; font-family: 'JetBrains Mono', ui-monospace, monospace; }
	.se-chips { display: flex; gap: 6px; margin: 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; }
	.se-encoder .se-hero .se-chips span { padding: 1px 7px; border: 1px solid rgba(201, 168, 106, 0.65); border-radius: 2px; color: #FFE59A; }
	.se-status { min-height: 16px; margin: 6px 24px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #166534; }
	.se-blockout-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 24px 10px; padding: 8px 10px; background: #FAF8F3; border: 1px solid #1A1917; border-radius: 2px; }
	.se-blockout-label { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #141312; padding: 0; border: 0; background: transparent; white-space: nowrap; }
	.se-blockout-bar input[type='text'] { flex: 1; min-width: 240px; padding: 6px 9px; border: 1px solid #1A1917; border-radius: 2px; background: #FFFFFF; color: #141312; font-size: 12px; }
	.se-blockout-meta { margin: -4px 24px 10px; padding: 5px 10px; border-left: 3px solid #67140F; background: #F4F1EA; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #141312; }
	.se-blockout-error { margin: -4px 24px 10px; padding: 6px 10px; border: 1px solid #67140F; border-radius: 2px; background: #FAECEB; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #67140F; }
	.se-columns { display: grid; grid-template-columns: minmax(0, 1fr) 332px; gap: 14px; align-items: start; padding: 0 24px; }
	@media (max-width: 1000px) { .se-columns { grid-template-columns: minmax(0, 1fr); } }
	.se-main, aside { display: flex; flex-direction: column; gap: 12px; }
	.se-card { padding: 12px; background: #FAF8F3; border: 1px solid #1A1917; border-radius: 2px; box-shadow: none; }
	.se-viewport { overflow: hidden; border: 1px solid #1A1917; border-radius: 2px; background: #1A1917; box-shadow: none; }
	.se-viewbar { display: flex; justify-content: space-between; padding: 6px 12px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; letter-spacing: 0.04em; color: #FAF8F3; border-bottom: 1px solid rgba(201, 168, 106, 0.4); }
	.se-encoder .se-viewbar span { color: #FAF8F3; }
	.se-screen { position: relative; }
	canvas { display: block; width: 100%; aspect-ratio: 16 / 9; max-height: 44vh; }
	.se-hud { position: absolute; padding: 2px 7px; border: 1px solid rgba(201, 168, 106, 0.45); border-radius: 2px; background: rgba(20, 19, 18, 0.86); font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
	.se-encoder .se-hud { color: #FAF8F3; }
	.se-left { left: 10px; bottom: 10px; }
	.se-right { right: 10px; bottom: 10px; }
	.se-top { right: 10px; top: 10px; }
	.se-error { margin: 0; padding: 10px; color: #ffd7d7; }
	button { padding: 6px 11px; border: 1px solid #1A1917; border-radius: 2px; background: #FAF8F3; color: #141312; font-size: 12px; font-weight: 600; cursor: pointer; box-shadow: none; }
	button:hover { background: #F4F1EA; }
	button:focus-visible, input:focus-visible { outline: 2px solid #67140F; outline-offset: 2px; }
	.se-encoder button.se-primary { background: #67140F !important; border-color: #C9A86A !important; color: #FAF8F3 !important; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; font-size: 11px; }
	.se-encoder button.se-primary:hover { background: #7D1B14 !important; }
	.se-encoder button.se-play { background: #1A1917 !important; border-color: #1A1917 !important; color: #FAF8F3 !important; min-width: 146px; }
	.se-encoder button.se-play:hover { background: #67140F !important; border-color: #67140F !important; }
	.se-transport { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.se-meta { margin-left: auto; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #483D36; font-variant-numeric: tabular-nums; }
	input[type='range'] { width: 100%; margin: 10px 0; accent-color: #67140F; }
	.se-keyframes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
	.se-keyframe { display: flex; flex-direction: column; gap: 3px; padding: 6px; text-align: left; background: #F4F1EA; border: 1px solid #1A1917; border-radius: 2px; }
	.se-keyframe.se-active { border: 1px solid #67140F !important; border-left: 3px solid #67140F !important; background: #1A1917 !important; color: #FAF8F3 !important; }
	.se-encoder .se-keyframe.se-active :is(b, span) { color: #FAF8F3; }
	.se-encoder .se-keyframe.se-active .se-row { color: #FFE59A; }
	.se-keyframe img { width: 100%; aspect-ratio: 16 / 9; border: 1px solid #1A1917; border-radius: 2px; display: block; }
	.se-row { display: flex; align-self: stretch; justify-content: space-between; gap: 6px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; color: #483D36; }
	dl { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 0; }
	dl div { padding: 6px 8px; border: 1px solid #1A1917; border-radius: 2px; background: #F4F1EA; }
	dl .se-wide { grid-column: 1 / -1; }
	dt { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; text-transform: uppercase; color: #6B6150; }
	.se-encoder dt { color: #6B6150; }
	dd { margin: 2px 0 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
	.se-scenery { width: 100%; margin-bottom: 8px; background: #F4F1EA; }
	ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
	label { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border: 1px solid rgba(26, 25, 23, 0.35); border-radius: 2px; background: #FAF8F3; font-size: 12px; cursor: pointer; }
	label:hover { background: #F4F1EA; border-color: #1A1917; }
	.se-name { flex: 1; }
	.se-tag { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 9px; letter-spacing: 0.04em; color: #6B6150; }
	.se-encoder .se-tag { color: #6B6150; }
	.se-encoder .se-tag.se-illustrative { color: #67140F; font-weight: 700; }
	.se-grade { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 0; padding: 0; border: 0; font-size: 11px; }
	.se-small { margin: 8px 0 0; padding-left: 8px; border-left: 3px solid #67140F; font-size: 11px; color: #483D36; }
	.se-bsp-order { font-size: 10px; line-height: 1.45; word-break: break-word; font-weight: 600; }
</style>
