/** Three.js side of the cutscene shots: instanced placeholder meshes and the fixed-camera track. */
import { BUNDLED_ACTOR_MODEL_V1, fetchBundledActorModelV1 } from './bundled-scene-model-v1.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { evaluateSceneCameraTrackAtSourceTimeV1, type SceneCameraTrackV1 } from '$lib/client/scenes/scene-camera-director-v1.js';
import { createScenePrimitiveMeshV1 } from '$lib/splat/scene-primitive-three-v1.js';
import type { SceneDynamicsStateV1 } from './scene-dynamics-v1.js';
import { SHOT_CAMERA_STEP_MS, SHOT_CAMERAS_V1, type ShotObjectV1, type ShotV1 } from './cutscene-shots-v1.js';

const ACTOR_HEIGHT_M = 1.7;
const COLORS = { actor: 0x72a7e0, prop: 0xd8b14d } as const;

type Vec3 = readonly [number, number, number];

/** Point on a smooth curve through `points`, spaced evenly over the shot. Uses the scene camera's own curve. */
export function shotPathPositionV1(points: readonly Vec3[], { startMs, endMs }: Pick<ShotV1, 'startMs' | 'endMs'>, timeMs: number): Vec3 {
	const keyframes = points.map((position, i) => ({ sourceTimeUs: Math.round(((endMs - startMs) * 1000 * i) / (points.length - 1)), position, quaternion: [0, 0, 0, 1] as const, fovDeg: 45 }));
	const at = Math.round(Math.min(endMs - startMs, Math.max(0, timeMs - startMs)) * 1000);
	return evaluateSceneCameraTrackAtSourceTimeV1({ clockId: 'shot', sourceRevision: 'csv', keyframes, positionPath: 'catmull-rom' }, 'shot', at).position;
}

/** Where the shot's actor stands at `timeMs`, or null when it does not move. */
export function shotActorPositionV1(shot: ShotV1, timeMs: number): Vec3 | null {
	return shot.actorPath ? shotPathPositionV1(shot.actorPath, shot, timeMs) : null;
}

/** One InstancedMesh per primitive kind, so repeated placeholders share one geometry. */
export function createShotStageThreeV1(objects: readonly ShotObjectV1[]) {
	const group = new THREE.Group();
	group.name = 'cutscene-shot-stage';
	const placements = new Map<string, { mesh: THREE.InstancedMesh; index: number; local: THREE.Matrix4; position: Vec3 }>();
	let moon: THREE.DirectionalLight | null = null;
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
			placements.set(item.id, { mesh, index, local: matrix.clone(), position: item.position });
			mesh.setMatrixAt(index, matrix.premultiply(new THREE.Matrix4().makeTranslation(...item.position)));
			mesh.setColorAt(index, new THREE.Color(COLORS[item.role]));
		});
		mesh.name = `shot:${kind}`;
		mesh.userData = { objectIds: items.map(({ id }) => id), provenance: 'illustrative-placeholder' };
		group.add(mesh);
		return mesh;
	});
	const actor = objects.find((object) => object.role === 'actor');
	let actorPosition: Vec3 | undefined = actor?.position;
	let shownModel: THREE.Object3D | null = null;
	const actorMesh = actor && meshes.find((mesh) => mesh.name === `shot:${actor.kind}`);
	return {
		group,
		get actor() { return actor && { ...actor, position: actorPosition! }; },
		/** Slide the actor, prism or model, to a new ground position. */
		moveActor(position: Vec3) {
			if (!actor || !actorMesh || !actorPosition) return;
			const index = (actorMesh.userData.objectIds as string[]).indexOf(actor.id);
			const matrix = new THREE.Matrix4();
			actorMesh.getMatrixAt(index, matrix);
			const step = position.map((value, axis) => value - actorPosition![axis]!) as [number, number, number];
			actorMesh.setMatrixAt(index, matrix.premultiply(new THREE.Matrix4().makeTranslation(...step)));
			actorMesh.instanceMatrix.needsUpdate = true;
			actorMesh.boundingBox = actorMesh.boundingSphere = null;
			actorPosition = position;
			shownModel?.position.set(...position);
		},
		/** Place every object for one scene time. Starts from the saved placement each call, so earlier calls never matter. */
		applyDynamics(state: Pick<SceneDynamicsStateV1, 'moon' | 'transforms' | 'visibility'>) {
			const moved = new Map(state.transforms.map((transform) => [transform.objectId, transform]));
			const hidden = new Set(state.visibility.filter(({ visible }) => !visible).map(({ objectId }) => objectId));
			for (const [id, { mesh, index, local, position }] of placements) {
				const transform = moved.get(id);
				const matrix = hidden.has(id)
					? new THREE.Matrix4().makeScale(0, 0, 0)
					: local.clone().premultiply(new THREE.Matrix4().makeRotationY(transform?.yawRad ?? 0));
				mesh.setMatrixAt(index, matrix.premultiply(new THREE.Matrix4().makeTranslation(...(transform?.positionMeters ?? position))));
			}
			for (const mesh of meshes) {
				mesh.instanceMatrix.needsUpdate = true;
				mesh.boundingBox = mesh.boundingSphere = null;
			}
			if (state.moon) {
				if (!moon) group.add((moon = new THREE.DirectionalLight()));
				moon.color.set(state.moon.colorHex);
				moon.intensity = state.moon.intensity;
				moon.position.set(...state.moon.directionToMoon).multiplyScalar(20);
			} else {
				moon?.removeFromParent();
				moon = null;
			}
		},
		/** Swap the actor prism for a caller-owned model, or back again with null. */
		showActorModel(model: THREE.Object3D | null) {
			if (!actor || !actorMesh) return;
			actorMesh.visible = !model;
			shownModel = model;
			if (!model) return;
			model.position.set(...actorPosition!);
			if (model.parent !== group) group.add(model);
		},
		dispose() {
			moon?.dispose();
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
	const gltf = await new GLTFLoader().parseAsync(await fetchBundledActorModelV1(), BUNDLED_ACTOR_MODEL_V1.resourcePath);
	const idle = gltf.animations.find((clip) => clip.name === 'Idle');
	if (idle) {
		const mixer = new THREE.AnimationMixer(gltf.scene);
		mixer.clipAction(idle).play();
		mixer.update(0);
	}
	return gltf.scene;
}

/** A camera with a path moves along it, looking at the shot's fixed point. The others hold. Hold each shot's last pose until the next shot starts, then cut. Times are microseconds. */
export function buildShotCameraTrackV1(shots: readonly ShotV1[], clockId: string, sourceRevision: string): SceneCameraTrackV1 {
	const probe = new THREE.PerspectiveCamera();
	return {
		clockId,
		sourceRevision,
		keyframes: shots.flatMap((shot, index) => {
			const { position, lookAt, fov } = SHOT_CAMERAS_V1[shot.camera];
			const poseAt = (from: Vec3) => {
				probe.position.set(...from);
				probe.lookAt(...lookAt);
				return { position: from, quaternion: probe.quaternion.toArray(), fovDeg: fov };
			};
			const until = (shots[index + 1]?.startMs ?? shot.endMs) * 1000;
			const path = shot.cameraPath;
			if (!path) return [{ sourceTimeUs: shot.startMs * 1000, ...poseAt(position) }, { sourceTimeUs: until - 1, ...poseAt(position) }];
			const count = Math.ceil((shot.endMs - shot.startMs) / SHOT_CAMERA_STEP_MS);
			const moving = Array.from({ length: count }, (_, i) => {
				const timeMs = shot.startMs + i * SHOT_CAMERA_STEP_MS;
				return { sourceTimeUs: timeMs * 1000, ...poseAt(shotPathPositionV1(path, shot, timeMs)) };
			});
			// The end pose comes 1 µs early so the next shot can start on time; a gap before that shot holds it.
			const end = poseAt(path.at(-1)!);
			return [...moving, { sourceTimeUs: shot.endMs * 1000 - 1, ...end }, ...(until > shot.endMs * 1000 ? [{ sourceTimeUs: until - 1, ...end }] : [])];
		})
	};
}
