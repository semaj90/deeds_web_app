/** Three.js side of the cutscene shots: instanced placeholder meshes and the fixed-camera track. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SceneCameraTrackV1 } from '$lib/client/scenes/scene-camera-director-v1.js';
import { createScenePrimitiveMeshV1 } from '$lib/splat/scene-primitive-three-v1.js';
import { SHOT_CAMERAS_V1, type ShotObjectV1, type ShotV1 } from './cutscene-shots-v1.js';

const ACTOR_HEIGHT_M = 1.7;
const COLORS = { actor: 0x72a7e0, prop: 0xd8b14d } as const;

/** One InstancedMesh per primitive kind, so repeated placeholders share one geometry. */
export function createShotStageThreeV1(objects: readonly ShotObjectV1[]) {
	const group = new THREE.Group();
	group.name = 'cutscene-shot-stage';
	const meshes = [...Map.groupBy(objects, (object) => object.kind)].map(([kind, items]) => {
		const { geometry, material } = createScenePrimitiveMeshV1(kind);
		geometry.computeBoundingBox();
		const { min, max } = geometry.boundingBox!;
		const mesh = new THREE.InstancedMesh(geometry, material, items.length);
		items.forEach((item, index) => {
			// The hexagon is extruded along Z: stand it up and stretch it to a person's height.
			const matrix = item.role === 'actor'
				? new THREE.Matrix4().makeRotationX(-Math.PI / 2).scale(new THREE.Vector3(1, 1, ACTOR_HEIGHT_M / (max.z - min.z)))
				: new THREE.Matrix4().makeTranslation(0, -min.y, 0);
			mesh.setMatrixAt(index, matrix.premultiply(new THREE.Matrix4().makeTranslation(...item.position)));
			mesh.setColorAt(index, new THREE.Color(COLORS[item.role]));
		});
		mesh.name = `shot:${kind}`;
		mesh.userData = { objectIds: items.map(({ id }) => id), provenance: 'illustrative-placeholder' };
		group.add(mesh);
		return mesh;
	});
	const actor = objects.find((object) => object.role === 'actor');
	const actorMesh = actor && meshes.find((mesh) => mesh.name === `shot:${actor.kind}`);
	return {
		group,
		actor,
		/** Swap the actor prism for a caller-owned model, or back again with null. */
		showActorModel(model: THREE.Object3D | null) {
			if (!actor || !actorMesh) return;
			actorMesh.visible = !model;
			if (!model) return;
			model.position.set(...actor.position);
			if (model.parent !== group) group.add(model);
		},
		dispose() {
			for (const mesh of meshes) {
				mesh.geometry.dispose();
				(mesh.material as THREE.Material).dispose();
				mesh.dispose();
			}
		}
	};
}

/** Triangles in a loaded model, for the budget check before it is shown. */
export function modelTriangleCountV1(model: THREE.Object3D): number {
	let count = 0;
	model.traverse((object) => {
		if (object instanceof THREE.Mesh) count += (object.geometry.index ?? object.geometry.getAttribute('position')).count / 3;
	});
	return count;
}

/** The detective model in the first pose of its Idle clip. The caller owns and disposes it. */
export async function loadShotActorModelV1(): Promise<THREE.Group> {
	const gltf = await new GLTFLoader().loadAsync('/models/detective-actor-v1.glb');
	const idle = gltf.animations.find((clip) => clip.name === 'Idle');
	if (idle) {
		const mixer = new THREE.AnimationMixer(gltf.scene);
		mixer.clipAction(idle).play();
		mixer.update(0);
	}
	return gltf.scene;
}

/** Hold each shot's camera until the next shot starts, then cut. Times are microseconds. */
export function buildShotCameraTrackV1(shots: readonly ShotV1[], clockId: string, sourceRevision: string): SceneCameraTrackV1 {
	const probe = new THREE.PerspectiveCamera();
	return {
		clockId,
		sourceRevision,
		keyframes: shots.flatMap((shot, index) => {
			const { position, lookAt, fov } = SHOT_CAMERAS_V1[shot.camera];
			probe.position.set(...position);
			probe.lookAt(...lookAt);
			const pose = { position, quaternion: probe.quaternion.toArray(), fovDeg: fov };
			const until = (shots[index + 1]?.startMs ?? shot.endMs) * 1000;
			return [{ sourceTimeUs: shot.startMs * 1000, ...pose }, { sourceTimeUs: until - 1, ...pose }];
		})
	};
}
