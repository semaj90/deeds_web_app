<script lang="ts">
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import MaterialLabPanel from '$lib/components/reconstruction/MaterialLabPanel.svelte';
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
		SHARED_WINDOW_TEXTURE_BYTES_V1,
		acquireSharedWindowTextureV1,
		buildBuildingWindowInstancesV1,
		createSharedWindowMaterialV1,
		type BuildingWindowBoxV1,
	} from '$lib/spatial/shared-window-asset-v1.js';
	import {
		FACADE_TOURNAMENT_VARIANTS_V1,
		classifyFacadeLodV1,
		createProceduralFacadeMaterialV1,
		type FacadeLodTierV1,
		type FacadeTournamentVariantIdV1,
	} from '$lib/spatial/facade-lod-shader-v1.js';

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
	let activeVariant = $state<FacadeTournamentVariantIdV1>('E_procedural_facade_4kb');
	let buildingCount = $state(100);
	let windowPaneCount = $state(0);
	let drawCalls = $state(1);
	let instanceBufferBytes = $state(0);
	let textureBytes = $state(0);
	let selectedInfo = $state<string>('Click a building to inspect (BVH raycast)');
	let queryText = $state('small living room with gray sofa, coffee table and wooden floor');
	let fps = $state<number>(0);
	let packetBytes = $state<number>(0);
	let a1dmBytes = $state<number>(0);
	let actualBackend = $state<ActualRendererBackendV1>('unknown');
	let renderError = $state<string | null>(null);

	const packetPct = $derived(((packetBytes / WORLD_PACKET_TARGET_BYTES_V1) * 100).toFixed(2));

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

	let refreshScene: (() => void) | null = null;
	let benchmarking = false;
	let bvhRef: ReturnType<typeof buildFlatBvhV1> | null = null;
	let descriptorsRef: BuildingDescriptorV1[] = [];
	let cameraRef: THREE.PerspectiveCamera | null = null;

	function applyActiveVariant() {
		if (!benchmarking) refreshScene?.();
	}

	function handleSelectVariant(id: FacadeTournamentVariantIdV1) {
		if (benchmarking) return;
		activeVariant = id;
		applyActiveVariant();
	}

	function handleToggleToon() {
		if (benchmarking) return;
		toonEnabled = !toonEnabled;
		applyActiveVariant();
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
		const params = new URLSearchParams(window.location.search);
		const qVar = params.get('variant');
		const freezeCamera = params.get('freeze') === '1';
		const closeView = params.get('view') === 'near';
		const cohort = Number(params.get('buildings'));
		buildingCount = cohort === 1000 || cohort === 10000 ? cohort : 100;
		if (qVar && FACADE_TOURNAMENT_VARIANTS_V1.some((x) => x.id === qVar)) {
			activeVariant = qVar as FacadeTournamentVariantIdV1;
		}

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
		if (closeView) {
			camera.position.set(7, 8, 84);
			camera.lookAt(7, 7, 63);
		} else {
			camera.position.set(0, 62, 125);
			camera.lookAt(0, 8, 0);
		}
		cameraRef = camera;

		scene.add(new THREE.AmbientLight(0xdbeafe, 0.55));
		const sun = new THREE.DirectionalLight(0xfffbeb, 1.15);
		sun.position.set(70, 120, 50);
		scene.add(sun);

		const grid = new THREE.GridHelper(180, 18, 0x38bdf8, 0x1e293b);
		scene.add(grid);

		// All facade tiers use the same box geometry and descriptor identities.
		const archetype = generateBoxMeshV1(1, 1, 1, 0);
		sanitizeNormalsV1(archetype.normals);
		const a1dm = encodeCompactMeshV1(archetype);
		a1dmBytes = a1dm.byteLength;

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(archetype.positions, 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(archetype.normals, 3));
		geo.setAttribute('uv', new THREE.BufferAttribute(archetype.uvs, 2));
		geo.setIndex(new THREE.BufferAttribute(archetype.indices, 1));
		const stdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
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
		const toonMat = createToonMaterialV1({ bands: 4, color: 0xffffff });
		const chrToonMat = createToonMaterialV1({ bands: 4, color: 0xffffff, map: chrTex });

		// Shared renderer-context-scoped 4,096 B blue-glass texture (same asset as CatalogMiniPreview3D sedan)
		const windowTexHandle = acquireSharedWindowTextureV1(renderer);
		const procMat = createProceduralFacadeMaterialV1(windowTexHandle.texture, {
			toonBands: 4,
			toonEnabled
		});
		const windowMats = {
			A_transparent_doubleside: createSharedWindowMaterialV1(windowTexHandle.texture, {
				opacity: 0.84, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true
			}),
			B_transparent_frontside: createSharedWindowMaterialV1(windowTexHandle.texture, {
				opacity: 0.84, transparent: true, depthWrite: false, side: THREE.FrontSide, polygonOffset: true
			}),
			C_opaque_frontside: createSharedWindowMaterialV1(windowTexHandle.texture, {
				basic: true, transparent: false, depthWrite: true, side: THREE.FrontSide, polygonOffset: true
			}),
			D_alphatest_frontside: createSharedWindowMaterialV1(windowTexHandle.texture, {
				basic: true, transparent: false, alphaTest: 0.8, depthWrite: true, side: THREE.FrontSide, polygonOffset: true
			})
		};

		const cols = Math.ceil(Math.sqrt(buildingCount));
		const rows = Math.ceil(buildingCount / cols);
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

			const desc: BuildingDescriptorV1 = {
				buildingId: i + 1,
				tileX: gx,
				tileY: gz,
				localXMm: 7000,
				localZMm: 7000,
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
		const windowGeo = new THREE.PlaneGeometry(1, 1);
		const viewProjection = new THREE.Matrix4();
		const frustum = new THREE.Frustum();
		const bounds = new THREE.Box3();
		const bottom = new THREE.Vector3();
		const top = new THREE.Vector3();
		const tiers: FacadeLodTierV1[] = [];
		const batches = new Map<string, THREE.InstancedMesh>();
		let appliedVariant: FacadeTournamentVariantIdV1 | undefined;
		let appliedToon: boolean | undefined;
		let visibleBuildings = 0;
		let tierCounts: Record<string, number> = {};
		function clearBatches() {
			for (const batch of batches.values()) {
				scene.remove(batch);
				batch.dispose();
			}
			batches.clear();
		}
		function createBatch(key: string, geometry: THREE.BufferGeometry, material: THREE.Material, count: number) {
			const batch = new THREE.InstancedMesh(geometry, material, count);
			batches.set(key, batch);
			scene.add(batch);
			return batch;
		}
		function updateBatches() {
			const variantChanged = appliedVariant !== activeVariant;
			const toonChanged = appliedToon !== toonEnabled;
			const hybrid = activeVariant === 'hybrid';
			if (!variantChanged && !toonChanged && !hybrid) return;
			if (variantChanged) tiers.length = 0;
			camera.updateMatrixWorld();
			viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
			frustum.setFromProjectionMatrix(viewProjection);
			let changed = variantChanged || toonChanged;
			for (let i = 0; i < aabbs.length; i++) {
				const box = aabbs[i]!;
				const building = windowBoxes[i]!;
				let tier: FacadeLodTierV1 = 'LOD0';
				if (hybrid) {
					bounds.min.set(box.minX, box.minY, box.minZ);
					bounds.max.set(box.maxX, box.maxY, box.maxZ);
					bottom.set(building.x, 0, building.z).applyMatrix4(camera.matrixWorldInverse);
					top.set(building.x, building.height, building.z).applyMatrix4(camera.matrixWorldInverse);
					const projectedHeight = bottom.z >= -camera.near || top.z >= -camera.near
						? Number.MAX_VALUE
						: Math.abs(bottom.applyMatrix4(camera.projectionMatrix).y - top.applyMatrix4(camera.projectionMatrix).y)
							* height * renderer.getPixelRatio() / 2;
					tier = classifyFacadeLodV1(projectedHeight, { inFrustum: frustum.intersectsBox(bounds), prevTier: tiers[i] });
				}
				if (tiers[i] !== tier) changed = true;
				tiers[i] = tier;
			}
			if (!changed) return;
			const groups = new Map<FacadeLodTierV1, number[]>();
			for (const [id, tier] of tiers.entries()) {
				if (tier === 'CULLED') continue;
				const ids = groups.get(tier);
				if (ids) ids.push(id);
				else groups.set(tier, [id]);
			}
			appliedVariant = activeVariant;
			appliedToon = toonEnabled;
			clearBatches();
			const shellMat = toonEnabled ? toonMat : stdMat;
			procMat.uniforms.uToonEnabled.value = toonEnabled ? 1 : 0;
			tierCounts = {};
			visibleBuildings = 0;
			windowPaneCount = 0;
			textureBytes = 0;
			const textures = new Set<THREE.DataTexture>();
			for (const [tier, ids] of groups) {
				tierCounts[tier] = ids.length;
				visibleBuildings += ids.length;
				const material = hybrid
					? { LOD0: shellMat, LOD1: procMat, LOD2: chrToonMat, LOD3: stdMat, CULLED: stdMat }[tier]
					: activeVariant === 'E_procedural_facade_4kb' ? procMat
						: activeVariant === 'F_chr_bank_128kb' ? chrToonMat : shellMat;
				if (material === chrToonMat) textures.add(chrTex);
				if (material === procMat) textures.add(windowTexHandle.texture);
				const batch = createBatch(tier, geo, material, ids.length);
				dummy.rotation.set(0, 0, 0);
				for (let j = 0; j < ids.length; j++) {
					const id = ids[j]!;
					const b = windowBoxes[id]!;
					dummy.position.set(b.x, b.height / 2, b.z);
					dummy.scale.set(b.width, b.height, b.depth);
					dummy.updateMatrix();
					batch.setMatrixAt(j, dummy.matrix);
					batch.setColorAt(j, color.set(palette[descriptors[id]!.paletteId]!));
				}
				const paneMaterial = hybrid
					? tier === 'LOD0' ? windowMats.C_opaque_frontside : undefined
					: activeVariant in windowMats ? windowMats[activeVariant as keyof typeof windowMats] : undefined;
				if (!paneMaterial) continue;
				const panes = buildBuildingWindowInstancesV1(ids.map((id) => windowBoxes[id]!), {
					maxRowsPerBuilding: 5, colsPerFace: 2, faceOffsetM: 0.05
				});
				windowPaneCount = panes.length;
				textures.add(windowTexHandle.texture);
				const paneBatch = createBatch('panes', windowGeo, paneMaterial, panes.length);
				for (let j = 0; j < panes.length; j++) {
					const p = panes[j]!;
					dummy.position.set(p.x, p.y, p.z);
					dummy.rotation.set(0, p.rotY, 0);
					dummy.scale.set(p.scaleX, p.scaleY, 1);
					dummy.updateMatrix();
					paneBatch.setMatrixAt(j, dummy.matrix);
				}
			}
			tierCounts.CULLED = buildingCount - visibleBuildings;
			for (const texture of textures) {
				textureBytes += (texture.image.data as Uint8Array).byteLength;
			}
			instanceBufferBytes = 0;
			for (const batch of batches.values()) {
				instanceBufferBytes += batch.instanceMatrix.array.byteLength + (batch.instanceColor?.array.byteLength ?? 0);
			}
		}
		function renderFrame() {
			updateBatches();
			renderer.render(scene, camera);
			drawCalls = renderer.info.render.calls;
		}
		refreshScene = renderFrame;
		descriptorsRef = descriptors;
		bvhRef = buildFlatBvhV1(aabbs);
		packetBytes = a1dm.byteLength + totalDescBytes;
		applyActiveVariant();

		const globals = window as unknown as Record<string, unknown>;
		const gl = renderer.getContext();
		const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
		let disposed = false;
		const benchmark = {
			setVariant: (id: FacadeTournamentVariantIdV1) => {
				if (!FACADE_TOURNAMENT_VARIANTS_V1.some((variant) => variant.id === id)) {
					throw new RangeError('Unknown facade variant');
				}
				handleSelectVariant(id);
			},
			measure: async (warmup = 5, samples = 24) => {
				if (!Number.isInteger(warmup) || warmup < 0 || warmup > 120 ||
					!Number.isInteger(samples) || samples < 1 || samples > 120 || benchmarking || disposed) {
					throw new RangeError('Invalid or unavailable facade benchmark');
				}
				benchmarking = true;
				const originalPosition = camera.position.clone();
				const originalQuaternion = camera.quaternion.clone();
				try {
					const times: number[] = [];
					const cohortStats: Array<{ visible: number; panes: number; draws: number; triangles: number; textureBytes: number; instanceBufferBytes: number; tiers: Record<string, number> }> = [];
					for (let i = -warmup; i < samples; i++) {
						await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
						if (disposed) throw new Error('Facade scene was unmounted');
						if (!freezeCamera) {
							const a = Math.max(i, 0) * 0.03;
							camera.position.set(Math.sin(a) * 125, 62, Math.cos(a) * 125);
							camera.lookAt(0, 8, 0);
						}
						const start = performance.now();
						renderFrame();
						gl.finish();
						if (i >= 0) {
							times.push(performance.now() - start);
							cohortStats.push({
								visible: visibleBuildings, panes: windowPaneCount, draws: drawCalls,
								triangles: renderer.info.render.triangles, textureBytes, instanceBufferBytes,
								tiers: { ...tierCounts }
							});
						}
					}
					times.sort((a, b) => a - b);
					const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1]!.toFixed(2));
					return {
						variant: activeVariant,
						backend: actualBackend,
						renderer: rendererInfo ? String(gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL)) : null,
						warmupFrames: warmup, sampleCount: samples,
						measurement: 'render plus WebGL finish; excludes frame scheduling',
						medianFrameMs: percentile(0.5), p95FrameMs: percentile(0.95),
						buildingInstances: buildingCount,
						pixelRatio: renderer.getPixelRatio(), viewport: [width, height],
						fixedCamera: freezeCamera,
						drawCalls: Math.max(...cohortStats.map((s) => s.draws)),
						triangles: Math.max(...cohortStats.map((s) => s.triangles)),
						windowInstances: Math.max(...cohortStats.map((s) => s.panes)),
						textureBytes: Math.max(...cohortStats.map((s) => s.textureBytes)),
						instanceBufferBytes: Math.max(...cohortStats.map((s) => s.instanceBufferBytes)),
						rendererTextureObjects: renderer.info.memory.textures,
						cohortStats
					};
				} finally {
					camera.position.copy(originalPosition);
					camera.quaternion.copy(originalQuaternion);
					benchmarking = false;
				}
			}
		};
		globals.__PSW_TOURNAMENT__ = benchmark;

		let raf = 0;
		let frames = 0;
		let lastTs = performance.now();
		let angle = 0;
		const tick = (now: number) => {
			raf = requestAnimationFrame(tick);
			if (benchmarking) return;
			if (!freezeCamera) {
				angle += 0.0025;
				camera.position.set(Math.sin(angle) * 125, 62, Math.cos(angle) * 125);
				camera.lookAt(0, 8, 0);
			}
			renderFrame();
			frames++;
			if (now - lastTs >= 500) {
				fps = Math.round((frames * 1000) / (now - lastTs));
				frames = 0;
				lastTs = now;
			}
		};
		raf = requestAnimationFrame(tick);

		return () => {
			disposed = true;
			cancelAnimationFrame(raf);
			if (globals.__PSW_TOURNAMENT__ === benchmark) delete globals.__PSW_TOURNAMENT__;
			refreshScene = null;
			clearBatches();
			geo.dispose();
			windowGeo.dispose();
			grid.dispose();
			for (const m of Object.values(windowMats)) m.dispose();
			windowTexHandle.release();
			stdMat.dispose();
			chrTex.dispose();
			toonMat.gradientMap?.dispose();
			toonMat.dispose();
			chrToonMat.gradientMap?.dispose();
			chrToonMat.dispose();
			procMat.dispose();
			renderer.dispose();
		};
	});
</script>

<main class="min-h-screen bg-[#0c0e16] p-6 font-mono text-slate-100">
	<header class="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 pb-3">
		<div>
			<p class="text-xs uppercase tracking-widest text-sky-400">PSW-10 · Procedural Spatial World Canary</p>
			<h1 class="text-xl font-bold" style="color: #f1f5f9;">{buildingCount.toLocaleString()}-Building Instanced Neighborhood (SYNTHETIC)</h1>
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
		</div>
	</header>

	<div class="mb-3 flex flex-wrap gap-2 text-xs" role="group" aria-label="Facade rendering tournament variants">
		{#each FACADE_TOURNAMENT_VARIANTS_V1 as v (v.id)}
			<button
				type="button"
				onclick={() => handleSelectVariant(v.id)}
				aria-pressed={activeVariant === v.id}
				class="rounded border px-2.5 py-1 transition"
				style={activeVariant === v.id
					? 'background: #0ea5e9; color: #09101a; border-color: #38bdf8; font-weight: 700;'
					: 'background: #141824; color: #cbd5e1; border-color: #334155;'}
			>
				{v.shortLabel}
			</button>
		{/each}
	</div>

	<section class="mb-4 grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Serialized Packet ({buildingCount} × {BUILDING_DESCRIPTOR_BYTES_V1} B)</div>
			<div class="mt-1 text-base font-bold text-emerald-300">{packetBytes.toLocaleString()} B ({packetPct}%)</div>
		</div>
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Active Facade Texture + Instance Payloads</div>
			<div class="mt-1 text-base font-bold text-sky-300">
				{textureBytes.toLocaleString()} B tex · {instanceBufferBytes.toLocaleString()} B inst
			</div>
		</div>
		<div class="rounded border border-slate-700 bg-slate-900 p-3">
			<div class="text-slate-400">Draw Calls & Panes</div>
			<div class="mt-1 text-base font-bold text-slate-100">
				{drawCalls} draw{drawCalls === 1 ? '' : 's'} · {windowPaneCount} panes · A1DM {a1dmBytes} B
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
		aria-label="Synthetic neighborhood canvas"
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

	<MaterialLabPanel />
</main>
