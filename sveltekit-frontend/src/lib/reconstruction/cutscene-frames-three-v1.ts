/** Known answers for rendered cutscene frames: time, camera pose, and each object's 3D position and 2D box. */
import * as THREE from 'three';
import { evaluateSceneCameraTrackAtSourceTimeV1 } from '$lib/client/scenes/scene-camera-director-v1.js';
import { shotActorNeedsDetailV1, shotIndexAtV1, type ShotV1 } from './cutscene-shots-v1.js';
import { buildShotCameraTrackV1, createShotStageThreeV1, shotActorPositionV1 } from './cutscene-shots-three-v1.js';

export type FrameBoxV1 = [left: number, top: number, right: number, bottom: number];

/** Pixel box around every projected vertex, clipped to the frame. It ignores occlusion. Null if off screen or behind the camera. */
export function projectBoxV1(points: readonly THREE.Vector3[], camera: THREE.PerspectiveCamera, width: number, height: number): FrameBoxV1 | null {
	const box = new THREE.Box2();
	for (const point of points) {
		if (point.clone().applyMatrix4(camera.matrixWorldInverse).z > -camera.near) return null;
		const { x, y } = point.clone().project(camera);
		box.expandByPoint(new THREE.Vector2(((x + 1) / 2) * width, ((1 - y) / 2) * height));
	}
	box.intersect(new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(width, height)));
	return box.isEmpty() || box.min.x === box.max.x || box.min.y === box.max.y ? null : [box.min.x, box.min.y, box.max.x, box.max.y];
}

export function worldVerticesV1(mesh: THREE.Mesh, instance?: THREE.Matrix4): THREE.Vector3[] {
	return Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) => {
		const point = mesh.getVertexPosition(i, new THREE.Vector3());
		if (instance) point.applyMatrix4(instance);
		return point.applyMatrix4(mesh.matrixWorld);
	});
}

/** One record per frame at `fps`, for the same meshes and cameras the cutscene viewer draws. */
export function buildCutsceneFrameTruthV1(shots: readonly ShotV1[], options: { fps: number; width: number; height: number; actorModel: THREE.Object3D | null }) {
	const { fps, width, height, actorModel } = options;
	const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
	const track = shots.length ? buildShotCameraTrackV1(shots, 'frames', 'csv') : null;
	const count = Math.ceil(((shots.at(-1)?.endMs ?? 0) * fps) / 1000);
	return Array.from({ length: count }, (_, frame) => {
		const timeMs = (frame * 1000) / fps;
		const shot = shots[shotIndexAtV1(shots, timeMs)]!;
		const { position, quaternion, fovDeg: fov } = evaluateSceneCameraTrackAtSourceTimeV1(track!, 'frames', Math.round(timeMs * 1000));
		const actorAt = shotActorPositionV1(shot, timeMs);
		camera.position.set(...position);
		camera.quaternion.set(...quaternion);
		camera.fov = fov;
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld(true);
		const stage = createShotStageThreeV1(shot.objects);
		if (actorAt) stage.moveActor(actorAt);
		const useModel = !!actorModel && !!stage.actor && shotActorNeedsDetailV1(stage.actor, position, null);
		if (useModel) stage.showActorModel(actorModel);
		stage.group.updateMatrixWorld(true);
		const points = new Map<string, THREE.Vector3[]>();
		for (const child of stage.group.children) {
			if (!(child instanceof THREE.InstancedMesh)) continue;
			(child.userData.objectIds as string[]).forEach((id, index) => {
				const matrix = new THREE.Matrix4();
				child.getMatrixAt(index, matrix);
				points.set(id, worldVerticesV1(child, matrix));
			});
		}
		if (useModel) {
			const vertices: THREE.Vector3[] = [];
			actorModel!.traverse((node) => { if (node instanceof THREE.Mesh) vertices.push(...worldVerticesV1(node)); });
			points.set(stage.actor!.id, vertices);
			actorModel!.removeFromParent();
		}
		stage.dispose();
		return {
			frame, timeMs, shotId: shot.id,
			camera: { position: [...position], quaternion: camera.quaternion.toArray(), fovDeg: fov, width, height },
			objects: shot.objects.map(({ id, label, role, position: at, provenance }) => ({
				id, label, role, provenance, mesh: role === 'actor' && useModel ? 'detective-model' : 'placeholder',
				position: [...(role === 'actor' && actorAt ? actorAt : at)], box: projectBoxV1(points.get(id)!, camera, width, height)
			}))
		};
	});
}
