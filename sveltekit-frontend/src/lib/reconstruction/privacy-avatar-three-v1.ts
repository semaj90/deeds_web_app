import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
import { BUNDLED_CATALOG_MODELS_V1 } from '$lib/reconstruction/bundled-catalog-models-v1.js';

export const PRIVACY_AVATAR_WIDTH = 1280;
export const PRIVACY_AVATAR_HEIGHT = 720;
export const PRIVACY_AVATAR_FPS = 24;
export const PRIVACY_AVATAR_FRAMES = 192;
export const PRIVACY_AVATAR_MEDIA = '/demos/cutscene-shots/gemini-privacy';

export interface PrivacyAvatarFrameV1 {
	frame: number;
	pts: number;
	seconds: number;
	x: number;
	y: number;
	angle: number;
	height: number;
	width: number;
	coverCheck: [number, number];
}

export function readPrivacyAvatarFramesV1(value: unknown): PrivacyAvatarFrameV1[] {
	const manifest = value as { width?: number; height?: number; fps?: number; frames?: PrivacyAvatarFrameV1[] } | null;
	if (manifest?.width !== PRIVACY_AVATAR_WIDTH || manifest.height !== PRIVACY_AVATAR_HEIGHT
		|| manifest.fps !== PRIVACY_AVATAR_FPS || !Array.isArray(manifest.frames)
		|| manifest.frames.length !== PRIVACY_AVATAR_FRAMES
		|| !manifest.frames.every((frame, i) => frame?.frame === i && frame.pts === 512 * i
			&& Math.abs(frame.seconds - i / PRIVACY_AVATAR_FPS) < 1e-9
			&& [frame.x, frame.y, frame.angle, frame.height, frame.width].every(Number.isFinite)
			&& frame.height > 0 && frame.width > 0 && Array.isArray(frame.coverCheck)
			&& frame.coverCheck.length === 2
			&& frame.coverCheck.every((coordinate, axis) => Number.isInteger(coordinate) && coordinate >= 0
				&& coordinate < (axis === 0 ? PRIVACY_AVATAR_WIDTH : PRIVACY_AVATAR_HEIGHT)))) {
		throw new Error('Invalid Gemini preview frame manifest');
	}
	return manifest.frames;
}

export async function createPrivacyAvatarThreeV1(signal: AbortSignal) {
	const model = BUNDLED_CATALOG_MODELS_V1.find((item) => item.id === 'detective-lowpoly-sample');
	if (!model) throw new Error('Bundled detective model missing');
	const response = await fetch(model.url, { signal });
	if (!response.ok) throw new Error('Bundled detective model unavailable');
	const { scene: asset } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
	const root = new THREE.Group();
	const posed = new THREE.Group();
	root.add(posed);
	posed.add(asset);
	const bvh = new SpatialBvhManagerV1();
	const geometries = new Set<THREE.BufferGeometry>();
	const materials = new Set<THREE.Material>();
	const textures = new Set<THREE.Texture>();
	const makeMaterial = (color: number) => {
		const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
		materials.add(material);
		return material;
	};
	const skin = makeMaterial(0xeee2c5);
	const suit = makeMaterial(0x54c2cf);
	const trim = makeMaterial(0x244c72);
	asset.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		geometries.add(object.geometry);
		for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
			materials.add(material);
			for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
		}
		object.material = /head|neck|hand|ear/.test(object.name) ? skin : /lower|foot|eye/.test(object.name) ? trim : suit;
	});
	const release = () => {
		bvh.dispose();
		for (const geometry of geometries) geometry.dispose();
		for (const material of materials) material.dispose();
		for (const texture of textures) texture.dispose();
	};
	let renderer: THREE.WebGLRenderer | undefined;
	try {
		signal.throwIfAborted();
		const scene = new THREE.Scene();
		scene.add(root);
		const camera = new THREE.OrthographicCamera(-640, 640, 360, -360, 0.1, 2500);
		camera.position.z = 850;
		camera.updateMatrixWorld();
		const torso = asset.getObjectByName('bodytorso');
		if (!torso) throw new Error('Detective torso missing');
		const torsoCenter = new THREE.Box3().setFromObject(torso).getCenter(new THREE.Vector3());
		const arms = ['left', 'right'].map((side) => {
			const nodes = ['bodyarmupper', 'bodyarmlower', 'bodyhand'].map((name) => asset.getObjectByName(name + side));
			const [upper, lower, hand] = nodes;
			if (!upper || !lower || !hand) throw new Error('Detective arm missing');
			const bounds = new THREE.Box3().setFromObject(upper);
			const shoulder = bounds.getCenter(new THREE.Vector3());
			shoulder.y = bounds.max.y - (bounds.max.y - bounds.min.y) * 0.13;
			const sign = shoulder.x > torsoCenter.x ? 1 : -1;
			const pivot = new THREE.Group();
			pivot.position.copy(shoulder);
			posed.add(pivot);
			for (const node of [upper, lower, hand]) pivot.attach(node);
			pivot.rotation.z = sign * 0.82;
			return { pivot, sign };
		});
		const bounds = new THREE.Box3().setFromObject(posed);
		const center = bounds.getCenter(new THREE.Vector3());
		const size = bounds.getSize(new THREE.Vector3());
		const light = new THREE.DirectionalLight(0xffeed9, 2.2);
		light.position.set(-60, 80, 180);
		scene.add(light, new THREE.HemisphereLight(0xe0f2ff, 0x30445b, 1.65));
		bvh.build(root);
		const view = renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
		view.setSize(PRIVACY_AVATAR_WIDTH, PRIVACY_AVATAR_HEIGHT, false);
		view.setClearColor(0x000000, 0);
		const ray = new THREE.Raycaster();
		const up = new THREE.Vector3(0, 1, 0);
		return {
			canvas: view.domElement,
			render(frame: PrivacyAvatarFrameV1) {
				const heading = frame.frame <= 60 ? -0.20 : Math.min(0.30, (frame.frame - 60) / 150);
				posed.rotation.y = heading;
				posed.position.copy(center).applyAxisAngle(up, heading).negate();
				for (const { pivot, sign } of arms) pivot.rotation.z = sign * (0.82 + 0.10 * Math.sin(frame.seconds * 3 + sign));
				root.position.set(frame.x - 640, 360 - frame.y, 0);
				root.rotation.z = frame.angle;
				const scale = frame.height / size.y;
				root.scale.set(THREE.MathUtils.clamp(frame.width / size.x, scale * 0.72, scale * 1.42), scale, scale);
				bvh.refit();
				view.render(scene, camera);
			},
			pick(x: number, y: number) {
				ray.setFromCamera(new THREE.Vector2(x / 640 - 1, 1 - y / 360), camera);
				return bvh.raycast(ray)[0]?.object.name ?? null;
			},
			dispose() {
				release();
				view.dispose();
				view.forceContextLoss();
			}
		};
	} catch (error) {
		release();
		renderer?.dispose();
		throw error;
	}
}
