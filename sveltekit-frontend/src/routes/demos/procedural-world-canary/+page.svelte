<script lang="ts">
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import {
		generateBoxMeshV1,
		rankSpatialAssetCandidatesV1,
	} from '$lib/spatial/procedural-world-primitives-v1.js';
	import {
		BUILDING_DESCRIPTOR_BYTES_V1,
		packBuildingDescriptor32bV1,
		WORLD_PACKET_TARGET_BYTES_V1,
		type BuildingDescriptorV1,
	} from '$lib/spatial/chr3d-world-tile-codec-v1.js';
	import {
		buildFlatBvhV1,
		raycastFlatBvhV1,
		type Aabb3V1,
	} from '$lib/spatial/procedural-world-bvh-v1.js';
	import { encodeCompactMeshV1 } from '$lib/spatial/mesh-delta-codec-v1.js';
	import {
		chrIndexPixelsToRgbaV1,
		createToonMaterialV1,
		sanitizeNormalsV1
	} from '$lib/splat/toon-material-three-v1.js';
	import {
		CHR_BANK_TEXTURE_HEIGHT_V1,
		CHR_BANK_TEXTURE_WIDTH_V1,
		chrBankToIndexPixelsV1
	} from '$lib/atlas/chr-bank-texture-v1.js';
	import { CHR_BANK_BYTES, CHR_BANK_TILES } from '$lib/atlas/chr-glyph-atlas-v1.js';
	import { NES_PALETTE } from '$lib/config/retro-console-palettes.js';
	import {
		addSceneVariantV1,
		createSceneImportSnapshotV1,
		createSceneVariantRegistryV1,
		detectRendererBackendV1,
		type ActualRendererBackendV1,
	} from '$lib/spatial/scene-variant-manifest-v1.js';
	import {
		LEGACY_CHR_BANK_RGBA_BYTES_V1,
		SHARED_WINDOW_TEXTURE_BYTES_V1,
		acquireSharedWindowTextureV1,
		buildBuildingWindowInstancesV1,
		createSharedWindowMaterialV1,
		type BuildingWindowBoxV1,
	} from '$lib/spatial/shared-window-asset-v1.js';

	const demoSnapshot = createSceneImportSnapshotV1({
		snapshotId: 'snap-psw10-canary',
		sourceRef: 'fixtures/psw10-synthetic-neighborhood',
		sourceRevision: 'sha256:e4d96a9fadc64a2ce28c82e931f5023be5f16c2fe62bc20521b17256418c2148',
		inputSha256: 'sha256:afa1135cf4e63a93588a9550c819a0cee1bd86200d1c9b5bf49bea2c5b40e35d',
		sourceClass: 0,
	});
	const demoRegistry = addSceneVariantV1(createSceneVariantRegistryV1(demoSnapshot), {
		variantId: 'var-baseline-829145',
		seed: 829145,
		label: '100-building baseline',
		sourceClass: 0,
		configDigest: 'sha256:34691d2845de3b3caeea918baef876e31332b8d93074834135a2e26c4bedfd2b',
	});

	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let toonEnabled = $state(true);
	let facadeMode = $state<'glass' | 'chr'>('glass');
	let buildingCount = $state(100);
	let windowPaneCount = $state(0);
	let selectedInfo = $state<string>('Click a building to inspect (BVH raycast)');
	let queryText = $state('small living room with gray sofa, coffee table and wooden floor');
	let fps = $state<number>(0);
	let packetBytes = $state<number>(0);
	let a1dmBytes = $state<number>(0);
	let actualBackend = $state<ActualRendererBackendV1>('unknown');
	let renderError = $state<string | null>(null);

	const packetPct = $derived(((packetBytes / WORLD_PACKET_TARGET_BYTES_V1) * 100).toFixed(2));
	const windowSavingsPct = (
		(1 - SHARED_WINDOW_TEXTURE_BYTES_V1 / LEGACY_CHR_BANK_RGBA_BYTES_V1) *
		100
	).toFixed(1);

	const assetMatches = $derived.by(() => {
		const q = queryText.toLowerCase();
		const hit = (words: string[]) =>
			words.filter((w) => q.includes(w)).length / Math.max(1, words.length);
		return rankSpatialAssetCandidatesV1([
			{ assetId: 'room_apartment_living_v1', dictionaryRevision: 'chr3d-dict-v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: hit(['living', 'room', 'apartment']), lexicalScore: hit(['living', 'room']), ontologyScore: 0.8, dimensionScore: 1, contextScore: q.includes('living') ? 1 : 0.4, memoryCost: 0.15 },
			{ assetId: 'furn_sofa_gray_v1', dictionaryRevision: 'chr3d-dict-v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: hit(['sofa', 'couch', 'gray']), lexicalScore: hit(['sofa', 'gray']), ontologyScore: 0.8, dimensionScore: 1, contextScore: q.includes('living') ? 0.9 : 0.4, memoryCost: 0.25 },
			{ assetId: 'furn_coffee_table_rect_v1', dictionaryRevision: 'chr3d-dict-v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: hit(['coffee', 'table', 'wood']), lexicalScore: hit(['coffee', 'table']), ontologyScore: 0.8, dimensionScore: 1, contextScore: q.includes('living') ? 0.9 : 0.4, memoryCost: 0.12 },
			{ assetId: 'mat_wood_floor_v1', dictionaryRevision: 'chr3d-dict-v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: hit(['wood', 'wooden', 'floor']), lexicalScore: hit(['wooden', 'floor']), ontologyScore: 0.8, dimensionScore: 1, contextScore: 0.6, memoryCost: 0.05 },
		]).accepted;
	});

	let instancedMeshRef: THREE.InstancedMesh | null = null;
	let windowMeshRef: THREE.InstancedMesh | null = null;
	let stdMatRef: THREE.MeshStandardMaterial | null = null;
	let toonMatRef: THREE.MeshToonMaterial | null = null;
	let chrToonMatRef: THREE.MeshToonMaterial | null = null;
	let bvhRef: ReturnType<typeof buildFlatBvhV1> | null = null;
	let descriptorsRef: BuildingDescriptorV1[] = [];
	let cameraRef: THREE.PerspectiveCamera | null = null;

	function rebuildMaterial() {
		if (!instancedMeshRef || !stdMatRef || !toonMatRef || !chrToonMatRef) return;
		if (!toonEnabled) {
			instancedMeshRef.material = stdMatRef;
		} else {
			instancedMeshRef.material = facadeMode === 'chr' ? chrToonMatRef : toonMatRef;
		}
		if (windowMeshRef) {
			windowMeshRef.visible = facadeMode === 'glass';
		}
	}

	function handleToggleToon() {
		toonEnabled = !toonEnabled;
		rebuildMaterial();
	}

	function handleToggleFacade() {
		facadeMode = facadeMode === 'glass' ? 'chr' : 'glass';
		rebuildMaterial();
	}

	function handleCanvasClick(ev: MouseEvent) {
		if (!canvasEl || !cameraRef || !bvhRef) return;
		const rect = canvasEl.getBoundingClientRect();
		const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
		const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
		const raycaster = new THREE.Raycaster();
		raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), cameraRef);
		const o = raycaster.ray.origin;
		const d = raycaster.ray.direction;
		const hit = raycastFlatBvhV1(bvhRef, { ox: o.x, oy: o.y, oz: o.z, dx: d.x, dy: d.y, dz: d.z });
		if (hit && descriptorsRef[hit.id]) {
			const b = descriptorsRef[hit.id];
			selectedInfo = `building#${b.buildingId} · floors=${b.floors} · h=${(b.heightCm / 100).toFixed(1)}m · source=SYNTHETIC · BVH tests=${hit.tests}`;
		} else {
			selectedInfo = 'No hit — click directly on a building';
		}
	}

	onMount(() => {
		if (!canvasEl) return;
		let renderer: THREE.WebGLRenderer;
		try {
			renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true });
		} catch (e) {
			renderError = e instanceof Error ? e.message : String(e);
			return;
		}
		const width = canvasEl.clientWidth || 960;
		const height = canvasEl.clientHeight || 480;
		renderer.setSize(width, height, false);
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		actualBackend = detectRendererBackendV1(renderer);

		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0x0c0e16);

		const camera = new THREE.PerspectiveCamera(48, width / height, 0.5, 600);
		camera.position.set(85, 65, 115);
		camera.lookAt(0, 8, 0);
		cameraRef = camera;

		scene.add(new THREE.AmbientLight(0xdbeafe, 0.55));
		const sun = new THREE.DirectionalLight(0xfffbeb, 1.15);
		sun.position.set(70, 120, 50);
		scene.add(sun);

		const grid = new THREE.GridHelper(180, 18, 0x38bdf8, 0x1e293b);
		scene.add(grid);

		// Build archetype geometry + sanitize normals + measure exact A1DM compact bytes
		const archetype = generateBoxMeshV1(1, 1, 1, 0);
		sanitizeNormalsV1(archetype.normals);
		const a1dm = encodeCompactMeshV1(archetype);
		a1dmBytes = a1dm.byteLength;

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(archetype.positions, 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(archetype.normals, 3));
		geo.setAttribute('uv', new THREE.BufferAttribute(archetype.uvs, 2));
		geo.setIndex(new THREE.BufferAttribute(archetype.indices, 1));

		stdMatRef = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
		// PSW-14: direct 8 KiB CHR bank -> chrBankToIndexPixelsV1 -> chrIndexPixelsToRgbaV1 -> DataTexture
		const chrBank = new Uint8Array(CHR_BANK_BYTES);
		const facadeLo = [0xff, 0x81, 0xbd, 0xbd, 0x81, 0xff, 0x99, 0x99];
		const facadeHi = [0x00, 0x00, 0x3c, 0x3c, 0x00, 0x00, 0x18, 0x18];
		for (let t = 0; t < CHR_BANK_TILES; t++) {
			const base = t * 16;
			for (let r = 0; r < 8; r++) {
				chrBank[base + r] = facadeLo[r]!;
				chrBank[base + 8 + r] = facadeHi[r]!;
			}
		}
		const hexNum = (h: string) => parseInt(h.replace('#', ''), 16);
		const chrPalette: [number, number, number, number] = [
			hexNum(NES_PALETTE.colors.foreground),
			hexNum(NES_PALETTE.colors.accent[0] ?? '#7C7C7C'),
			hexNum(NES_PALETTE.colors.secondary),
			hexNum(NES_PALETTE.colors.warning)
		];
		const chrRgba = chrIndexPixelsToRgbaV1(chrBankToIndexPixelsV1(chrBank), chrPalette);
		const chrTex = new THREE.DataTexture(
			chrRgba,
			CHR_BANK_TEXTURE_WIDTH_V1,
			CHR_BANK_TEXTURE_HEIGHT_V1,
			THREE.RGBAFormat
		);
		chrTex.flipY = false;
		chrTex.minFilter = THREE.NearestFilter;
		chrTex.magFilter = THREE.NearestFilter;
		chrTex.generateMipmaps = false;
		chrTex.needsUpdate = true;
		toonMatRef = createToonMaterialV1({ bands: 4, color: 0xffffff });
		chrToonMatRef = createToonMaterialV1({ bands: 4, color: 0xffffff, map: chrTex });

		const cols = 10;
		const rows = Math.ceil(buildingCount / cols);
		const mesh = new THREE.InstancedMesh(
			geo,
			toonEnabled ? (facadeMode === 'chr' ? chrToonMatRef : toonMatRef) : stdMatRef,
			buildingCount
		);
		instancedMeshRef = mesh;

		const dummy = new THREE.Object3D();
		const color = new THREE.Color();
		const palette = [
			NES_PALETTE.colors.secondary,
			NES_PALETTE.colors.tertiary,
			NES_PALETTE.colors.warning,
			NES_PALETTE.colors.primary,
			...NES_PALETTE.colors.accent.slice(0, 4)
		];
		const aabbs: Aabb3V1[] = [];
		const descriptors: BuildingDescriptorV1[] = [];
		const windowBoxes: BuildingWindowBoxV1[] = [];
		let totalDescBytes = 0;

		for (let i = 0; i < buildingCount; i++) {
			const gx = i % cols;
			const gz = Math.floor(i / cols);
			const h = 4 + ((i * 7 + gx * 3 + gz * 5) % 26);
			const w = 7 + (i % 3);
			const d = 7 + ((i + 1) % 3);
			const x = (gx - (cols - 1) / 2) * 14;
			const z = (gz - (rows - 1) / 2) * 14;
			dummy.position.set(x, h / 2, z);
			dummy.scale.set(w, h, d);
			dummy.updateMatrix();
			mesh.setMatrixAt(i, dummy.matrix);
			color.set(palette[i % palette.length]!);
			mesh.setColorAt(i, color);

			const desc: BuildingDescriptorV1 = {
				buildingId: i + 1,
				tileX: gx,
				tileY: gz,
				localXMm: Math.round((x + 100) * 100),
				localZMm: Math.round((z + 100) * 100),
				heightCm: Math.round(h * 100),
				floors: Math.max(1, Math.round(h / 3)),
				roofArchetype: i % 4,
				facadeDictId: i % 8,
				paletteId: i % palette.length,
				sourceClass: 0,
				yawQ16: 0,
				roomTemplateId: i % 16,
				seed: 829145 + i,
			};
			descriptors.push(desc);
			windowBoxes.push({ x, z, width: w, depth: d, height: h, floors: desc.floors });
			totalDescBytes += packBuildingDescriptor32bV1(desc).byteLength;
			aabbs.push({ id: i, minX: x - w / 2, minY: 0, minZ: z - d / 2, maxX: x + w / 2, maxY: h, maxZ: z + d / 2 });
		}
		mesh.instanceMatrix.needsUpdate = true;
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		scene.add(mesh);

		// Shared 4,096 B blue-glass window asset (reused with CatalogMiniPreview3D.svelte sedan windows)
		// rendered in ONE single InstancedMesh draw call across all 100 buildings.
		const windowTexHandle = acquireSharedWindowTextureV1();
		const windowGeo = new THREE.PlaneGeometry(1, 1);
		const windowMat = createSharedWindowMaterialV1(windowTexHandle.texture, {
			opacity: 0.84,
			polygonOffset: true
		});
		const windowTransforms = buildBuildingWindowInstancesV1(windowBoxes, {
			maxRowsPerBuilding: 5,
			colsPerFace: 2,
			faceOffsetM: 0.05
		});
		windowPaneCount = windowTransforms.length;
		const windowMesh = new THREE.InstancedMesh(windowGeo, windowMat, windowTransforms.length);
		windowMesh.visible = facadeMode === 'glass';
		const winDummy = new THREE.Object3D();
		for (let i = 0; i < windowTransforms.length; i++) {
			const wt = windowTransforms[i]!;
			winDummy.position.set(wt.x, wt.y, wt.z);
			winDummy.rotation.set(0, wt.rotY, 0);
			winDummy.scale.set(wt.scaleX, wt.scaleY, 1);
			winDummy.updateMatrix();
			windowMesh.setMatrixAt(i, winDummy.matrix);
		}
		windowMesh.instanceMatrix.needsUpdate = true;
		windowMeshRef = windowMesh;
		scene.add(windowMesh);

		descriptorsRef = descriptors;
		bvhRef = buildFlatBvhV1(aabbs);
		packetBytes = a1dm.byteLength + totalDescBytes;

		let raf = 0;
		let frames = 0;
		let lastTs = performance.now();
		let angle = 0;
		const tick = (now: number) => {
			angle += 0.0025;
			camera.position.set(Math.sin(angle) * 125, 62, Math.cos(angle) * 125);
			camera.lookAt(0, 8, 0);
			renderer.render(scene, camera);
			frames++;
			if (now - lastTs >= 500) {
				fps = Math.round((frames * 1000) / (now - lastTs));
				frames = 0;
				lastTs = now;
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);

		return () => {
			cancelAnimationFrame(raf);
			geo.dispose();
			windowGeo.dispose();
			windowMat.dispose();
			windowTexHandle.release();
			stdMatRef?.dispose();
			chrTex.dispose();
			toonMatRef?.gradientMap?.dispose();
			toonMatRef?.dispose();
			chrToonMatRef?.gradientMap?.dispose();
			chrToonMatRef?.dispose();
			renderer.dispose();
		};
	});
</script>

<main class="min-h-screen bg-[#0c0e16] p-6 font-mono text-slate-100">
	<header class="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 pb-3">
		<div>
			<p class="text-xs uppercase tracking-widest text-sky-400">PSW-10 · Procedural Spatial World Canary</p>
			<h1 class="text-xl font-bold" style="color: #f1f5f9;">100-Building Instanced Neighborhood (SYNTHETIC)</h1>
		</div>
		<div class="flex flex-wrap gap-2 text-xs">
			<span class="rounded border border-amber-500/60 bg-amber-950/70 px-2 py-1 text-amber-200">sourceClass=SYNTHETIC</span>
			<span class="rounded border border-slate-500/60 bg-slate-900 px-2 py-1 text-slate-200">backend={actualBackend}</span>
			<span class="rounded border border-slate-500/60 bg-slate-900 px-2 py-1 text-slate-200">v{demoRegistry.variants[0]?.variantNo}·seed={demoRegistry.variants[0]?.seed}</span>
			<span class="rounded border border-emerald-500/60 bg-emerald-950/70 px-2 py-1 text-emerald-200">canonicalAuthority=false</span>
			<button
				type="button"
				onclick={handleToggleToon}
				class="rounded border border-sky-400 bg-sky-950 px-3 py-1 text-sky-100 hover:bg-sky-900"
			>
				Toon: {toonEnabled ? 'ON' : 'OFF'}
			</button>
			<button
				type="button"
				onclick={handleToggleFacade}
				class="rounded border border-emerald-400 bg-emerald-950 px-3 py-1 text-emerald-100 hover:bg-emerald-900"
			>
				Facade: {facadeMode === 'glass' ? 'Shared Glass (4 KB)' : 'CHR Bank (128 KB)'}
			</button>
		</div>
	</header>

	<section class="mb-4 grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Serialized Packet ({buildingCount} × {BUILDING_DESCRIPTOR_BYTES_V1} B)</div>
			<div class="mt-1 text-base font-bold text-emerald-300">{packetBytes.toLocaleString()} B ({packetPct}%)</div>
		</div>
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Window Texture Asset</div>
			<div class="mt-1 text-base font-bold text-sky-300">
				{#if facadeMode === 'glass'}
					{SHARED_WINDOW_TEXTURE_BYTES_V1.toLocaleString()} B (-{windowSavingsPct}%) · {windowPaneCount} panes
				{:else}
					{LEGACY_CHR_BANK_RGBA_BYTES_V1.toLocaleString()} B (CHR 256×128)
				{/if}
			</div>
		</div>
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Draw Calls & Archetype</div>
			<div class="mt-1 text-base font-bold text-slate-100">
				{facadeMode === 'glass' ? '2 draws' : '1 draw'} · A1DM {a1dmBytes} B
			</div>
		</div>
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Live Frame Rate</div>
			<div class="mt-1 text-base font-bold text-amber-300">{fps} FPS</div>
		</div>
	</section>

	{#if renderError}
		<div class="mb-4 rounded border border-red-500 bg-red-950 p-3 text-sm text-red-200">WebGL Error: {renderError}</div>
	{/if}

	<div class="relative mb-4 overflow-hidden rounded border border-slate-700 bg-slate-950">
		<canvas
			bind:this={canvasEl}
			onclick={handleCanvasClick}
			class="h-[460px] w-full cursor-crosshair"
			aria-label="100-building synthetic neighborhood canvas"
		></canvas>
		<div class="border-t border-slate-700 bg-slate-900/90 px-3 py-2 text-xs text-slate-200">
			BVH Pick: <span class="text-sky-300">{selectedInfo}</span>
		</div>
	</div>

	<section class="rounded border border-slate-700 bg-slate-900 p-4">
		<h2 class="mb-2 text-sm font-semibold uppercase tracking-wider" style="color: #e2e8f0;">
			Text-to-Mesh Asset Retrieval (Separate Spatial Ranking Contract)
		</h2>
		<input
			type="text"
			bind:value={queryText}
			class="mb-3 w-full rounded border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-slate-100"
		/>
		<ul class="grid grid-cols-1 gap-2 text-xs md:grid-cols-2">
			{#each assetMatches as item (item.assetId)}
				<li class="flex items-center justify-between rounded border border-slate-700 bg-slate-950 px-3 py-2">
					<span class="text-slate-100">{item.assetId}</span>
					<span class="text-emerald-300">{item.score.toFixed(3)}</span>
				</li>
			{/each}
		</ul>
	</section>
</main>
