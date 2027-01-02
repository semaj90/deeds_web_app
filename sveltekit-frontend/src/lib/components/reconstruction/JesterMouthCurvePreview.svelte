<script lang="ts">
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
	import {
		applyFacialMorphWeightsToMeshV1,
		type FacialExpressionWeightsV1
	} from '$lib/reconstruction/facial-morph-driver-v1.js';
	import {
		atlasFacialMaterialSchemaV1,
		type AtlasFacialMaterialV1
	} from '$lib/reconstruction/facial-material-contract-v1.js';
	import {
		VISEME_IDS_V1,
		VISEME_PRESETS_V1,
		buildMouthCurvePatchV1,
		evaluateCubicBezier3V1,
		type VisemeIdV1
	} from '$lib/reconstruction/mouth-curve-contract-v1.js';
	import {
		decodeMorphWeightsV1,
		encodeMorphWeightsV1,
		type MorphWeightCodecKindV1
	} from '$lib/reconstruction/morph-weight-codec-v1.js';
	import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
	import {
		packMorphTargetsToDataArrayTextureV1,
		type PackedMorphDeltaTextureV1
	} from '$lib/reconstruction/morph-delta-texture-packer-v1.js';

	const GLB_URL = '/parent-atlas/jester-morph-v1/jester-head.glb';
	const WEIGHT_KEYS: readonly (keyof FacialExpressionWeightsV1)[] = [
		'blinkLeft',
		'blinkRight',
		'mouthOpen',
		'smile',
		'browRaise'
	];

	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let loadState = $state<'loading' | 'ready' | 'error'>('loading');
	let errorMessage = $state('');

	let activeViseme = $state<VisemeIdV1>('REST');
	let blinkLeft = $state(0);
	let blinkRight = $state(0);
	let mouthOpen = $state(0);
	let smile = $state(0);
	let browRaise = $state(0);
	let mouthWidth = $state(1.0);
	let codec = $state<MorphWeightCodecKindV1>('UINT8');

	let morphedMeshCount = $state(0);
	let staticMeshCount = $state(0);
	let poseRevision = $state(0);
	let appliedTargets = $state(0);
	let bvhDistance = $state<number | null>(null);
	let bruteDistance = $state<number | null>(null);
	let rayDelta = $state<number | null>(null);
	let materialContract = $state<AtlasFacialMaterialV1 | null>(null);
	let atlasStats = $state<{
		format: string;
		layers: number;
		width: number;
		height: number;
		byteLength: number;
		rawFp32EquivalentBytes: number;
	} | null>(null);

	let headMesh: THREE.Mesh | null = null;
	let packedAtlas: PackedMorphDeltaTextureV1 | null = null;
	let bvhManager: SpatialBvhManagerV1 | null = null;
	let renderer: THREE.WebGLRenderer | null = null;
	let scene: THREE.Scene | null = null;
	let camera: THREE.PerspectiveCamera | null = null;
	let rafId = 0;

	const weightsArray = $derived([blinkLeft, blinkRight, mouthOpen, smile, browRaise]);

	const curvePatch = $derived(
		buildMouthCurvePatchV1({
			viseme: activeViseme,
			opening: mouthOpen,
			smile,
			width: mouthWidth
		})
	);

	function toSvgPath(controls: typeof curvePatch.upper): string {
		const pts: string[] = [];
		const steps = 24;
		for (let i = 0; i <= steps; i++) {
			const [x, y] = evaluateCubicBezier3V1(i / steps, controls);
			const sx = 120 + x * 1700;
			const sy = 60 - y * 1700;
			pts.push(`${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`);
		}
		return pts.join(' ');
	}

	const upperPath = $derived(toSvgPath(curvePatch.upper));
	const lowerPath = $derived(toSvgPath(curvePatch.lower));

	const codecReadout = $derived.by(() => {
		const packed = encodeMorphWeightsV1(weightsArray, codec);
		const decoded = decodeMorphWeightsV1(packed, WEIGHT_KEYS.length, codec);
		let maxErr = 0;
		for (let i = 0; i < WEIGHT_KEYS.length; i++) {
			const err = Math.abs(decoded[i]! - weightsArray[i]!);
			if (err > maxErr) maxErr = err;
		}
		const hex = Array.from(packed)
			.map((b) => b.toString(16).padStart(2, '0').toUpperCase())
			.join(' ');
		return { byteLength: packed.byteLength, hex, maxErr };
	});

	function measureAndApplyPose(): void {
		if (!headMesh || !bvhManager) return;
		const res = applyFacialMorphWeightsToMeshV1(headMesh, {
			blinkLeft,
			blinkRight,
			mouthOpen,
			smile,
			browRaise
		});
		appliedTargets = res.appliedCount;
		bvhManager.refit();
		poseRevision = bvhManager.poseRevision;
		updateRaycastReadout();
		if (renderer && scene && camera) {
			renderer.render(scene, camera);
		}
	}

	function updateRaycastReadout(): void {
		if (!headMesh || !bvhManager) return;
		const raycaster = new THREE.Raycaster(
			new THREE.Vector3(0, 0, 1.0),
			new THREE.Vector3(0, 0, -1)
		);
		const bvhHits = bvhManager.raycast(raycaster);
		const bruteHits = raycaster.intersectObject(headMesh, false);
		const dBvh = bvhHits[0]?.distance ?? null;
		const dBrute = bruteHits[0]?.distance ?? null;
		bvhDistance = dBvh;
		bruteDistance = dBrute;
		rayDelta = dBvh !== null && dBrute !== null ? Math.abs(dBvh - dBrute) : null;
	}

	function selectViseme(id: VisemeIdV1): void {
		const preset = VISEME_PRESETS_V1[id];
		activeViseme = id;
		blinkLeft = preset.expression.blinkLeft;
		blinkRight = preset.expression.blinkRight;
		mouthOpen = preset.expression.mouthOpen;
		smile = preset.expression.smile;
		browRaise = preset.expression.browRaise;
		mouthWidth = preset.width;
		measureAndApplyPose();
	}

	function onSliderInput(): void {
		measureAndApplyPose();
	}

	onMount(() => {
		let disposed = false;

		async function init(): Promise<void> {
			if (!canvasEl) return;
			try {
				materialContract = atlasFacialMaterialSchemaV1.parse({
					schema: 'atlas.facial-material.v1',
					assetId: 'jester-head',
					topologyRevision: 'blender-5.0.1-v1',
					representationRevision: 'glb-morph5-v1',
					baseColor: [0.85, 0.72, 0.62],
					roughness: 0.65,
					metallic: 0,
					lipMaskTextureId: 'lip-mask-demo-v1',
					deformationOwner: 'CPU_MORPH',
					provenance: 'DEMONSTRATIVE_ONLY',
					canonicalAuthority: false
				});

				const resp = await fetch(GLB_URL);
				if (!resp.ok) throw new Error(`GLB_FETCH_FAILED:${resp.status}`);
				const ab = await resp.arrayBuffer();
				if (disposed) return;

				const gltf = await new GLTFLoader().parseAsync(ab, '');
				if (disposed) return;

				let found: THREE.Mesh | null = null;
				gltf.scene.traverse((obj) => {
					if (!found && obj instanceof THREE.Mesh) found = obj;
				});
				if (!found) throw new Error('GLB_NO_MESH');
				headMesh = found;

				const mgr = new SpatialBvhManagerV1();
				const inv = mgr.build(gltf.scene);
				bvhManager = mgr;
				morphedMeshCount = inv.morphedMeshCount;
				staticMeshCount = inv.staticMeshCount;
				poseRevision = inv.poseRevision;

				if (headMesh.geometry.morphAttributes.position?.length) {
					const atlas = packMorphTargetsToDataArrayTextureV1(
						headMesh.geometry,
						headMesh.morphTargetDictionary
					);
					packedAtlas = atlas;
					atlasStats = {
						format: atlas.format,
						layers: atlas.layerCount,
						width: atlas.width,
						height: atlas.height,
						byteLength: atlas.byteLength,
						rawFp32EquivalentBytes: atlas.rawFp32EquivalentBytes
					};
				}

				scene = new THREE.Scene();
				scene.background = new THREE.Color(0x0f172a);
				camera = new THREE.PerspectiveCamera(38, 4 / 3, 0.05, 20);
				camera.position.set(0, 0.02, 0.65);
				camera.lookAt(0, 0, 0);

				const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
				keyLight.position.set(0.8, 1.0, 1.5);
				const fillLight = new THREE.AmbientLight(0x94a3b8, 0.9);
				scene.add(keyLight, fillLight, gltf.scene);

				renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true });
				renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
				renderer.setSize(480, 360, false);

				updateRaycastReadout();
				loadState = 'ready';

				const animate = () => {
					if (disposed || !renderer || !scene || !camera) return;
					renderer.render(scene, camera);
					rafId = requestAnimationFrame(animate);
				};
				rafId = requestAnimationFrame(animate);
			} catch (err) {
				errorMessage = err instanceof Error ? err.message : String(err);
				loadState = 'error';
			}
		}

		void init();

		return () => {
			disposed = true;
			if (rafId) cancelAnimationFrame(rafId);
			packedAtlas?.dispose();
			packedAtlas = null;
			bvhManager?.dispose();
			if (headMesh) {
				headMesh.geometry.dispose();
				const mat = headMesh.material;
				if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
				else mat.dispose();
			}
			renderer?.dispose();
		};
	});
</script>

<section class="jester-preview" data-testid="jester-mouth-curve-preview">
	<header class="header">
		<div>
			<h1>Jester Mouth-Curve &amp; Pose-Aware BVH Preview</h1>
			<p class="subtitle">
				Blender 5.0.1 <code>jester-head.glb</code> · <code>atlas.mouth-curve-contract.v1</code> ·
				<code>SpatialBvhManagerV1</code>
			</p>
		</div>
		<span class="badge" data-testid="provenance-badge">DEMONSTRATIVE_ONLY · canonicalAuthority: false</span>
	</header>

	<div class="grid">
		<div class="panel">
			<canvas bind:this={canvasEl} width="480" height="360" class="viewport"></canvas>
			{#if loadState === 'loading'}
				<p class="status">Loading jester-head.glb…</p>
			{:else if loadState === 'error'}
				<p class="status error" data-testid="jester-error">{errorMessage}</p>
			{/if}

			<div class="bvh-readout" data-testid="bvh-readout">
				<div><span>morphedMeshCount</span><strong>{morphedMeshCount}</strong></div>
				<div><span>staticMeshCount</span><strong>{staticMeshCount}</strong></div>
				<div><span>poseRevision</span><strong data-testid="pose-revision">{poseRevision}</strong></div>
				<div><span>appliedTargets</span><strong>{appliedTargets}</strong></div>
				<div><span>BVH hit (m)</span><strong data-testid="bvh-dist">{bvhDistance !== null ? bvhDistance.toFixed(5) : '—'}</strong></div>
				<div><span>Brute hit (m)</span><strong data-testid="brute-dist">{bruteDistance !== null ? bruteDistance.toFixed(5) : '—'}</strong></div>
				<div><span>Ray delta</span><strong data-testid="ray-delta">{rayDelta !== null ? rayDelta.toFixed(6) : '—'}</strong></div>
				<div><span>Owner</span><strong>{materialContract?.deformationOwner ?? '—'}</strong></div>
				{#if atlasStats}
					<div><span>Morph Atlas</span><strong data-testid="morph-atlas-format">{atlasStats.format} · {atlasStats.layers}L ({atlasStats.width}×{atlasStats.height})</strong></div>
					<div><span>Atlas Bytes</span><strong data-testid="morph-atlas-bytes">{atlasStats.byteLength} / {atlasStats.rawFp32EquivalentBytes}</strong></div>
				{/if}
			</div>
		</div>

		<div class="panel controls">
			<div>
				<h2>Viseme Presets (8)</h2>
				<div class="viseme-row">
					{#each VISEME_IDS_V1 as id (id)}
						<button
							type="button"
							class="viseme-btn"
							class:active={activeViseme === id}
							data-testid={`viseme-${id}`}
							onclick={() => selectViseme(id)}
						>
							{id}
						</button>
					{/each}
				</div>
			</div>

			<div class="curve-box">
				<h2>Square-UV Cubic Bézier Lip Curves</h2>
				<svg viewBox="0 0 240 120" class="curve-svg" aria-label="Upper and lower cubic Bézier lip curves">
					<rect x="2" y="2" width="236" height="116" rx="4" fill="#0f172a" stroke="#334155" />
					<line x1="20" y1="60" x2="220" y2="60" stroke="#1e293b" stroke-dasharray="4 4" />
					<path d={upperPath} fill="none" stroke="#38bdf8" stroke-width="2.5" data-testid="bezier-upper-path" />
					<path d={lowerPath} fill="none" stroke="#f472b6" stroke-width="2.5" data-testid="bezier-lower-path" />
				</svg>
			</div>

			<div class="sliders">
				<label><span>mouthOpen ({mouthOpen.toFixed(2)})</span><input type="range" min="0" max="1" step="0.01" bind:value={mouthOpen} oninput={onSliderInput} /></label>
				<label><span>smile ({smile.toFixed(2)})</span><input type="range" min="0" max="1" step="0.01" bind:value={smile} oninput={onSliderInput} /></label>
				<label><span>mouthWidth ({mouthWidth.toFixed(2)})</span><input type="range" min="0.25" max="1.5" step="0.01" bind:value={mouthWidth} oninput={onSliderInput} /></label>
				<label><span>blinkLeft ({blinkLeft.toFixed(2)})</span><input type="range" min="0" max="1" step="0.01" bind:value={blinkLeft} oninput={onSliderInput} /></label>
				<label><span>blinkRight ({blinkRight.toFixed(2)})</span><input type="range" min="0" max="1" step="0.01" bind:value={blinkRight} oninput={onSliderInput} /></label>
				<label><span>browRaise ({browRaise.toFixed(2)})</span><input type="range" min="0" max="1" step="0.01" bind:value={browRaise} oninput={onSliderInput} /></label>
			</div>

			<div class="codec-box" data-testid="codec-readout">
				<div class="codec-header">
					<h2>Morph Weight Codec</h2>
					<div class="codec-tabs">
						{#each ['FP32', 'UINT8', 'UINT4'] as kind (kind)}
							<button
								type="button"
								class="codec-btn"
								class:active={codec === kind}
								data-testid={`codec-${kind}`}
								onclick={() => (codec = kind as MorphWeightCodecKindV1)}
							>
								{kind}
							</button>
						{/each}
					</div>
				</div>
				<div class="codec-meta">
					<span>Bytes: <strong data-testid="codec-bytes">{codecReadout.byteLength}</strong></span>
					<span>Max err: <strong>{codecReadout.maxErr.toFixed(6)}</strong></span>
				</div>
				<code class="hex" data-testid="codec-hex">{codecReadout.hex}</code>
			</div>
		</div>
	</div>
</section>

<style>
	.jester-preview {
		max-width: 1080px;
		margin: 0 auto;
		padding: 1.5rem;
		color: #e2e8f0;
		font-family: ui-sans-serif, system-ui, sans-serif;
	}
	.header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		margin-bottom: 1.25rem;
		flex-wrap: wrap;
	}
	h1 {
		margin: 0;
		font-size: 1.35rem;
	}
	h2 {
		margin: 0 0 0.5rem;
		font-size: 0.85rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: #94a3b8;
	}
	.subtitle {
		margin: 0.25rem 0 0;
		font-size: 0.85rem;
		color: #94a3b8;
	}
	.badge {
		padding: 0.25rem 0.6rem;
		border-radius: 4px;
		background: #422006;
		border: 1px solid #d97706;
		color: #fcd34d;
		font-size: 0.72rem;
		font-weight: 600;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
		gap: 1rem;
	}
	.panel {
		background: #1e293b;
		border: 1px solid #334155;
		border-radius: 8px;
		padding: 1rem;
	}
	.viewport {
		width: 100%;
		height: auto;
		display: block;
		border-radius: 6px;
		background: #0f172a;
	}
	.status {
		margin: 0.5rem 0 0;
		font-size: 0.8rem;
		color: #94a3b8;
	}
	.status.error {
		color: #f87171;
	}
	.bvh-readout {
		margin-top: 0.75rem;
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 0.4rem 0.75rem;
		font-size: 0.78rem;
	}
	.bvh-readout div {
		display: flex;
		justify-content: space-between;
		padding: 0.25rem 0.4rem;
		background: #0f172a;
		border-radius: 4px;
	}
	.bvh-readout span {
		color: #94a3b8;
	}
	.controls {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.viseme-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.viseme-btn,
	.codec-btn {
		padding: 0.35rem 0.65rem;
		border-radius: 4px;
		border: 1px solid #475569;
		background: #0f172a;
		color: #e2e8f0;
		cursor: pointer;
		font-size: 0.78rem;
		font-weight: 600;
	}
	.viseme-btn.active,
	.codec-btn.active {
		background: #0284c7;
		border-color: #38bdf8;
		color: #ffffff;
	}
	.curve-svg {
		width: 100%;
		height: 120px;
		display: block;
	}
	.sliders {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 0.5rem 0.75rem;
		font-size: 0.78rem;
	}
	.sliders label {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.codec-box {
		background: #0f172a;
		border: 1px solid #334155;
		border-radius: 6px;
		padding: 0.65rem;
	}
	.codec-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.4rem;
	}
	.codec-header h2 {
		margin: 0;
	}
	.codec-tabs {
		display: flex;
		gap: 0.25rem;
	}
	.codec-meta {
		display: flex;
		justify-content: space-between;
		font-size: 0.78rem;
		margin-bottom: 0.35rem;
	}
	.hex {
		display: block;
		font-size: 0.75rem;
		word-break: break-all;
		color: #7dd3fc;
	}
</style>
