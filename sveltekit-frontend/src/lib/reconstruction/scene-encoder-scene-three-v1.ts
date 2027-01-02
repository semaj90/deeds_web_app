/**
 * Synthetic street scene for the scene-encoder demo. Nothing here is observed or measured.
 * Box, cylinder and sphere geometry come from the scene primitive registry. Surfaces use three.js
 * flat-shaded Lambert materials because the retro shader has no fog or instancing support.
 */
import * as THREE from 'three';
import { tileMemoryV1 } from '$lib/splat/n64-tile-budget-cache-v1.js';
import {
	buildCi4LodPyramidV1, decodeCi4ToRgbaV1, generateMaterialIndicesV1,
	PROCEDURAL_MATERIAL_BANK_V1, unpackCi4IndicesV1, type ProceduralMaterialKindV1
} from '$lib/spatial/procedural-material-bank-v1.js';
import { createScenePrimitiveMeshV1 } from '$lib/splat/scene-primitive-three-v1.js';
import { resolveSceneMaterialV1, type ScenePrimitiveKindV1 } from '$lib/splat/scene-primitive-registry-v1.js';
import { mulberry32V1 } from '$lib/spatial/scene-variant-manifest-v1.js';
import type { PromptBlockoutPlanV1 } from './prompt-blockout-v1.js';
import { SharedTextureRegistryV1 } from './shared-texture-registry-v1.js';
import {
	BLOCKOUT_GROUND_SLAB_Y_V1,
	BLOCKOUT_GROUND_SNAP_Y_V1,
	BLOCKOUT_MAX_POINT_LIGHTS_V1,
	clampBlockoutItemSizeV1,
	computeBlockoutMotionClassV1,
	isBlockoutCanopyV1,
	isBlockoutLampHeadV1,
	isBlockoutLightEmitterV1,
	isBlockoutSupportPillarV1,
	isElevatedBlockoutItemV1,
	orderBlockoutTwoPassV1
} from './blockout-postprocess-v1.js';

export const ENCODER_LAYERS_V1 = [
	{ id: 'buildings', label: 'Block buildings', motion: 'STATIC', illustrative: false },
	{ id: 'roads', label: 'Roads and crossings', motion: 'STATIC', illustrative: false },
	{ id: 'roundabout', label: 'Roundabout lawn', motion: 'STATIC', illustrative: false },
	{ id: 'vehicle', label: 'Yellow vehicle 01', motion: 'MOVING', illustrative: false },
	{ id: 'figures', label: 'Block figures', motion: 'STATIC', illustrative: false },
	{ id: 'trees', label: 'Trees', motion: 'STATIC', illustrative: true },
	{ id: 'grass', label: 'Grass', motion: 'STATIC', illustrative: true },
	{ id: 'hills', label: 'Hills', motion: 'STATIC', illustrative: true },
	{ id: 'clouds', label: 'Clouds', motion: 'STATIC', illustrative: true },
	{ id: 'fog', label: 'Distance haze (fog)', motion: 'EFFECT', illustrative: true },
	{ id: 'tiles', label: 'Procedural 4bpp tiles', motion: 'TEXTURE', illustrative: true }
] as const;
export type EncoderLayerIdV1 = (typeof ENCODER_LAYERS_V1)[number]['id'];
export type EncoderMaterialLookV1 = 'flat' | 'ps1' | 'n64' | 'preview128';

const SKY = '#a9d3ee';
type Vec3 = [number, number, number];

export function buildEncoderSceneV1() {
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(SKY);
	const fog = new THREE.Fog(SKY, 55, 175);
	scene.fog = fog;
	const hemi = new THREE.HemisphereLight('#eaf6ff', '#6f8a5c', 1.7);
	scene.add(hemi);
	const sun = new THREE.DirectionalLight('#fff1d6', 1.7);
	sun.position.set(25, 40, 15);
	scene.add(sun);
	const nightFill = new THREE.DirectionalLight('#ffdca8', 0);
	nightFill.position.set(-14, 18, 16);
	scene.add(nightFill);

	const groups = {} as Record<Exclude<EncoderLayerIdV1, 'fog' | 'tiles'>, THREE.Group>;
	for (const { id, illustrative, motion } of ENCODER_LAYERS_V1) {
		if (id === 'fog' || id === 'tiles') continue;
		groups[id] = new THREE.Group();
		groups[id].name = id;
		groups[id].userData = { motionClass: illustrative ? 'ILLUSTRATIVE' : motion, calibrated: false };
		scene.add(groups[id]);
	}

	const materials = new Map<string, THREE.MeshLambertMaterial>();
	const mat = (color: string, useFog = true) => {
		const key = `${color}:${useFog}`;
		let m = materials.get(key);
		if (!m) materials.set(key, (m = new THREE.MeshLambertMaterial({ color, flatShading: true, fog: useFog })));
		return m;
	};

	// One registry prototype per kind, normalised to a unit cube so callers pass sizes directly.
	const unit = new Map<ScenePrimitiveKindV1, THREE.BufferGeometry>();
	const unitGeometry = (kind: 'box' | 'cylinder' | 'sphere') => {
		let geometry = unit.get(kind);
		if (!geometry) {
			const prototype = createScenePrimitiveMeshV1(kind, { detail: 'retro' });
			(prototype.material as THREE.Material).dispose();
			geometry = prototype.geometry;
			geometry.computeBoundingBox();
			const size = geometry.boundingBox!.getSize(new THREE.Vector3());
			geometry.scale(1 / size.x, 1 / size.y, 1 / size.z);
			unit.set(kind, geometry);
		}
		return geometry;
	};
	const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: string, size: Vec3, at: Vec3) => {
		const mesh = new THREE.Mesh(geometry, mat(color));
		mesh.scale.set(...size);
		mesh.position.set(...at);
		parent.add(mesh);
		return mesh;
	};
	const box = (parent: THREE.Object3D, color: string, size: Vec3, at: Vec3) => add(parent, unitGeometry('box'), color, size, at);
	const disc = (parent: THREE.Object3D, color: string, diameter: number, height: number, y: number) =>
		add(parent, new THREE.CylinderGeometry(0.5, 0.5, 1, 32), color, [diameter, height, diameter], [0, y, 0]);

	// Ground (always shown)
	const ground = new THREE.Mesh(new THREE.CircleGeometry(150, 48).rotateX(-Math.PI / 2), mat('#a8c98a'));
	ground.name = 'synthetic-ground';
	ground.userData = { motionClass: 'STATIC', calibrated: false };
	scene.add(ground);

	// Roads and roundabout
	box(groups.roads, '#6f777c', [7, 0.08, 96], [0, 0.04, 0]);
	box(groups.roads, '#6f777c', [96, 0.08, 7], [0, 0.045, 0]);
	disc(groups.roads, '#6f777c', 18, 0.1, 0.05);
	for (let d = 14; d <= 46; d += 4) {
		for (const s of [-1, 1]) {
			box(groups.roads, '#f1ead2', [0.18, 0.02, 2], [0, 0.1, s * d]);
			box(groups.roads, '#f1ead2', [2, 0.02, 0.18], [s * d, 0.1, 0]);
		}
	}
	for (let o = -2.8; o <= 2.8; o += 0.93) {
		for (const s of [-1, 1]) {
			box(groups.roads, '#f4f4ee', [0.45, 0.02, 1.8], [o, 0.11, s * 10.6]);
			box(groups.roads, '#f4f4ee', [1.8, 0.02, 0.45], [s * 10.6, 0.11, o]);
		}
	}
	disc(groups.roundabout, '#ded8c4', 8.4, 0.3, 0.2);
	disc(groups.roundabout, '#7fae5c', 7.4, 0.34, 0.25);
	disc(groups.roundabout, '#cbb893', 2, 0.6, 0.5);

	// Buildings: body, roof slab and instanced windows
	const blocks: { at: [number, number]; size: Vec3; color: string }[] = [
		{ at: [-17, -15], size: [10, 9, 9], color: '#d9a98c' },
		{ at: [-30, -13], size: [9, 6, 8], color: '#e6d3b1' },
		{ at: [-14, -30], size: [8, 12, 8], color: '#c9b7a5' },
		{ at: [16, -16], size: [11, 8, 9], color: '#e2c9a0' },
		{ at: [30, -15], size: [8, 11, 9], color: '#c58f7a' },
		{ at: [15, -31], size: [10, 6, 8], color: '#d8d3c6' },
		{ at: [-18, 15], size: [9, 5, 8], color: '#d8d3c6' },
		{ at: [19, 16], size: [9, 4.5, 9], color: '#cfa98f' }
	];
	const buildingMeshes: { mesh: THREE.Mesh; flat: THREE.MeshLambertMaterial }[] = [];
	const windows: Vec3[] = [];
	const sideWindows: Vec3[] = [];
	for (const { at: [x, z], size: [w, h, d], color } of blocks) {
		const body = box(groups.buildings, color, [w, h, d], [x, h / 2, z]);
		buildingMeshes.push({ mesh: body, flat: body.material as THREE.MeshLambertMaterial });
		box(groups.buildings, '#8d6a5f', [w + 0.5, 0.4, d + 0.5], [x, h + 0.2, z]);
		for (let y = 1.6; y < h - 0.6; y += 2) {
			for (let o = -w / 2 + 1.3; o <= w / 2 - 1; o += 1.9) for (const s of [-1, 1]) windows.push([x + o, y, z + (s * d) / 2]);
			for (let o = -d / 2 + 1.3; o <= d / 2 - 1; o += 1.9) for (const s of [-1, 1]) sideWindows.push([x + (s * w) / 2, y, z + o]);
		}
	}
	const dummy = new THREE.Object3D();
	const instanced = (
		parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: string,
		items: readonly { at: Vec3; size: Vec3; turn?: number; lean?: number }[]
	) => {
		const mesh = new THREE.InstancedMesh(geometry, mat(color), items.length);
		items.forEach((item, i) => {
			dummy.position.set(...item.at);
			dummy.scale.set(...item.size);
			dummy.rotation.set(item.lean ?? 0, item.turn ?? 0, 0);
			dummy.updateMatrix();
			mesh.setMatrixAt(i, dummy.matrix);
		});
		parent.add(mesh);
		return mesh;
	};
	instanced(groups.buildings, unitGeometry('box'), '#4d6377', windows.map((at) => ({ at, size: [0.9, 1.1, 0.12] as Vec3 })));
	instanced(groups.buildings, unitGeometry('box'), '#4d6377', sideWindows.map((at) => ({ at, size: [0.12, 1.1, 0.9] as Vec3 })));

	// Yellow vehicle, long axis along z
	const vehicle = groups.vehicle;
	box(vehicle, '#f2c230', [2, 0.75, 3.9], [0, 0.85, 0]);
	box(vehicle, '#f7d75c', [1.8, 0.7, 2], [0, 1.55, 0.2]);
	box(vehicle, '#34495c', [1.82, 0.45, 1.6], [0, 1.6, 0.2]);
	for (const x of [-1, 1]) for (const z of [-1.25, 1.25]) {
		add(vehicle, unitGeometry('cylinder'), '#2b2d31', [0.8, 0.35, 0.8], [x, 0.45, z]).rotation.z = Math.PI / 2;
	}

	// Block figures
	const people: [number, number, string][] = [[5, 17, '#a4553f'], [-5.2, 12, '#3f6ea4'], [6, -11, '#7a5a9c'], [-12, 5, '#3f8a70'], [4.8, 22, '#b08a3c']];
	for (const [x, z, shirt] of people) {
		for (const leg of [-0.17, 0.17]) box(groups.figures, '#2f4268', [0.24, 0.85, 0.3], [x + leg, 0.43, z]);
		box(groups.figures, shirt, [0.72, 0.8, 0.42], [x, 1.25, z]);
		add(groups.figures, unitGeometry('sphere'), '#e3b894', [0.5, 0.5, 0.5], [x, 1.92, z]);
	}

	// Illustrative scenery: seeded placement kept off roads, buildings and the roundabout
	const random = mulberry32V1(16742);
	const clear = (x: number, z: number, margin: number) =>
		Math.abs(x) > 3.5 + margin && Math.abs(z) > 3.5 + margin && Math.hypot(x, z) > 9 + margin &&
		!blocks.some(({ at, size }) => Math.abs(x - at[0]) < size[0] / 2 + margin && Math.abs(z - at[1]) < size[2] / 2 + margin);
	const scatter = (count: number, spread: number, margin: number) => {
		const points: [number, number][] = [];
		while (points.length < count) {
			const x = (random() - 0.5) * spread;
			const z = (random() - 0.5) * spread;
			if (clear(x, z, margin)) points.push([x, z]);
		}
		return points;
	};
	const blob = new THREE.IcosahedronGeometry(0.5, 1);
	// Trees stay out of the corridors between the street-level keyframe cameras and their targets.
	const spots = scatter(170, 110, 2).filter(([x, z]) => !(x > 2 && x < 13 && z > 8 && z < 34) && !(x > -19 && x < -2 && z > -9 && z < 22));
	spots.push([-2, 0], [1.8, 1.4], [0.8, -2]);
	const trees = spots.map(([x, z]) => ({ x, z, s: Math.abs(x) < 4 && Math.abs(z) < 4 ? 0.55 : 0.8 + random() * 0.7, turn: random() * Math.PI }));
	instanced(groups.trees, unitGeometry('cylinder'), '#6b4a36', trees.map(({ x, z, s }) => ({ at: [x, s, z] as Vec3, size: [0.4 * s, 2 * s, 0.4 * s] as Vec3 })));
	instanced(groups.trees, blob, '#4e8b62', trees.map(({ x, z, s, turn }) => ({ at: [x, 2.7 * s, z] as Vec3, size: [2.7 * s, 2.3 * s, 2.7 * s] as Vec3, turn })));

	const tufts = scatter(4800, 76, 0.4).flatMap(([x, z]) => [0, 1].map((i) => {
		const h = 0.35 + random() * 0.55;
		return { at: [x + i * 0.22, h / 2, z + i * 0.14] as Vec3, size: [0.26, h, 0.26] as Vec3, turn: random() * 6, lean: (random() - 0.5) * 0.5 };
	}));
	instanced(groups.grass, new THREE.ConeGeometry(0.5, 1, 3), '#86b357', tufts);

	const hillGeometry = new THREE.IcosahedronGeometry(1, 1);
	for (let i = 0; i < 26; i++) {
		const angle = (i / 26) * Math.PI * 2 + random() * 0.2;
		const far = i % 2 === 0;
		const radius = (far ? 112 : 82) + random() * 10;
		add(groups.hills, hillGeometry, far ? '#6f93ad' : '#7ca67f',
			[17 + random() * 10, (far ? 17 : 8) + random() * 6, 15 + random() * 8],
			[Math.cos(angle) * radius, -1, Math.sin(angle) * radius]);
	}

	for (let i = 0; i < 9; i++) {
		const angle = (i / 9) * Math.PI * 2 + random() * 0.4;
		const x = Math.cos(angle) * 105;
		const z = Math.sin(angle) * 105;
		const y = 24 + random() * 14;
		for (let p = -2; p <= 2; p++) {
			const s = 11 - Math.abs(p) * 2 + random() * 3;
			const puff = new THREE.Mesh(blob, mat('#ffffff', false));
			puff.scale.set(s, s * 0.55, s);
			puff.position.set(x - Math.sin(angle) * p * 5.5, y - Math.abs(p), z + Math.cos(angle) * p * 5.5);
			groups.clouds.add(puff);
		}
	}

	// One registry per scene renderer. Sampler and UV repeat join the recipe in the cache key.
	const textureRegistry = new SharedTextureRegistryV1();
	const surfacePages = new Map<string, { texture: THREE.Texture; packedBytes: number; decodedBytes: number }>();
	let materialLook: EncoderMaterialLookV1 = 'flat';
	const surfacePyramids = new Map<ProceduralMaterialKindV1, ReturnType<typeof buildCi4LodPyramidV1>>();
	const surfacePage = (surface: ProceduralMaterialKindV1, look: Exclude<EncoderMaterialLookV1, 'flat'>) => {
		const recipe = PROCEDURAL_MATERIAL_BANK_V1.find((entry) => entry.id === surface)!;
		const side = look === 'ps1' ? 32 : look === 'preview128' ? 128 : recipe.width;
		let ladder = surfacePyramids.get(surface);
		if (!ladder) {
			ladder = buildCi4LodPyramidV1(generateMaterialIndicesV1(surface, 128, recipe.defaultSeed), surface);
			surfacePyramids.set(surface, ladder);
		}
		const rung = ladder.find((entry) => entry.size === side)!;
		const key = `public-template:surface.v1:${surface}:${look}:${side}:${rung.sha256}:${recipe.paletteHex.join('.')}:r${recipe.uvScaleU}x${recipe.uvScaleV}`;
		let page = surfacePages.get(key);
		if (page) return page;
		const { packedBytes, decodedBytes } = tileMemoryV1(side, side);
		const texture = textureRegistry.acquire(key, () => {
			const rgba = decodeCi4ToRgbaV1(unpackCi4IndicesV1(rung.packedBlob, side), recipe.paletteHex);
			const tex = new THREE.DataTexture(rgba, side, side, THREE.RGBAFormat);
			tex.colorSpace = THREE.SRGBColorSpace;
			tex.magFilter = look === 'ps1' ? THREE.NearestFilter : THREE.LinearFilter;
			tex.minFilter = tex.magFilter;
			tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
			tex.repeat.set(recipe.uvScaleU, recipe.uvScaleV);
			tex.needsUpdate = true;
			return tex;
		}, decodedBytes, 0);
		page = { texture, packedBytes, decodedBytes };
		surfacePages.set(key, page);
		return page;
	};
	const groundFlat = ground.material as THREE.MeshLambertMaterial;
	const groundTiled = new THREE.MeshLambertMaterial({ flatShading: true });
	const brickTiled = new THREE.MeshLambertMaterial({ flatShading: true });
	const extraMaterials: THREE.Material[] = [groundTiled, brickTiled];

	const setTiles = (visible: boolean) => {
		if (visible) {
			groundTiled.map = surfacePage('vegetation', 'ps1').texture;
			brickTiled.map = surfacePage('brick', 'ps1').texture;
		}
		ground.material = visible ? groundTiled : groundFlat;
		for (const entry of buildingMeshes) {
			entry.mesh.material = visible ? brickTiled : entry.flat;
		}
	};

	const defaultGroundColor = new THREE.Color('#a8c98a');
	const defaultSkyColor = new THREE.Color(SKY);
	const blockoutRoot = new THREE.Group();
	blockoutRoot.name = 'prompt-blockout-root';
	blockoutRoot.visible = false;
	const blockoutStructural = new THREE.Group();
	blockoutStructural.name = 'prompt-blockout-structural';
	const blockoutScenery = new THREE.Group();
	blockoutScenery.name = 'prompt-blockout-scenery';
	const blockoutLights = new THREE.Group();
	blockoutLights.name = 'prompt-blockout-lights';
	const blockoutGroundSlab = new THREE.Mesh(
		new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2),
		new THREE.MeshLambertMaterial({ color: '#3b4048', flatShading: true, fog: true })
	);
	blockoutGroundSlab.name = 'prompt-blockout-asphalt-slab';
	blockoutGroundSlab.userData = { motionClass: 'STATIC', calibrated: false };
	blockoutGroundSlab.position.y = BLOCKOUT_GROUND_SLAB_Y_V1;
	blockoutGroundSlab.receiveShadow = true;
	blockoutRoot.add(blockoutGroundSlab, blockoutStructural, blockoutScenery, blockoutLights);
	scene.add(blockoutRoot);

	let blockoutActive = false;
	const blockoutGroundColor = new THREE.Color();
	let blockoutGeometries: THREE.BufferGeometry[] = [];
	const blockoutMaterials = new Map<string, THREE.MeshLambertMaterial>();
	const blockoutMeshesById = new Map<string, THREE.Mesh>();
	const blockoutLightsById = new Map<string, THREE.PointLight[]>();
	let latestHidden: readonly EncoderLayerIdV1[] = ['tiles'];

	const placeOnGround = (mesh: THREE.Mesh, targetY = 0) => {
		mesh.updateMatrixWorld(true);
		const box3 = new THREE.Box3().setFromObject(mesh);
		mesh.position.y += targetY - box3.min.y;
		mesh.updateMatrixWorld(true);
	};

	const disposeBlockout = () => {
		for (const g of blockoutGeometries) g.dispose();
		for (const m of blockoutMaterials.values()) m.dispose();
		for (const lights of blockoutLightsById.values()) {
			for (const light of lights) light.dispose();
		}
		blockoutGeometries = [];
		blockoutMaterials.clear();
		blockoutMeshesById.clear();
		blockoutLightsById.clear();
		blockoutStructural.clear();
		blockoutScenery.clear();
		blockoutLights.clear();
	};

	const syncVisibility = (hidden: readonly EncoderLayerIdV1[]) => {
		latestHidden = hidden;
		const isHidden = (id: EncoderLayerIdV1) => hidden.includes(id);
		scene.fog = isHidden('fog') ? null : fog;
		if (blockoutActive) {
			for (const key of Object.keys(groups) as Array<keyof typeof groups>) {
				groups[key].visible = false;
			}
			blockoutRoot.visible = true;
			// Blockout visibility is per item. Hidden demo trees must not hide a new plan.
			blockoutScenery.visible = true;
			ground.material = groundFlat;
		} else {
			blockoutRoot.visible = false;
			for (const key of Object.keys(groups) as Array<keyof typeof groups>) {
				groups[key].visible = !isHidden(key);
			}
			setTiles(!isHidden('tiles'));
		}
	};

	const applyBlockoutPlan = (plan: PromptBlockoutPlanV1 | null) => {
		disposeBlockout();
		if (!plan) {
			blockoutActive = false;
			scene.background = defaultSkyColor.clone();
			fog.color.copy(defaultSkyColor);
			groundFlat.color.copy(defaultGroundColor);
			hemi.color.set('#eaf6ff');
			hemi.groundColor.set('#6f8a5c');
			hemi.intensity = 1.7;
			sun.intensity = 1.7;
			nightFill.intensity = 0;
			syncVisibility(latestHidden);
			return;
		}
		blockoutActive = true;
		const sky = new THREE.Color(plan.skyColor);
		scene.background = sky;
		fog.color.copy(sky);
		groundFlat.color.set(plan.groundColor);
		const hsl = { h: 0, s: 0, l: 0 };
		sky.getHSL(hsl);
		const isNight = hsl.l < 0.35;
		// Guarantee a readable dark asphalt matte ground slab & non-black night ambient floor.
		const groundCol = new THREE.Color(plan.groundColor);
		const groundHsl = { h: 0, s: 0, l: 0 };
		groundCol.getHSL(groundHsl);
		if (isNight && groundHsl.l < 0.16) {
			groundCol.set('#3b4048');
		}
		groundFlat.color.copy(groundCol);
		blockoutGroundColor.copy(groundCol);
		hemi.color.set(isNight ? '#5b719b' : '#eaf6ff');
		hemi.groundColor.set(isNight ? '#38332c' : '#6f8a5c');
		hemi.intensity = isNight ? 0.95 : 1.7;
		sun.intensity = isNight ? 0.85 : 1.7;
		nightFill.intensity = isNight ? 1.15 : 0;

		// Two-pass snapping: ground-resting items (pillars, pumps, vehicles, figures) place FIRST
		// so clamped pillar heights feed exact worldBox.max.y into Pass 2 for elevated canopies/signs.
		let placedLights = 0;
		let pillarTopY = 0;
		const orderedItems = orderBlockoutTwoPassV1(plan.items);

		for (const item of orderedItems) {
			const mesh = createScenePrimitiveMeshV1(item.kind, { detail: 'retro', material: item.material, name: item.id });
			(mesh.material as THREE.Material).dispose();
			const geometry = mesh.geometry;
			geometry.computeBoundingBox();
			const box3 = geometry.boundingBox!;
			const center = box3.getCenter(new THREE.Vector3());
			const size = box3.getSize(new THREE.Vector3());
			geometry.translate(-center.x, -center.y, -center.z);
			geometry.scale(
				size.x > 1e-5 ? 1 / size.x : 1,
				size.y > 1e-5 ? 1 / size.y : 1,
				size.z > 1e-5 ? 1 / size.z : 1
			);
			const colorHex = item.color ?? resolveSceneMaterialV1(item.material).color;
			const isEmitter = isBlockoutLightEmitterV1(item.id, item.label);
			const isLampHead = isBlockoutLampHeadV1(item.id, item.label);
		const materialKey = JSON.stringify([colorHex, item.layer === 'scenery', isEmitter, isLampHead]);
		let lambert = blockoutMaterials.get(materialKey);
		if (!lambert) {
			lambert = new THREE.MeshLambertMaterial({
				color: colorHex,
				flatShading: true,
				fog: item.layer !== 'scenery',
				emissive: isNight && isLampHead ? '#ffe4b5' : isNight && isEmitter ? '#332819' : '#000000',
				emissiveIntensity: isNight && isLampHead ? 0.9 : isNight && isEmitter ? 0.35 : 0
			});
			blockoutMaterials.set(materialKey, lambert);
		}
			mesh.material = lambert;
			// Minimum readable scale for pillars/poles/figures when the LLM returns stubs.
			const scaledSize = clampBlockoutItemSizeV1(item);
			mesh.position.set(...item.position);
			mesh.scale.set(...scaledSize);
			mesh.rotation.y = (item.rotationYDeg * Math.PI) / 180;

			// Base-pivot normalization: Pass 1 snaps ground-resting items above the asphalt slab.
		const elevated = isElevatedBlockoutItemV1(item.id, item.label) ||
			(plan.modelId === 'local-gas-station-v1' && (item.id === 'store-glass' || item.id === 'sedan-glass'));
			if (elevated) {
				if (isBlockoutCanopyV1(item.id, item.label) && pillarTopY > 0) {
					placeOnGround(mesh, pillarTopY);
				} else if (item.anchor === 'bottom') {
					placeOnGround(mesh, Math.max(BLOCKOUT_GROUND_SNAP_Y_V1, item.position[1]));
				}
			} else {
				placeOnGround(mesh, BLOCKOUT_GROUND_SNAP_Y_V1);
				if (isBlockoutSupportPillarV1(item.id, item.label)) {
					const pillarBox = new THREE.Box3().setFromObject(mesh);
					pillarTopY = Math.max(pillarTopY, pillarBox.max.y);
				}
			}

			mesh.userData = {
				...mesh.userData,
				blockoutId: item.id,
				label: item.label,
				layer: item.layer,
				motionClass: computeBlockoutMotionClassV1(item),
				illustrative: item.illustrative,
				calibrated: false
			};
			blockoutGeometries.push(geometry);
			blockoutMeshesById.set(item.id, mesh);
			(item.illustrative ? blockoutScenery : blockoutStructural).add(mesh);

			if (isEmitter && isNight && placedLights < BLOCKOUT_MAX_POINT_LIGHTS_V1) {
				const worldBox = new THREE.Box3().setFromObject(mesh);
				const lightCenter = worldBox.getCenter(new THREE.Vector3());
				const point = new THREE.PointLight(0xffe4b5, 22, 28, 1.4);
				point.userData = { blockoutId: item.id, motionClass: computeBlockoutMotionClassV1(item), calibrated: false };
				point.castShadow = false;
				const isCanopy = isBlockoutCanopyV1(item.id, item.label);
				point.position.set(
					lightCenter.x,
					isCanopy ? Math.max(2.6, worldBox.min.y - 0.3) : Math.max(2.8, worldBox.max.y - 0.2),
					lightCenter.z
				);
				blockoutLights.add(point);
				blockoutLightsById.set(item.id, [point]);
				placedLights += 1;
			}
		}
		syncVisibility(latestHidden);
	};

	const blockoutSurface = (id: string): ProceduralMaterialKindV1 => {
		if (id.includes('glass')) return 'shared_glass';
		if (id.includes('marking')) return 'road_markings';
		if (id.includes('hedge') || id.includes('tree')) return 'vegetation';
		if (id.includes('wheel')) return 'asphalt';
		if (id.includes('pump') || id.includes('sedan')) return 'painted_metal';
		if (id.includes('canopy') || id.includes('lamp')) return 'emissive_panel';
		if (id.includes('steel')) return 'brushed_steel';
		if (id.includes('wall')) return 'brick';
		return 'concrete';
	};
	const baseMaterialByMesh = new Map<THREE.Mesh, THREE.Material>();
	const surfaceMaterials = new Map<string, THREE.MeshLambertMaterial>();
	const applyMaterialLook = () => {
		const slab = blockoutGroundSlab.material;
		const activePages = new Set<ReturnType<typeof surfacePage>>();
		const page = (surface: ProceduralMaterialKindV1) => {
			const result = surfacePage(surface, materialLook as Exclude<EncoderMaterialLookV1, 'flat'>);
			activePages.add(result);
			return result.texture;
		};
		slab.map = blockoutActive && materialLook !== 'flat' ? page('asphalt') : null;
		if (slab.map) slab.color.set('#ffffff');
		else slab.color.copy(blockoutGroundColor);
		slab.needsUpdate = true;
		for (const [id, mesh] of blockoutMeshesById) {
			if (!baseMaterialByMesh.has(mesh)) baseMaterialByMesh.set(mesh, mesh.material as THREE.Material);
			if (materialLook === 'flat') {
				mesh.material = baseMaterialByMesh.get(mesh)!;
				continue;
			}
			const surface = blockoutSurface(id);
			const key = `${materialLook}:${surface}`;
			let material = surfaceMaterials.get(key);
			const map = page(surface);
			if (!material) {
				material = new THREE.MeshLambertMaterial({
					map, flatShading: true,
					emissive: surface === 'emissive_panel' ? '#bb8260' : '#000000',
					emissiveIntensity: surface === 'emissive_panel' ? 0.65 : 0
				});
				surfaceMaterials.set(key, material);
			}
			mesh.material = material;
		}
		return {
			pages: activePages.size,
			packedBytes: [...activePages].reduce((sum, value) => sum + value.packedBytes, 0),
			decodedBytes: [...activePages].reduce((sum, value) => sum + value.decodedBytes, 0),
			cachedDecodedBytes: textureRegistry.stats().estimatedGpuBytes
		};
	};

	const setBlockoutItemVisible = (id: string, visible: boolean) => {
		const mesh = blockoutMeshesById.get(id);
		if (mesh) mesh.visible = visible;
		const lights = blockoutLightsById.get(id);
		if (lights) {
			for (const light of lights) light.visible = visible;
		}
	};

	return {
		scene,
		vehicle,
		applyBlockoutPlan(plan: PromptBlockoutPlanV1 | null) {
			baseMaterialByMesh.clear();
			applyBlockoutPlan(plan);
			return applyMaterialLook();
		},
		setMaterialLook(look: EncoderMaterialLookV1) {
			materialLook = look;
			return applyMaterialLook();
		},
		setTimeOfDay(profile: 'dawn' | 'day' | 'night') {
			const lighting = profile === 'dawn'
				? { sky: '#d19483', hemi: '#ffd0a0', ground: '#6f594a', ambient: 1.05, sun: 1.15, fill: 0.2 }
				: profile === 'night'
					? { sky: '#10182a', hemi: '#5b719b', ground: '#38332c', ambient: 0.72, sun: 0.35, fill: 0.9 }
					: { sky: SKY, hemi: '#eaf6ff', ground: '#6f8a5c', ambient: 1.7, sun: 1.7, fill: 0 };
			scene.background = new THREE.Color(lighting.sky);
			fog.color.set(lighting.sky);
			groundFlat.color.set(profile === 'night' ? '#3b4048' : defaultGroundColor);
			hemi.color.set(lighting.hemi);
			hemi.groundColor.set(lighting.ground);
			hemi.intensity = lighting.ambient;
			sun.intensity = lighting.sun;
			nightFill.intensity = lighting.fill;
		},
		setBlockoutItemVisible,
		setLayer(id: EncoderLayerIdV1, visible: boolean) {
			const next = visible ? latestHidden.filter((h) => h !== id) : [...new Set([...latestHidden, id])];
			syncVisibility(next);
		},
		setSceneryVisible(visible: boolean) {
			blockoutScenery.visible = visible;
		},
		dispose() {
			disposeBlockout();
			blockoutGroundSlab.geometry.dispose();
			(blockoutGroundSlab.material as THREE.Material).dispose();
			const geometries = new Set<THREE.BufferGeometry>(unit.values());
			scene.traverse((object) => {
				if (object instanceof THREE.Mesh) geometries.add(object.geometry);
				if (object instanceof THREE.InstancedMesh) object.dispose();
			});
			for (const geometry of geometries) geometry.dispose();
			for (const material of materials.values()) material.dispose();
			for (const material of extraMaterials) material.dispose();
			for (const material of surfaceMaterials.values()) material.dispose();
			textureRegistry.disposeAll();
			surfacePages.clear();
			surfacePyramids.clear();
			baseMaterialByMesh.clear();
			scene.clear();
		}
	};
}
