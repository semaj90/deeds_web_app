<script lang="ts">
	import { untrack } from 'svelte';
	import * as THREE from 'three';
	import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
	import {
		buildCi4LodPyramidV1, decodeCi4ToRgbaV1, generateMaterialIndicesV1,
		PROCEDURAL_MATERIAL_BANK_V1, unpackCi4IndicesV1
	} from '$lib/spatial/procedural-material-bank-v1.js';
	import {
		applyLookToMaterial,
		makeRetroMaterial
	} from '$lib/courtroom/n64/retro-shader.js';
	import type { CatalogHitViewV1 } from '$lib/reconstruction/catalog-search-view-v1.js';
	import {
		BUNDLED_CATALOG_MODELS_V1,
		findBundledCatalogModelV1,
		formatBundledModelSizeV1
	} from '$lib/reconstruction/bundled-catalog-models-v1.js';
	import {
		buildTaxonomyPrimitiveRecipeV1,
		type TaxonomyPreviewRecipeV1
	} from '$lib/reconstruction/taxonomy-primitive-builders-v1.js';
	import {
		defaultParamsForSpecV1,
		findLegalDemonstrativePrimitiveV1,
		type Fre107LayerTagV1,
		type PrimitivePartV1,
		type PrimitiveSpecV1
	} from '$lib/reconstruction/legal-demonstrative-primitives-v1.js';
	import {
		acquireSharedWindowTextureV1,
		createSharedWindowMaterialV1
	} from '$lib/spatial/shared-window-asset-v1.js';
	import {
		VIEWPORT_SHADER_DROP_MIME_V1,
		applyShaderDropToThreeMeshV1,
		parseViewportShaderDropV1,
		type ViewportShaderDropResultV1
	} from '$lib/reconstruction/viewport-shader-drop-v1.js';
	import {
		estimateProjectedHeightPixelsV1,
		focusSceneObjectV1,
		selectProjectedScreenLodV1,
		type ProjectedLodTierV1
	} from '$lib/reconstruction/scene-object-focus-lod-v1.js';

	let appliedShaderDrop = $state<ViewportShaderDropResultV1 | null>(null);
	let shaderDropOver = $state(false);
	let namedSceneObjects = $state<string[]>([]);
	let selectedFocusObject = $state('');
	let focusedLodTier = $state<ProjectedLodTierV1 | null>(null);
	let focusedProjectedPx = $state(0);
	const dropRaycaster = new THREE.Raycaster();

	function focusNamedSceneObject(name: string) {
		selectedFocusObject = name;
		if (!name || !currentGroup || !camera || !controls) {
			focusedLodTier = null;
			focusedProjectedPx = 0;
			return;
		}
		const target = currentGroup.getObjectByName(name);
		if (!target) return;
		try {
			const res = focusSceneObjectV1(target, {
				mode: 'focus-object',
				view: 'front',
				fov: camera.fov,
				aspect: camera.aspect,
				margin: 1.15
			});
			camera.position.set(res.shot.position[0], res.shot.position[1], res.shot.position[2]);
			controls.target.set(res.shot.lookAt[0], res.shot.lookAt[1], res.shot.lookAt[2]);
			controls.update();
			const heightM = Math.max(0.05, res.boundsMax[1] - res.boundsMin[1]);
			const distM = Math.max(0.05, camera.position.distanceTo(controls.target));
			const px = estimateProjectedHeightPixelsV1(heightM, distM, camera.fov, canvasEl?.clientHeight || 240);
			focusedProjectedPx = Math.round(px);
			focusedLodTier = selectProjectedScreenLodV1(px, focusedLodTier);
			status = `Focused ${name} (camera-only · ${focusedLodTier} · ~${focusedProjectedPx}px)`;
			if (renderer && scene) renderer.render(scene, camera);
		} catch {
			// Ignore empty/unfocusable helper nodes
		}
	}

	function handleViewportDragOver(event: DragEvent) {
		if (!event.dataTransfer?.types.includes(VIEWPORT_SHADER_DROP_MIME_V1)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
		shaderDropOver = true;
	}

	function handleViewportDragLeave() {
		shaderDropOver = false;
	}

	function handleViewportShaderDrop(event: DragEvent) {
		shaderDropOver = false;
		const raw = event.dataTransfer?.getData(VIEWPORT_SHADER_DROP_MIME_V1);
		const payload = parseViewportShaderDropV1(raw);
		if (!payload || !canvasEl || !currentGroup) return;
		event.preventDefault();

		const activeCam = viewMode === '2d' ? orthoCamera : camera;
		let targetMesh: THREE.Mesh | null = null;
		if (activeCam) {
			const rect = canvasEl.getBoundingClientRect();
			const ndc = new THREE.Vector2(
				((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
				-(((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1)
			);
			dropRaycaster.setFromCamera(ndc, activeCam);
			const hits = dropRaycaster.intersectObject(currentGroup, true);
			const firstMesh = hits.find((h) => h.object instanceof THREE.Mesh);
			if (firstMesh) targetMesh = firstMesh.object as THREE.Mesh;
		}
		if (!targetMesh) {
			currentGroup.traverse((obj) => {
				if (!targetMesh && obj instanceof THREE.Mesh) targetMesh = obj;
			});
		}
		if (!targetMesh) return;

		appliedShaderDrop = applyShaderDropToThreeMeshV1(targetMesh, payload);
		status = appliedShaderDrop.status === 'applied'
			? `Applied ${payload.shader_id} (${payload.title_id}) to ${appliedShaderDrop.meshName}`
			: `Unsupported shader ${payload.shader_id}; existing material was kept.`;
		if (appliedShaderDrop.status === 'applied' && renderer && scene && activeCam) renderer.render(scene, activeCam);
	}

	let {
		hit,
		initialBundledId = '',
		initialViewMode = '3d',
		initialFxMode = 'none'
	}: {
		hit: CatalogHitViewV1;
		initialBundledId?: string;
		initialViewMode?: '3d' | '2d';
		initialFxMode?: FxMode;
	} = $props();

	type FxMode = 'none' | 'snow' | 'rain' | 'fire' | 'ocean';

	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let wireframe = $state(false);
	let status = $state('');
	let localLabel = $state<string | null>(null);
	import { resolveCatalogPreviewIdentityV1 } from '$lib/reconstruction/catalog-preview-identity-v1.js';
	let selectedBundledId = $state('');
	let fxMode = $state<FxMode>('none');
	let roomWidthScale = $state(1.0);
	let roomDepthScale = $state(1.0);
	let roomHeightScale = $state(1.0);
	let viewMode = $state<'3d' | '2d'>('3d');
	let hideIllustrative = $state(false);
	let legalParams = $state<Record<string, number>>({});
	let metricAabb = $state<{ widthM: number; depthM: number; heightM: number; minY: number }>({
		widthM: 0,
		depthM: 0,
		heightM: 0,
		minY: 0
	});

	const activeLegalSpec = $derived.by((): PrimitiveSpecV1 | null => {
		if (selectedBundledId || localLabel) return null;
		return findLegalDemonstrativePrimitiveV1(hit.id);
	});
	const activeLodManifest = $derived(findBundledCatalogModelV1(selectedBundledId)?.lodManifest ?? []);
	const previewIdentity = $derived(resolveCatalogPreviewIdentityV1({
		catalogAssetId: hit.id,
		selectedBundledId,
		localModelLabel: localLabel,
		fxMode
	}));
	const isBedroomMode = $derived(!selectedBundledId && !localLabel && !activeLegalSpec && hit.id.includes('bedroom'));
	const roomWidthMeters = $derived((2.2 * roomWidthScale).toFixed(2));
	const roomDepthMeters = $derived((2.0 * roomDepthScale).toFixed(2));
	const roomHeightMeters = $derived((1.35 * roomHeightScale).toFixed(2));

	const activeFre107 = $derived.by((): Fre107LayerTagV1 => {
		if (activeLegalSpec) return activeLegalSpec.fre107;
		if (selectedBundledId.startsWith('jester-lod')) return 'MOVING';
		if (hit.id.includes('oak') || hit.id.includes('tree') || hit.id.includes('fox')) return 'ILLUSTRATIVE';
		return 'STATIC';
	});

	const activeTaxonomyRecipe = $derived.by((): TaxonomyPreviewRecipeV1 | null => {
		if (selectedBundledId || localLabel || activeLegalSpec) return null;
		if (hit.kind !== 'ontology' && hit.kind !== 'environment') return null;
		const r = buildTaxonomyPrimitiveRecipeV1(hit.id);
		return r.status === 'not_geometric' ? null : r;
	});

	function createPartGeometry(p: PrimitivePartV1): THREE.BufferGeometry {
		switch (p.shape) {
			case 'cylinder':
				return new THREE.CylinderGeometry(p.size[0], p.size[1], p.size[2], 10);
			case 'cone':
				return new THREE.ConeGeometry(p.size[1], p.size[2], 10);
			case 'sphere':
				return new THREE.SphereGeometry(p.size[0], p.size[1] || 12, p.size[2] || 8);
			case 'icosphere':
				return new THREE.IcosahedronGeometry(p.size[0], p.size[1] || 0);
			case 'plane':
				return new THREE.PlaneGeometry(p.size[0], p.size[1]);
			case 'capsule':
				return new THREE.CapsuleGeometry(p.size[0], p.size[1], 4, 10);
			case 'wedge': {
				const g = buildRampGeometry();
				g.scale(p.size[0] / 1.4, p.size[1] / 0.9, p.size[2] / 1.1);
				return g;
			}
			case 'torus':
				return new THREE.TorusGeometry(p.size[0], p.size[1], 8, p.size[2] || 14);
			default:
				return new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
		}
	}

	function materializeLegalSpec(spec: PrimitiveSpecV1, params: Record<string, number>): THREE.Group {
		const built = spec.build(params);
		metricAabb = built.aabb;
		const grp = new THREE.Group();
		const leafTex = built.parts.some((pt) => pt.alphaCutout) ? createLeafClusterTexture() : null;
		for (const p of built.parts) {
			const g = createPartGeometry(p);
			let mat: THREE.Material;
			if (p.alphaCutout && leafTex) {
				mat = new THREE.MeshStandardMaterial({
					map: leafTex,
					color: p.color,
					alphaTest: 0.5,
					transparent: false,
					side: THREE.DoubleSide,
					roughness: 0.85,
					wireframe
				});
				activeMaterials.push(mat);
			} else if (p.glass) {
				mat = makeGlassMat();
			} else if (p.emissive) {
				mat = makeEmissiveMat(p.emissive, 1.05);
			} else {
				mat = makeMat(p.color, Boolean(p.doubleSide));
			}
			if (p.wireframe && 'wireframe' in mat) {
				(mat as THREE.MeshStandardMaterial).wireframe = true;
			}
			const freTag = p.fre107 ?? spec.fre107;
			if (p.instancedOffsets && p.instancedOffsets.length > 0) {
				const im = new THREE.InstancedMesh(g, mat, p.instancedOffsets.length);
				const dummy = new THREE.Object3D();
				p.instancedOffsets.forEach((off, idx) => {
					dummy.position.set(p.pos[0] + off[0], p.pos[1] + off[1], p.pos[2] + off[2]);
					if (p.rot) dummy.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
					else dummy.rotation.set(0, 0, 0);
					dummy.updateMatrix();
					im.setMatrixAt(idx, dummy.matrix);
				});
				im.instanceMatrix.needsUpdate = true;
				im.userData.fre107 = freTag;
				im.visible = !(hideIllustrative && freTag === 'ILLUSTRATIVE');
				grp.add(im);
			} else {
				const mesh = new THREE.Mesh(g, mat);
				mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
				if (p.rot) mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
				mesh.userData.fre107 = freTag;
				mesh.visible = !(hideIllustrative && freTag === 'ILLUSTRATIVE');
				grp.add(mesh);
			}
			if (p.pointLight) {
				const pl = new THREE.PointLight(p.pointLight.color, p.pointLight.intensity, p.pointLight.distance);
				pl.position.set(p.pos[0], p.pos[1] - 0.15, p.pos[2]);
				pl.castShadow = false;
				pl.userData.fre107 = freTag;
				grp.add(pl);
			}
		}
		return grp;
	}

	function materializeTaxonomyRecipe(recipe: TaxonomyPreviewRecipeV1): THREE.Group {
		const grp = new THREE.Group();
		for (const p of recipe.parts) {
			let g: THREE.BufferGeometry;
			if (p.shape === 'cylinder') {
				g = new THREE.CylinderGeometry(p.size[0], p.size[1], p.size[2], 10);
			} else if (p.shape === 'cone') {
				g = new THREE.ConeGeometry(p.size[1], p.size[2], 10);
			} else if (p.shape === 'sphere') {
				g = new THREE.SphereGeometry(p.size[0], p.size[1] || 12, p.size[2] || 8);
			} else if (p.shape === 'icosphere') {
				g = new THREE.IcosahedronGeometry(p.size[0], p.size[1] || 0);
			} else if (p.shape === 'plane') {
				g = new THREE.PlaneGeometry(p.size[0], p.size[1]);
			} else if (p.shape === 'torus') {
				g = new THREE.TorusGeometry(p.size[0], p.size[1], 8, p.size[2] || 14);
			} else if (p.shape === 'capsule') {
				g = new THREE.CapsuleGeometry(p.size[0], p.size[1], 4, 10);
			} else if (p.shape === 'wedge') {
				g = buildRampGeometry();
				g.scale(p.size[0] / 1.4, p.size[1] / 0.9, p.size[2] / 1.1);
			} else if (p.shape === 'arch') {
				g = buildArchGeometry();
			} else {
				g = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
			}
			const mat = p.glass
				? makeGlassMat()
				: p.emissive
					? makeEmissiveMat(p.emissive, 1.1)
					: makeMat(p.color, Boolean(p.doubleSide));
			if (p.wireframe && 'wireframe' in mat) {
				(mat as THREE.MeshStandardMaterial).wireframe = true;
			}
			const mesh = new THREE.Mesh(g, mat);
			mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
			if (p.rot) mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
			grp.add(mesh);
		}
		return grp;
	}

	let scene: THREE.Scene | null = null;
	let camera: THREE.PerspectiveCamera | null = null;
	let orthoCamera: THREE.OrthographicCamera | null = null;
	let controls: OrbitControls | null = null;
	let currentGroup: THREE.Group | null = null;
	let animationMixer: THREE.AnimationMixer | null = null;
	let localAnimationCount = $state(0);
	let modelLoad = 0;
	let oceanTextureLevel = $state<number | null>(null);
	let activeMaterials: THREE.Material[] = [];
	let activeTextures: THREE.Texture[] = [];
	let sharedAssetReleases: Array<() => void> = [];
	let fxGroup: THREE.Group | null = null;
	let fxDisposeFns: Array<() => void> = [];
	let fxUpdateFn: ((dt: number, elapsed: number) => void) | null = null;
	let groundGrid: THREE.GridHelper | null = null;
	let pivotMarker: THREE.Group | null = null;

	let renderer: THREE.WebGLRenderer | null = null;
	const windowContextToken: object = {};

	function makeGlassMat(): THREE.MeshStandardMaterial {
		// Renderer-context-scoped ref-counted 32×32 RGBA blue-glass sheen (4,096 B).
		const handle = acquireSharedWindowTextureV1(renderer ?? windowContextToken);
		sharedAssetReleases.push(handle.release);
		const m = createSharedWindowMaterialV1(handle.texture, {
			opacity: 0.72,
			wireframe
		}) as THREE.MeshStandardMaterial;
		activeMaterials.push(m);
		return m;
	}

	/** Tiny 32×32 alpha-cutout leaf cluster texture (4 KB uncompressed) for low-poly tree canopies. */
	function createLeafClusterTexture(): THREE.CanvasTexture {
		const size = 32;
		const c = document.createElement('canvas');
		c.width = size;
		c.height = size;
		const ctx = c.getContext('2d');
		if (ctx) {
			ctx.clearRect(0, 0, size, size);
			const puffs: Array<[number, number, number, string]> = [
				[16, 12, 8, '#4a7d3d'],
				[10, 17, 7, '#3a6b35'],
				[22, 17, 7, '#3e7337'],
				[13, 21, 6, '#2f572b'],
				[19, 21, 6, '#366331'],
				[16, 15, 6, '#5f9448']
			];
			for (const [cx, cy, r, col] of puffs) {
				ctx.fillStyle = col;
				ctx.beginPath();
				ctx.arc(cx, cy, r, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		const tex = new THREE.CanvasTexture(c);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.generateMipmaps = false;
		tex.minFilter = THREE.NearestFilter;
		tex.magFilter = THREE.NearestFilter;
		activeTextures.push(tex);
		return tex;
	}

	/** Tiny 32×32 radial soft disc texture (4 KB) shared by snow & fire particles. */
	function createSoftDiscTexture(inner: string, outer: string): THREE.CanvasTexture {
		const size = 32;
		const c = document.createElement('canvas');
		c.width = size;
		c.height = size;
		const ctx = c.getContext('2d');
		if (ctx) {
			const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
			g.addColorStop(0, inner);
			g.addColorStop(1, outer);
			ctx.fillStyle = g;
			ctx.fillRect(0, 0, size, size);
		}
		const tex = new THREE.CanvasTexture(c);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.generateMipmaps = false;
		return tex;
	}

	function createWaveTileTexture(pixels: Uint8Array, size: number): THREE.DataTexture {
		const tex = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.wrapS = THREE.RepeatWrapping;
		tex.wrapT = THREE.RepeatWrapping;
		tex.repeat.set(3, 3);
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}

	function makeEmissiveMat(color: string, intensity = 1.1): THREE.MeshStandardMaterial {
		const m = new THREE.MeshStandardMaterial({
			color,
			emissive: color,
			emissiveIntensity: intensity,
			roughness: 0.25,
			wireframe
		});
		activeMaterials.push(m);
		return m;
	}

	function disposeFx() {
		if (fxGroup && scene) scene.remove(fxGroup);
		fxGroup = null;
		fxUpdateFn = null;
		oceanTextureLevel = null;
		for (const fn of fxDisposeFns) fn();
		fxDisposeFns = [];
	}

	function applyFxMode(mode: FxMode) {
		fxMode = mode;
		disposeFx();
		if (!scene || mode === 'none') return;
		const group = new THREE.Group();
		group.name = `fx-${mode}`;

		if (mode === 'snow') {
			const count = 120;
			const positions = new Float32Array(count * 3);
			const speeds = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				positions[i * 3 + 0] = ((i * 73) % 100) / 25 - 2;
				positions[i * 3 + 1] = ((i * 41) % 100) / 33 - 0.6;
				positions[i * 3 + 2] = ((i * 29) % 100) / 25 - 2;
				speeds[i] = 0.35 + (i % 5) * 0.08;
			}
			const geo = new THREE.BufferGeometry();
			geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
			const tex = createSoftDiscTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)');
			const mat = new THREE.PointsMaterial({ map: tex, size: 0.14, transparent: true, depthWrite: false, color: '#f3f7ff' });
			const pts = new THREE.Points(geo, mat);
			group.add(pts);
			fxUpdateFn = (dt, elapsed) => {
				const arr = geo.attributes.position.array as Float32Array;
				for (let i = 0; i < count; i++) {
					arr[i * 3 + 1] -= speeds[i]! * dt;
					arr[i * 3 + 0] += Math.sin(elapsed * 1.4 + i) * 0.002;
					if (arr[i * 3 + 1] < -0.85) arr[i * 3 + 1] = 2.1;
				}
				geo.attributes.position.needsUpdate = true;
			};
			fxDisposeFns.push(() => { geo.dispose(); mat.dispose(); tex.dispose(); });
		} else if (mode === 'rain') {
			const count = 160;
			const verts = new Float32Array(count * 6);
			const speeds = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				const x = ((i * 61) % 100) / 25 - 2;
				const y = ((i * 37) % 100) / 33 - 0.7;
				const z = ((i * 53) % 100) / 25 - 2;
				verts[i * 6 + 0] = x;
				verts[i * 6 + 1] = y;
				verts[i * 6 + 2] = z;
				verts[i * 6 + 3] = x + 0.05;
				verts[i * 6 + 4] = y - 0.24;
				verts[i * 6 + 5] = z;
				speeds[i] = 3.2 + (i % 4) * 0.45;
			}
			const geo = new THREE.BufferGeometry();
			geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
			const mat = new THREE.LineBasicMaterial({ color: '#9cd6ff', transparent: true, opacity: 0.72 });
			group.add(new THREE.LineSegments(geo, mat));

			// Subtle glossy wet puddle sheen on the ground plane under rain
			const puddleGeo = new THREE.CircleGeometry(1.45, 24);
			puddleGeo.rotateX(-Math.PI / 2);
			const puddleMat = new THREE.MeshStandardMaterial({
				color: '#2d5a78',
				transparent: true,
				opacity: 0.36,
				roughness: 0.08,
				metalness: 0.75,
				depthWrite: false
			});
			const puddle = new THREE.Mesh(puddleGeo, puddleMat);
			puddle.position.y = -0.84;
			group.add(puddle);

			fxUpdateFn = (dt) => {
				const arr = geo.attributes.position.array as Float32Array;
				for (let i = 0; i < count; i++) {
					const dy = speeds[i]! * dt;
					arr[i * 6 + 1] -= dy;
					arr[i * 6 + 4] -= dy;
					if (arr[i * 6 + 1] < -0.85) {
						const top = 2.0 + (i % 3) * 0.3;
						arr[i * 6 + 1] = top;
						arr[i * 6 + 4] = top - 0.24;
					}
				}
				geo.attributes.position.needsUpdate = true;
			};
			fxDisposeFns.push(() => { geo.dispose(); mat.dispose(); puddleGeo.dispose(); puddleMat.dispose(); });
		} else if (mode === 'fire') {
			const count = 90;
			const positions = new Float32Array(count * 3);
			const colors = new Float32Array(count * 3);
			const speeds = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				const angle = (i * 2.3999) % (Math.PI * 2);
				const radius = ((i * 19) % 100) / 220;
				positions[i * 3 + 0] = Math.cos(angle) * radius;
				positions[i * 3 + 1] = -0.75 + ((i * 13) % 100) / 65;
				positions[i * 3 + 2] = Math.sin(angle) * radius;
				speeds[i] = 0.9 + (i % 5) * 0.22;
				colors[i * 3 + 0] = 1.0;
				colors[i * 3 + 1] = 0.35 + (i % 4) * 0.16;
				colors[i * 3 + 2] = 0.08;
			}
			const geo = new THREE.BufferGeometry();
			geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
			geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
			const tex = createSoftDiscTexture('rgba(255,244,180,0.95)', 'rgba(255,90,0,0)');
			const mat = new THREE.PointsMaterial({
				map: tex,
				size: 0.28,
				vertexColors: true,
				transparent: true,
				blending: THREE.AdditiveBlending,
				depthWrite: false
			});
			group.add(new THREE.Points(geo, mat));
			fxUpdateFn = (dt, elapsed) => {
				const arr = geo.attributes.position.array as Float32Array;
				for (let i = 0; i < count; i++) {
					arr[i * 3 + 1] += speeds[i]! * dt;
					arr[i * 3 + 0] += Math.sin(elapsed * 4 + i) * 0.005;
					if (arr[i * 3 + 1] > 0.95) {
						arr[i * 3 + 1] = -0.75;
						const angle = (i * 2.3999 + elapsed) % (Math.PI * 2);
						const radius = ((i * 19) % 100) / 240;
						arr[i * 3 + 0] = Math.cos(angle) * radius;
						arr[i * 3 + 2] = Math.sin(angle) * radius;
					}
				}
				geo.attributes.position.needsUpdate = true;
			};
			fxDisposeFns.push(() => { geo.dispose(); mat.dispose(); tex.dispose(); });
		} else if (mode === 'ocean') {
			const geo = new THREE.PlaneGeometry(4.4, 4.4, 16, 16);
			geo.rotateX(-Math.PI / 2);
			const material = PROCEDURAL_MATERIAL_BANK_V1.find((entry) => entry.id === 'ocean_swell')!;
			const rungs = buildCi4LodPyramidV1(
				generateMaterialIndicesV1(material.id, 128, material.defaultSeed), material.id
			);
			const textures = new Map<number, THREE.DataTexture>();
			function texture(size: number) {
				const cached = textures.get(size);
				if (cached) return cached;
				const rung = rungs.find((entry) => entry.size === size)!;
				const rgba = decodeCi4ToRgbaV1(unpackCi4IndicesV1(rung.packedBlob, rung.size), material.paletteHex);
				const next = createWaveTileTexture(rgba, rung.size);
				textures.set(size, next);
				return next;
			}
			let tex = texture(64);
			oceanTextureLevel = 64;
			const mat = new THREE.MeshStandardMaterial({
				color: '#c4e6ed',
				map: tex,
				transparent: true,
				opacity: 0.78,
				roughness: 0.16,
				metalness: 0.35,
				side: THREE.DoubleSide
			});
			const water = new THREE.Mesh(geo, mat);
			water.position.y = -0.78;
			group.add(water);
			const baseY = Float32Array.from({ length: geo.attributes.position.count }, () => 0);
			fxUpdateFn = (dt, elapsed) => {
				const distance = controls?.object.position.distanceTo(controls.target) ?? 4;
				const size = distance < 2.6 ? 128 : distance < 5 ? 64 : distance < 8 ? 32 : 16;
				if (oceanTextureLevel !== size) {
					tex = texture(size);
					mat.map = tex;
					oceanTextureLevel = size;
				}
				tex.offset.x += dt * 0.12;
				tex.offset.y += dt * 0.06;
				const arr = geo.attributes.position.array as Float32Array;
				for (let i = 0; i < baseY.length; i++) {
					const x = arr[i * 3 + 0]!;
					const z = arr[i * 3 + 2]!;
					arr[i * 3 + 1] = Math.sin(x * 2.1 + elapsed * 2.2) * 0.045 + Math.cos(z * 1.9 + elapsed * 1.7) * 0.035;
				}
				geo.attributes.position.needsUpdate = true;
				geo.computeVertexNormals();
			};
			fxDisposeFns.push(() => {
				geo.dispose();
				mat.dispose();
				for (const entry of textures.values()) entry.dispose();
			});
		}

		scene.add(group);
		fxGroup = group;
	}

	function buildRampGeometry(): THREE.BufferGeometry {
		const shape = new THREE.Shape();
		shape.moveTo(-0.7, 0);
		shape.lineTo(0.7, 0);
		shape.lineTo(0.7, 0.85);
		shape.closePath();
		const geom = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
		geom.translate(0, -0.425, -0.5);
		return geom;
	}

	function buildArchGeometry(): THREE.BufferGeometry {
		const outer = new THREE.Shape();
		outer.absarc(0, 0, 0.85, 0, Math.PI, false);
		outer.lineTo(-0.55, 0);
		outer.absarc(0, 0, 0.55, Math.PI, 0, true);
		outer.closePath();
		const geom = new THREE.ExtrudeGeometry(outer, { depth: 0.45, bevelEnabled: false, curveSegments: 12 });
		geom.translate(0, -0.35, -0.225);
		return geom;
	}

	function makeMat(hex: string, doubleSide = false): THREE.MeshStandardMaterial {
		const m = new THREE.MeshStandardMaterial({
			color: hex,
			roughness: 0.65,
			metalness: 0.08,
			wireframe,
			side: doubleSide ? THREE.DoubleSide : THREE.FrontSide
		});
		activeMaterials.push(m);
		return m;
	}

	function buildProceduralGroup(item: CatalogHitViewV1): THREE.Group {
		const group = new THREE.Group();
		const id = item.id.toLowerCase();

		if (item.kind === 'shader' && id.startsWith('shader:retro-')) {
			const lookKey = id.slice('shader:retro-'.length);
			const mat = makeRetroMaterial(new THREE.Color('#c9a86a'));
			applyLookToMaterial(mat, lookKey);
			mat.wireframe = wireframe;
			activeMaterials.push(mat);
			group.add(new THREE.Mesh(new THREE.TorusKnotGeometry(0.55, 0.18, 96, 16), mat));
			return group;
		}

		if (item.kind === 'blueprint') {
			if (id.includes('oak_tree')) {
				const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, 1.0, 6), makeMat('#6f4e37'));
				trunk.position.y = 0.05;
				group.add(trunk);
				const leafTex = createLeafClusterTexture();
				const canopyMat = new THREE.MeshStandardMaterial({
					map: leafTex,
					alphaTest: 0.5,
					roughness: 0.8,
					wireframe,
					side: THREE.DoubleSide
				});
				activeMaterials.push(canopyMat);
				const c1 = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.25), canopyMat);
				c1.position.y = 0.72;
				const c2 = c1.clone();
				c2.rotation.y = Math.PI / 2;
				const c3 = c1.clone();
				c3.rotation.y = Math.PI / 4;
				c3.scale.setScalar(0.9);
				group.add(c1, c2, c3);
				return group;
			}
			if (id.includes('sedan')) {
				const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.9), makeMat('#8b261d'));
				body.position.y = 0.05;
				const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.34, 0.82), makeMat('#a83b31'));
				cabin.position.set(-0.08, 0.4, 0);
				group.add(body, cabin);

				// 6 low-poly blue alpha glass window quads (12 tris + one shared 32×32 = 4 KB sheen texture).
				const glassMat = makeGlassMat();
				const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.23), glassMat);
				frontGlass.rotation.y = Math.PI / 2;
				frontGlass.position.set(0.458, 0.42, 0);
				const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.22), glassMat);
				rearGlass.rotation.y = -Math.PI / 2;
				rearGlass.position.set(-0.618, 0.42, 0);
				const sideGeo = new THREE.PlaneGeometry(0.41, 0.21);
				const makeSideWindow = (x: number, z: number, rotY: number) => {
					const win = new THREE.Mesh(sideGeo, glassMat);
					win.position.set(x, 0.42, z);
					win.rotation.y = rotY;
					return win;
				};
				group.add(
					frontGlass,
					rearGlass,
					makeSideWindow(0.16, 0.423, 0),
					makeSideWindow(-0.30, 0.423, 0),
					makeSideWindow(0.16, -0.423, Math.PI),
					makeSideWindow(-0.30, -0.423, Math.PI)
				);

				// Headlights, front grille, crimson taillights, and wheel rim hubs (0 extra textures).
				const headMat = makeEmissiveMat('#fff4c2', 1.2);
				const tailMat = makeEmissiveMat('#e02e24', 1.0);
				const grilleMat = makeMat('#1f1c19');
				const grille = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.44), grilleMat);
				grille.position.set(0.955, 0.02, 0);
				group.add(grille);
				for (const z of [-0.30, 0.30]) {
					const hl = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.09, 0.16), headMat);
					hl.position.set(0.955, 0.08, z);
					const tl = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.09, 0.18), tailMat);
					tl.position.set(-0.955, 0.08, z);
					group.add(hl, tl);
				}

				const wheelGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.16, 10);
				wheelGeo.rotateX(Math.PI / 2);
				const hubGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.175, 8);
				hubGeo.rotateX(Math.PI / 2);
				const wheelMat = makeMat('#24211d');
				const hubMat = makeMat('#c8c2b8');
				for (const [x, z] of [[-0.6, -0.46], [0.6, -0.46], [-0.6, 0.46], [0.6, 0.46]]) {
					const w = new THREE.Mesh(wheelGeo, wheelMat);
					w.position.set(x, -0.15, z);
					const h = new THREE.Mesh(hubGeo, hubMat);
					h.position.set(x, -0.15, z);
					group.add(w, h);
				}
				return group;
			}
			if (id.includes('fox')) {
				const fur = makeMat('#c45b28');
				const cream = makeMat('#efe5d5');
				const dark = makeMat('#1d1a17');
				const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.38, 0.42), fur);
				const chest = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.28), cream);
				chest.position.set(0.45, -0.02, 0);
				const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.32), fur);
				head.position.set(0.58, 0.18, 0);
				const snout = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.16), cream);
				snout.position.set(0.81, 0.13, 0);
				const nose = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.07), dark);
				nose.position.set(0.91, 0.14, 0);
				const earGeo = new THREE.ConeGeometry(0.075, 0.18, 4);
				for (const z of [-0.095, 0.095]) {
					const ear = new THREE.Mesh(earGeo, dark);
					ear.position.set(0.56, 0.41, z);
					const eye = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.04), dark);
					eye.position.set(0.75, 0.23, z * 0.95);
					group.add(ear, eye);
				}
				const tail = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.55, 5), cream);
				tail.rotation.z = Math.PI / 2 + 0.35;
				tail.position.set(-0.68, 0.12, 0);
				group.add(torso, chest, head, snout, nose, tail);
				for (const [x, z] of [[-0.3, -0.14], [0.3, -0.14], [-0.3, 0.14], [0.3, 0.14]]) {
					const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.42, 4), dark);
					leg.position.set(x, -0.34, z);
					group.add(leg);
				}
				return group;
			}
			const recipe = buildTaxonomyPrimitiveRecipeV1(id);
			if (recipe.parts.length > 0) {
				return materializeTaxonomyRecipe(recipe);
			}
		}

		const legalSpec = findLegalDemonstrativePrimitiveV1(id);
		if (legalSpec) {
			const params = Object.keys(legalParams).length > 0 ? legalParams : defaultParamsForSpecV1(legalSpec);
			return materializeLegalSpec(legalSpec, params);
		}

		if (item.kind === 'environment') {
			const recipe = buildTaxonomyPrimitiveRecipeV1(id);
			if (recipe.parts.length > 0) {
				return materializeTaxonomyRecipe(recipe);
			}
		}

		if (item.kind === 'ontology') {
			if (id.includes('stair')) {
				const stepMat = makeMat('#b8ab96');
				const railMat = makeMat('#5a4332');
				const steps = 8;
				for (let i = 0; i < steps; i++) {
					const step = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.28), stepMat);
					step.position.set(0, -0.62 + i * 0.18, 0.85 - i * 0.24);
					group.add(step);
				}
				const railGeo = new THREE.BoxGeometry(0.06, 0.06, 2.25);
				for (const x of [-0.55, 0.55]) {
					const rail = new THREE.Mesh(railGeo, railMat);
					rail.position.set(x, 0.52, 0.01);
					rail.rotation.x = Math.atan2(steps * 0.18, steps * 0.24);
					group.add(rail);
					const postLow = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.65, 0.07), railMat);
					postLow.position.set(x, -0.32, 0.85);
					const postHigh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.65, 0.07), railMat);
					postHigh.position.set(x, 0.96, -0.82);
					group.add(postLow, postHigh);
				}
				return group;
			}
			if (id.includes('bedroom')) {
				const w = 2.2 * roomWidthScale;
				const d = 2.0 * roomDepthScale;
				const h = 1.35 * roomHeightScale;
				const halfW = w / 2;
				const halfD = d / 2;
				metricAabb = { widthM: Number(w.toFixed(2)), depthM: Number(d.toFixed(2)), heightM: Number((h + 0.08).toFixed(2)), minY: 0 };
				const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), makeMat('#b39a7d'));
				floor.position.y = 0.04;
				const wallBack = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), makeMat('#efe8dc'));
				wallBack.position.set(0, 0.08 + h / 2, -halfD + 0.04);
				const wallSide = new THREE.Mesh(new THREE.BoxGeometry(0.08, h, d), makeMat('#e5ddce'));
				wallSide.position.set(-halfW + 0.04, 0.08 + h / 2, 0);
				const windowGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.62, Math.min(0.48, h * 0.4)), makeGlassMat());
				windowGlass.position.set(Math.min(halfW - 0.55, 0.35 + (w - 2.2) * 0.28), 0.08 + h * 0.62, -halfD + 0.09);
				const rug = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w - 0.9, 1.15 * roomWidthScale), 0.02, Math.min(d - 0.9, 0.9 * roomDepthScale)), makeMat('#7a322c'));
				rug.position.set(Math.min(halfW - 0.65, 0.28 + (w - 2.2) * 0.22), 0.09, Math.min(halfD - 0.6, 0.22));
				const bedX = -halfW + 0.64;
				const bedZ = -halfD + 0.78;
				const bedFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 1.25), makeMat('#6b4f3a'));
				bedFrame.position.set(bedX, 0.19, bedZ);
				const mattress = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.14, 1.18), makeMat('#f7f3eb'));
				mattress.position.set(bedX, 0.35, bedZ);
				const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.72), makeMat('#3a5f7d'));
				blanket.position.set(bedX, 0.37, bedZ + 0.24);
				const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.1, 0.26), makeMat('#faf8f3'));
				pillow.position.set(bedX, 0.46, bedZ - 0.42);
				const standX = Math.max(bedX + 0.72, Math.min(halfW - 0.28, 0.32 + (w - 2.2) * 0.35));
				const stand = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), makeMat('#6b4f3a'));
				stand.position.set(standX, 0.24, -halfD + 0.32);
				const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.18, 8), makeEmissiveMat('#ffe3a3', 1.1));
				lamp.position.set(standX, 0.5, -halfD + 0.32);
				group.add(floor, wallBack, wallSide, windowGlass, rug, bedFrame, mattress, blanket, pillow, stand, lamp);
				return group;
			}
			if (id.includes('fire-pit')) {
				const stoneMat = makeMat('#746e66');
				const ash = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.58, 0.08, 10), makeMat('#2b2622'));
				ash.position.y = -0.62;
				group.add(ash);
				for (let i = 0; i < 10; i++) {
					const a = (i / 10) * Math.PI * 2;
					const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), stoneMat);
					rock.position.set(Math.cos(a) * 0.58, -0.52, Math.sin(a) * 0.58);
					group.add(rock);
				}
				const logMat = makeMat('#4f3524');
				for (let i = 0; i < 3; i++) {
					const log = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.65, 6), logMat);
					log.rotation.z = Math.PI / 2 - 0.3;
					log.rotation.y = (i * Math.PI * 2) / 3;
					log.position.y = -0.48;
					group.add(log);
				}
				return group;
			}
			const recipe = buildTaxonomyPrimitiveRecipeV1(id);
			if (recipe.parts.length > 0) {
				return materializeTaxonomyRecipe(recipe);
			}
		}

		// Parametric & Three.js primitives
		const slug = id.split(':').pop() ?? id;
		let geom: THREE.BufferGeometry;
		let doubleSide = false;
		if (slug === 'quad_card') {
			geom = new THREE.PlaneGeometry(1.4, 1.4);
			doubleSide = true;
		} else if (slug === 'crossed_cards') {
			const cardMat = makeMat('#4b7a47', true);
			const a = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), cardMat);
			const b = a.clone();
			b.rotation.y = Math.PI / 2;
			group.add(a, b);
			return group;
		} else if (slug === 'tapered_prism' || slug === 'cylinder' || slug === 'cone') {
			geom = new THREE.CylinderGeometry(slug === 'cone' ? 0.02 : 0.35, 0.6, 1.35, 8);
		} else if (slug === 'wheel_disc') {
			geom = new THREE.CylinderGeometry(0.65, 0.65, 0.28, 14);
			geom.rotateX(Math.PI / 2);
		} else if (slug === 'lofted_tube' || slug === 'torus') {
			const curve = new THREE.CatmullRomCurve3([
				new THREE.Vector3(-0.7, -0.2, 0),
				new THREE.Vector3(-0.2, 0.45, 0.25),
				new THREE.Vector3(0.35, -0.25, -0.2),
				new THREE.Vector3(0.75, 0.2, 0)
			]);
			geom = new THREE.TubeGeometry(curve, 16, 0.14, 8, false);
		} else if (slug === 'wedge_ramp' || slug === 'ramp') {
			geom = buildRampGeometry();
		} else if (slug === 'icosphere_low' || slug === 'sphere') {
			geom = slug === 'icosphere_low' ? new THREE.IcosahedronGeometry(0.72, 1) : new THREE.SphereGeometry(0.68, 16, 12);
		} else if (slug === 'lathe_revolve') {
			const pts = [
				new THREE.Vector2(0.0, -0.65),
				new THREE.Vector2(0.36, -0.65),
				new THREE.Vector2(0.28, -0.1),
				new THREE.Vector2(0.45, 0.3),
				new THREE.Vector2(0.22, 0.65),
				new THREE.Vector2(0.0, 0.65)
			];
			geom = new THREE.LatheGeometry(pts, 12);
		} else if (slug === 'arch_ring') {
			geom = buildArchGeometry();
		} else if (slug === 'capsule') {
			geom = new THREE.CapsuleGeometry(0.38, 0.65, 6, 12);
		} else if (slug === 'plane' || slug === 'rectangle') {
			geom = new THREE.BoxGeometry(1.5, 0.06, 1.0);
		} else {
			geom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
		}

		group.add(new THREE.Mesh(geom, makeMat('#8d7b68', doubleSide)));
		return group;
	}

	function applyIllustrativeVisibility() {
		if (!currentGroup) return;
		currentGroup.traverse((obj) => {
			if (obj.userData?.fre107 === 'ILLUSTRATIVE') {
				obj.visible = !hideIllustrative;
			}
		});
	}

	function disposeLoadedModelResources(group: THREE.Group) {
		const materials = new Set<THREE.Material>();
		const textures = new Set<THREE.Texture>();
		group.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			object.geometry.dispose();
			for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
				materials.add(material);
				for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
			}
		});
		for (const material of materials) material.dispose();
		for (const texture of textures) texture.dispose();
	}

	function disposeGroup(group: THREE.Group | null) {
		if (!group) return;
		animationMixer?.stopAllAction();
		animationMixer?.uncacheRoot(group);
		animationMixer = null;
		localAnimationCount = 0;
		group.traverse((obj) => {
			if ((obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) {
				const mesh = obj as THREE.Mesh;
				mesh.geometry?.dispose();
			}
			if ((obj as THREE.Light).isLight) {
				(obj as THREE.Light).dispose?.();
			}
		});
		for (const mat of activeMaterials) mat.dispose();
		activeMaterials = [];
		for (const tex of activeTextures) tex.dispose();
		activeTextures = [];
		for (const release of sharedAssetReleases) release();
		sharedAssetReleases = [];
	}

	function syncCameraFrustum() {
		if (!canvasEl || !camera || !orthoCamera) return;
		const w = canvasEl.clientWidth || 520;
		const h = canvasEl.clientHeight || 240;
		const aspect = w / Math.max(1, h);
		camera.aspect = aspect;
		camera.updateProjectionMatrix();
		const halfH = 1.25;
		orthoCamera.left = -halfH * aspect;
		orthoCamera.right = halfH * aspect;
		orthoCamera.top = halfH;
		orthoCamera.bottom = -halfH;
		orthoCamera.updateProjectionMatrix();
	}

	function fitAndReplaceGroup(next: THREE.Group, preserveCamera = false) {
		if (!scene || !camera || !orthoCamera || !controls) return;
		if (currentGroup) {
			scene.remove(currentGroup);
			disposeGroup(currentGroup);
		}
		const rawBox = new THREE.Box3().setFromObject(next);
		const rawSize = new THREE.Vector3();
		rawBox.getSize(rawSize);
		if (!activeLegalSpec && !isBedroomMode) {
			metricAabb = {
				widthM: Number(rawSize.x.toFixed(2)),
				depthM: Number(rawSize.z.toFixed(2)),
				heightM: Number(rawSize.y.toFixed(2)),
				minY: 0
			};
		}
		const center = new THREE.Vector3();
		rawBox.getCenter(center);
		const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.01);
		const scale = 1.65 / maxDim;
		next.scale.setScalar(scale);
		// Ground normalized object strictly at y === 0 so base-pivot ring aligns visually.
		next.position.set(-center.x * scale, -rawBox.min.y * scale, -center.z * scale);
		scene.add(next);
		currentGroup = next;
		applyIllustrativeVisibility();
		if (!preserveCamera) resetCamera();
	}

	function resetCamera() {
		if (!camera || !orthoCamera || !controls) return;
		syncCameraFrustum();
		if (viewMode === '2d') {
			orthoCamera.up.set(0, 0, -1);
			orthoCamera.position.set(0, 4.5, 0);
			orthoCamera.lookAt(0, 0, 0);
			controls.object = orthoCamera;
			controls.enableRotate = false;
			controls.target.set(0, 0, 0);
		} else {
			camera.up.set(0, 1, 0);
			camera.position.set(2.2, 1.85, 2.55);
			controls.object = camera;
			controls.enableRotate = true;
			controls.target.set(0, 0.45, 0);
		}
		controls.update();
	}

	function setViewMode(mode: '3d' | '2d') {
		viewMode = mode;
		resetCamera();
	}

	function rebuildProcedural(preserveCamera = true) {
		if (!scene || !currentGroup) return;
		fitAndReplaceGroup(buildProceduralGroup(hit), preserveCamera);
	}

	function setBedroomParam(axis: 'w' | 'd' | 'h', scale: number) {
		const clamped = Math.max(0.7, Math.min(1.5, scale));
		if (axis === 'w') roomWidthScale = clamped;
		else if (axis === 'd') roomDepthScale = clamped;
		else roomHeightScale = clamped;
		if (isBedroomMode) rebuildProcedural(true);
	}

	function setLegalParam(key: string, value: number) {
		legalParams = { ...legalParams, [key]: value };
		if (activeLegalSpec) rebuildProcedural(true);
	}

	function toggleWireframe() {
		wireframe = !wireframe;
		for (const mat of activeMaterials) {
			if ('wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
		}
	}

	function registerLoadedMaterials(root: THREE.Group) {
		root.traverse((obj) => {
			if ((obj as THREE.Mesh).isMesh) {
				const m = obj as THREE.Mesh;
				if (!m.material) {
					m.material = makeMat('#b8ab96');
					return;
				}
				const mats = Array.isArray(m.material) ? m.material : [m.material];
				for (const mat of mats) {
					if (mat && 'wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
					if (!mat || activeMaterials.includes(mat)) continue;
					activeMaterials.push(mat);
					for (const value of Object.values(mat)) {
						if (value instanceof THREE.Texture && !activeTextures.includes(value)) activeTextures.push(value);
					}
				}
			}
		});
	}

	async function loadBundledModel(id: string) {
		const load = ++modelLoad;
		selectedBundledId = id;
		if (!scene) return;
		if (!id) {
			localLabel = null;
			status = '';
			fitAndReplaceGroup(buildProceduralGroup(hit));
			return;
		}
		const entry = findBundledCatalogModelV1(id);
		if (!entry) return;
		status = `Loading ${entry.label}...`;
		try {
			const res = await fetch(entry.url, { credentials: 'same-origin' });
			if (!res.ok) throw new Error(`HTTP ${res.status} loading ${entry.url}`);
			const buffer = await res.arrayBuffer();
			let loaded: THREE.Group;
			if (entry.format === 'obj') {
				const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
				loaded = new OBJLoader().parse(new TextDecoder().decode(buffer));
			} else {
				const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
				const gltf = await new GLTFLoader().parseAsync(buffer, '');
				loaded = gltf.scene;
			}
			if (load !== modelLoad || !scene) { disposeLoadedModelResources(loaded); return; }
			fitAndReplaceGroup(loaded);
			registerLoadedMaterials(loaded);
			localLabel = `${entry.label} (${formatBundledModelSizeV1(entry.bytes)})`;
			status = '';
		} catch (err) {
			if (load === modelLoad) status = err instanceof Error ? err.message : 'Failed to load bundled 3D model.';
		}
	}

	async function loadArtifactGlbUrl(url: string, label: string) {
		if (!scene || !url.startsWith('/parent-atlas/') || !url.endsWith('.glb')) return;
		const load = ++modelLoad;
		status = `Loading ${label}...`;
		try {
			const res = await fetch(url, { credentials: 'same-origin' });
			if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
			const buffer = await res.arrayBuffer();
			const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
			const gltf = await new GLTFLoader().parseAsync(buffer, '');
			const loaded = gltf.scene;
			if (load !== modelLoad || !scene) { disposeLoadedModelResources(loaded); return; }
			let meshCount = 0;
			const names: string[] = [];
			loaded.traverse((obj) => {
				if (obj instanceof THREE.Mesh) meshCount += 1;
				if (obj !== loaded && obj.name && !names.includes(obj.name) && names.length < 64) {
					let hasMesh = obj instanceof THREE.Mesh;
					if (!hasMesh) {
						obj.traverse((child) => {
							if (child instanceof THREE.Mesh) hasMesh = true;
						});
					}
					if (hasMesh) names.push(obj.name);
				}
			});
			fitAndReplaceGroup(loaded);
			registerLoadedMaterials(loaded);
			namedSceneObjects = names;
			selectedFocusObject = '';
			focusedLodTier = null;
			focusedProjectedPx = 0;
			localLabel = `${label} · ${meshCount} meshes (${formatBundledModelSizeV1(buffer.byteLength)})`;
			status = '';
		} catch (err) {
			if (load === modelLoad) status = err instanceof Error ? err.message : 'Failed to load scene GLB.';
		}
	}

	async function handleLocalModel(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !scene) return;
		const load = ++modelLoad;
		input.value = '';
		status = `Loading ${file.name}...`;
		try {
			const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
			const buffer = await file.arrayBuffer();
			let loaded: THREE.Group;
			let clips: THREE.AnimationClip[] = [];
			if (ext === 'obj') {
				const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
				loaded = new OBJLoader().parse(new TextDecoder().decode(buffer));
			} else if (ext === 'fbx') {
				const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
				loaded = new FBXLoader().parse(buffer, '');
			} else if (ext === 'glb' || ext === 'gltf') {
				const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
				const gltf = await new GLTFLoader().parseAsync(buffer, '');
				loaded = gltf.scene;
				clips = gltf.animations;
			} else {
				status = 'Unsupported format — use .glb, .gltf, .obj, or .fbx.';
				return;
			}
			if (load !== modelLoad || !scene) { disposeLoadedModelResources(loaded); return; }
			fitAndReplaceGroup(loaded);
			registerLoadedMaterials(loaded);
			if (clips.length) {
				animationMixer = new THREE.AnimationMixer(loaded);
				for (const clip of clips) animationMixer.clipAction(clip).play();
				localAnimationCount = clips.length;
			}
			selectedBundledId = '';
			localLabel = file.name;
			status = '';
		} catch (err) {
			if (load === modelLoad) status = err instanceof Error ? err.message : 'Failed to load local 3D file.';
		}
	}

	$effect(() => {
		const canvas = canvasEl;
		const currentHit = hit;
		const initBundled = initialBundledId;
		const initView = initialViewMode;
		if (!canvas) return;
		let raf = 0;
		try {
			renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
			renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
			renderer.setSize(canvas.clientWidth || 520, canvas.clientHeight || 240, false);

			scene = new THREE.Scene();
			scene.background = new THREE.Color('#23201c');
			scene.add(new THREE.HemisphereLight('#f6efe2', '#3d342c', 1.3));
			const key = new THREE.DirectionalLight('#fff5e4', 1.8);
			key.position.set(3, 5, 4);
			scene.add(key);
			const grid = new THREE.GridHelper(4, 16, '#8a7e68', '#3c362f');
			grid.position.y = 0;
			groundGrid = grid;
			scene.add(grid);

			// Base-pivot indicator at y = 0 (gold ring + crimson crosshair)
			const pm = new THREE.Group();
			const ring = new THREE.Mesh(
				new THREE.RingGeometry(0.11, 0.14, 24),
				new THREE.MeshBasicMaterial({ color: '#d4a64a', side: THREE.DoubleSide })
			);
			ring.rotation.x = -Math.PI / 2;
			ring.position.y = 0.004;
			const barX = new THREE.Mesh(
				new THREE.PlaneGeometry(0.32, 0.018),
				new THREE.MeshBasicMaterial({ color: '#b83c2c', side: THREE.DoubleSide })
			);
			barX.rotation.x = -Math.PI / 2;
			barX.position.y = 0.005;
			const barZ = barX.clone();
			barZ.rotation.z = Math.PI / 2;
			pm.add(ring, barX, barZ);
			pivotMarker = pm;
			scene.add(pm);

			const aspect = (canvas.clientWidth || 520) / Math.max(1, canvas.clientHeight || 240);
			camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 40);
			orthoCamera = new THREE.OrthographicCamera(-1.25 * aspect, 1.25 * aspect, 1.25, -1.25, 0.1, 40);
			controls = new OrbitControls(camera, canvas);
			controls.enableDamping = true;
			controls.dampingFactor = 0.08;

			untrack(() => {
				localLabel = null;
				viewMode = initView;
				const initLegal = findLegalDemonstrativePrimitiveV1(currentHit.id);
				legalParams = initLegal ? defaultParamsForSpecV1(initLegal) : {};
				selectedBundledId = initBundled;
				const artifactUrl =
					typeof currentHit.meta?.artifactUrl === 'string' &&
					currentHit.meta.artifactUrl.startsWith('/parent-atlas/') &&
					currentHit.meta.artifactUrl.endsWith('.glb')
						? currentHit.meta.artifactUrl
						: '';
				if (initBundled) {
					void loadBundledModel(initBundled);
				} else if (artifactUrl) {
					void loadArtifactGlbUrl(artifactUrl, currentHit.label);
				} else {
					const hintFx =
						currentHit.kind === 'ontology' || currentHit.kind === 'environment'
							? buildTaxonomyPrimitiveRecipeV1(currentHit.id).defaultFx
							: 'none';
					const defaultFx: FxMode = initialFxMode !== 'none' ? initialFxMode
						: currentHit.id.includes('fire-pit') ? 'fire' : hintFx;
					fitAndReplaceGroup(buildProceduralGroup(currentHit));
					applyFxMode(defaultFx);
				}
				status = '';
			});

			let prevTime = performance.now();
			const startTime = prevTime;
			const tick = () => {
				raf = requestAnimationFrame(tick);
				const now = performance.now();
				const dt = Math.min((now - prevTime) / 1000, 0.05);
				prevTime = now;
				fxUpdateFn?.(dt, (now - startTime) / 1000);
				animationMixer?.update(dt);
				controls?.update();
				const activeCam = viewMode === '2d' && orthoCamera ? orthoCamera : camera;
				if (renderer && scene && activeCam) renderer.render(scene, activeCam);
			};
			raf = requestAnimationFrame(tick);
		} catch (err) {
			status = err instanceof Error ? err.message : 'WebGL preview unavailable.';
		}

		return () => {
			modelLoad += 1;
			cancelAnimationFrame(raf);
			disposeFx();
			disposeGroup(currentGroup);
			currentGroup = null;
			if (pivotMarker) {
				pivotMarker.traverse((o) => {
					if ((o as THREE.Mesh).isMesh) {
						(o as THREE.Mesh).geometry?.dispose();
						((o as THREE.Mesh).material as THREE.Material)?.dispose();
					}
				});
				pivotMarker = null;
			}
			if (groundGrid) {
				groundGrid.geometry?.dispose();
				(groundGrid.material as THREE.Material)?.dispose?.();
				groundGrid = null;
			}
			controls?.dispose();
			controls = null;
			renderer?.dispose();
			renderer = null;
			scene = null;
			camera = null;
			orthoCamera = null;
		};
	});
</script>

<div class="mini-viewer">
	<div class="viewer-bar">
		<span class="viewer-title">
			{localLabel ? `Local Preview: ${localLabel}` : 'Interactive 3D Preview (drag to orbit, scroll to zoom)'}
			{#if localAnimationCount} · {localAnimationCount} animation clips{/if}
			{#if oceanTextureLevel} · Ocean Swell {oceanTextureLevel} × {oceanTextureLevel}{/if}
		</span>
		<div class="viewer-actions">
			<select
				class="mini-select"
				aria-label="Bundled static 3D model"
				value={selectedBundledId}
				onchange={(e) => void loadBundledModel((e.currentTarget as HTMLSelectElement).value)}
			>
				<option value="">Procedural preview</option>
				{#each BUNDLED_CATALOG_MODELS_V1 as model (model.id)}
					<option value={model.id}>{model.label} ({model.format.toUpperCase()} · {formatBundledModelSizeV1(model.bytes)})</option>
				{/each}
			</select>
			<select
				class="mini-select fx-select"
				aria-label="Atmosphere and particle FX"
				value={fxMode}
				onchange={(e) => applyFxMode((e.currentTarget as HTMLSelectElement).value as FxMode)}
			>
				<option value="none">FX: None</option>
				<option value="snow">FX: Snow</option>
				<option value="rain">FX: Rain + Wet</option>
				<option value="fire">FX: Fire / Embers</option>
				<option value="ocean">FX: Ocean Waves</option>
			</select>
			<button type="button" class="mini-btn" onclick={toggleWireframe}>
				{wireframe ? 'Solid' : 'Wireframe'}
			</button>
			<button type="button" class="mini-btn" onclick={resetCamera}>Reset View</button>
			<label class="mini-btn file-btn">
				Load .glb/.obj/.fbx
				<input type="file" accept=".glb,.gltf,.obj,.fbx" onchange={handleLocalModel} />
			</label>
		</div>
	</div>
	{#if previewIdentity.previewDiffersFromCatalog}
		<p class="viewer-title" role="status" data-testid="comp02-preview-override-notice" style="padding:0.25rem 0.6rem;background:#2b2416;color:#f2d08b;font-size:0.72rem;margin:0;border-bottom:1px solid #d8b26a;">
			Preview override active (<code>{previewIdentity.previewAssetId}</code>) — catalog identity remains <code>{previewIdentity.catalogAssetId}</code> (not saved as scene instance).
		</p>
	{/if}
	<div class="sub-bar">
		<div class="toggle-group" role="group" aria-label="Projection view mode">
			<button
				type="button"
				class="mini-btn"
				class:active-pill={viewMode === '3d'}
				onclick={() => setViewMode('3d')}
			>
				3D Orbit
			</button>
			<button
				type="button"
				class="mini-btn"
				class:active-pill={viewMode === '2d'}
				onclick={() => setViewMode('2d')}
			>
				2D Plan
			</button>
		</div>

		{#if activeLodManifest.length > 0}
			<div class="lod-quick" role="group" aria-label="Active model LOD manifest">
				<span class="sub-label">LOD:</span>
				{#each activeLodManifest as tier (tier.id)}
					<button
						type="button"
						class="mini-btn"
						class:active-pill={selectedBundledId === tier.id}
						onclick={() => void loadBundledModel(tier.id)}
					>
						{tier.tier} {tier.tris.toLocaleString()}t{tier.remeshVoxel ? ' ★' : ''}
					</button>
				{/each}
				<span class="lod-badge">GLB manifest</span>
			</div>
		{/if}

		<label class="fre-toggle">
			<input
				type="checkbox"
				checked={hideIllustrative}
				onchange={(e) => {
					hideIllustrative = (e.currentTarget as HTMLInputElement).checked;
					applyIllustrativeVisibility();
				}}
			/>
			<span>Hide illustrative</span>
		</label>

		{#if isBedroomMode}
			<div class="slider-strip">
				<label class="room-slider">
					<span class="sub-label">W: {roomWidthMeters}m</span>
					<input type="range" min="0.7" max="1.5" step="0.05" value={roomWidthScale} oninput={(e) => setBedroomParam('w', Number((e.currentTarget as HTMLInputElement).value))} />
				</label>
				<label class="room-slider">
					<span class="sub-label">D: {roomDepthMeters}m</span>
					<input type="range" min="0.7" max="1.5" step="0.05" value={roomDepthScale} oninput={(e) => setBedroomParam('d', Number((e.currentTarget as HTMLInputElement).value))} />
				</label>
				<label class="room-slider">
					<span class="sub-label">H: {roomHeightMeters}m</span>
					<input type="range" min="0.7" max="1.5" step="0.05" value={roomHeightScale} oninput={(e) => setBedroomParam('h', Number((e.currentTarget as HTMLInputElement).value))} />
				</label>
			</div>
		{:else if activeLegalSpec && activeLegalSpec.sliders.length > 0}
			<div class="slider-strip">
				{#each activeLegalSpec.sliders as s (s.key)}
					<label class="room-slider">
						<span class="sub-label">{s.label}: {(legalParams[s.key] ?? s.defaultValue).toFixed(s.step < 0.1 ? 2 : s.step < 1 ? 1 : 0)}{s.unit}</span>
						<input
							type="range"
							min={s.min}
							max={s.max}
							step={s.step}
							value={legalParams[s.key] ?? s.defaultValue}
							oninput={(e) => setLegalParam(s.key, Number((e.currentTarget as HTMLInputElement).value))}
						/>
					</label>
				{/each}
			</div>
		{/if}
	</div>
	<canvas
		bind:this={canvasEl}
		class="preview-canvas"
		class:drop-over={shaderDropOver}
		width="520"
		height="240"
		ondragover={handleViewportDragOver}
		ondragleave={handleViewportDragLeave}
		ondrop={handleViewportShaderDrop}
		aria-label="3D preview canvas (drop shader or texture cards to apply)"
	></canvas>
	{#if appliedShaderDrop}
		<div class="shader-drop-status" role="status" data-testid="viewport-shader-drop-status">
			{#if appliedShaderDrop.status === 'applied'}
				Applied <code>shader_id={appliedShaderDrop.shader_id}</code> ·
				<code>title_id={appliedShaderDrop.title_id}</code>
				{#if appliedShaderDrop.tile_id}
					· <code>tile_id={appliedShaderDrop.tile_id}</code>
				{/if}
				→ <span>{appliedShaderDrop.meshName}</span>
			{:else}
				Unsupported <code>shader_id={appliedShaderDrop.shader_id}</code> · existing material kept
			{/if}
		</div>
	{/if}
	{#if namedSceneObjects.length > 0}
		<div class="shader-drop-status" data-testid="scene-object-focus-bar">
			<label>
				Focus object:
				<select
					aria-label="Focus scene object"
					value={selectedFocusObject}
					onchange={(e) => focusNamedSceneObject((e.currentTarget as HTMLSelectElement).value)}
				>
					<option value="">Full scene ({namedSceneObjects.length} nodes)</option>
					{#each namedSceneObjects as objName (objName)}
						<option value={objName}>{objName}</option>
					{/each}
				</select>
			</label>
			{#if focusedLodTier}
				<span>· LOD: <code>{focusedLodTier}</code> (~{focusedProjectedPx}px · camera-only)</span>
			{/if}
		</div>
	{/if}
	<div class="taxonomy-meta-strip">
		<span class="fre-badge fre-{activeFre107}">FRE 107: {activeFre107}</span>
		<span class="aabb-readout">
			AABB {metricAabb.widthM.toFixed(2)}×{metricAabb.depthM.toFixed(2)}×{metricAabb.heightM.toFixed(2)}m · y₀={metricAabb.minY.toFixed(2)}
		</span>
		<span class="proj-readout">{viewMode === '2d' ? 'OrthographicCamera' : 'PerspectiveCamera'}</span>
		{#if activeLegalSpec}
			<span><code>{activeLegalSpec.family}</code></span>
			{#if activeLegalSpec.gapNote}
				<span class="tax-gap">Gap: {activeLegalSpec.gapNote}</span>
			{/if}
		{:else if activeTaxonomyRecipe}
			<span class="tax-badge tax-{activeTaxonomyRecipe.status}">{activeTaxonomyRecipe.status}</span>
			<span><code>{activeTaxonomyRecipe.family}</code> · ~{activeTaxonomyRecipe.estimatedTris} tris</span>
			{#if activeTaxonomyRecipe.gapNote}
				<span class="tax-gap">Gap: {activeTaxonomyRecipe.gapNote}</span>
			{/if}
		{/if}
	</div>
	{#if status}
		<p class="viewer-status" role="status">{status}</p>
	{/if}
</div>

<style>
	.mini-viewer {
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #23201c;
		overflow: hidden;
	}

	.viewer-bar {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.6rem;
		background: #f4f1ea;
		border-bottom: 1px solid var(--dossier-hairline, #1a1917);
	}

	.viewer-title {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.72rem;
		font-weight: 600;
		color: #141312;
	}

	.viewer-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.mini-select {
		max-width: 210px;
		padding: 0.2rem 0.4rem;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #ffffff;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.68rem;
	}

	.fx-select {
		max-width: 135px;
	}

	.mini-btn {
		display: inline-flex;
		align-items: center;
		padding: 0.22rem 0.5rem;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #faf8f3;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.68rem;
		font-weight: 600;
		cursor: pointer;
	}

	.mini-btn:hover {
		border-color: #67140f;
		color: #67140f;
	}

	.mini-btn.active-pill {
		background: #161412 !important;
		background-color: #161412 !important;
		color: #faf8f3 !important;
		border-color: #67140f !important;
	}

	.sub-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.55rem;
		padding: 0.32rem 0.6rem;
		background: #efe7d6;
		border-bottom: 1px solid var(--dossier-hairline, #1a1917);
	}

	.toggle-group,
	.lod-quick {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.sub-label {
		font-family: ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
		color: #2f2a24;
	}

	.lod-badge {
		font-family: ui-monospace, monospace;
		font-size: 0.64rem;
		padding: 0.1rem 0.35rem;
		background: #67140f;
		color: #faf8f3 !important;
	}

	.room-slider {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		margin-left: auto;
	}

	.room-slider input[type='range'] {
		width: 82px;
		accent-color: #67140f;
	}

	.slider-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
		width: 100%;
		padding-top: 0.25rem;
		border-top: 1px dashed #c9c1b2;
	}

	.fre-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin-left: auto;
		font-family: ui-monospace, monospace;
		font-size: 0.66rem;
		color: #2f2a24;
		cursor: pointer;
	}

	.fre-badge {
		padding: 0.08rem 0.35rem;
		font-size: 0.62rem;
		font-weight: 700;
		background: #2e4d34;
		color: #eef7ef !important;
	}

	.fre-MOVING {
		background: #1d4e78;
		color: #e8f3fc !important;
	}

	.fre-ILLUSTRATIVE {
		background: #7c4a10;
		color: #fdf2dc !important;
	}

	.aabb-readout,
	.proj-readout {
		color: #f4e6d8;
	}

	.file-btn input {
		display: none;
	}

	.preview-canvas {
		display: block;
		width: 100%;
		height: 240px;
		cursor: grab;
	}

	.preview-canvas:active {
		cursor: grabbing;
	}

	.preview-canvas.drop-over {
		outline: 2px dashed #38bdf8;
		outline-offset: -3px;
	}

	.shader-drop-status {
		padding: 0.35rem 0.6rem;
		font-size: 0.72rem;
		background: rgba(14, 116, 144, 0.14);
		border-top: 1px solid rgba(56, 189, 248, 0.35);
		color: #e0f2fe;
		overflow-wrap: anywhere;
	}

	.viewer-status {
		margin: 0;
		padding: 0.3rem 0.6rem;
		background: #f9eceb;
		color: #52100c;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.72rem;
	}

	.taxonomy-meta-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.45rem;
		padding: 0.3rem 0.6rem;
		background: #161412;
		color: #e6dfd1;
		border-top: 1px solid #3c3731;
		font-family: ui-monospace, monospace;
		font-size: 0.67rem;
	}

	.tax-badge {
		padding: 0.08rem 0.35rem;
		text-transform: uppercase;
		font-weight: 700;
		font-size: 0.62rem;
		background: #2e4d34;
		color: #eef7ef !important;
	}

	.tax-shared_family,
	.tax-material_swatch {
		background: #6b4b16;
		color: #fdf2dc !important;
	}

	.tax-gap {
		color: #e8b58a;
	}
</style>
