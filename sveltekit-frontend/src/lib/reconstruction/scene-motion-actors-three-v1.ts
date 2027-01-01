/**
 * Placeholder actors for spline motion: a jointed neutral humanoid and a sedan with turning
 * wheels. The object ID belongs to the binding, so a detailed mesh can replace a placeholder
 * later without changing its path. Paths are editor guides and are hidden unless asked for.
 */
import * as THREE from 'three';
import type { BoundPoseRigV1, PoseJointNameV1 } from '$lib/characters/human-pose-anchors-v1.js';
import { humanCoco17PoseSchemaV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
import {
	createMotionSamplerV1, humanoidJointsV1, VEHICLE_WHEEL_RADIUS_V1, wheelAngleV1,
	type SceneMotionBindingV1, type SceneMotionProfileV1
} from './scene-motion-v1.js';

type Actor = {
	root: THREE.Group;
	rig?: BoundPoseRigV1;
	anchors: Map<string, { node: THREE.Object3D; local: THREE.Vector3 }>;
	apply(joints: ReturnType<typeof humanoidJointsV1>, wheel: number): void;
};

function part(parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: string, position: [number, number, number]) {
	const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
	mesh.position.set(...position);
	parent.add(mesh);
	return mesh;
}

function humanoid(): Actor {
	const root = new THREE.Group();
	const skin = '#c9a58a';
	part(root, new THREE.CapsuleGeometry(0.27, 0.55, 3, 8), '#5b6b8c', [0, 1.2, 0]);
	const head = part(root, new THREE.SphereGeometry(0.2, 10, 8), skin, [0, 1.85, 0]);
	part(head, new THREE.BoxGeometry(0.07, 0.07, 0.1), skin, [0, 0, 0.2]);
	// A limb hangs below its pivot, so rotating the pivot swings it from the hip or shoulder.
	const limb = (x: number, y: number, length: number, radius: number, color: string) => {
		const pivot = new THREE.Group();
		pivot.position.set(x, y, 0);
		root.add(pivot);
		part(pivot, new THREE.CapsuleGeometry(radius, length - radius * 2, 3, 8), color, [0, -length / 2, 0]);
		return pivot;
	};
	const leftLeg = limb(0.14, 0.82, 0.82, 0.11, '#343a48');
	const rightLeg = limb(-0.14, 0.82, 0.82, 0.11, '#343a48');
	const leftArm = limb(0.38, 1.5, 0.7, 0.08, skin);
	const rightArm = limb(-0.38, 1.5, 0.7, 0.08, skin);
	// Local offsets follow the posed pivots. All points are illustrative estimates.
	const at = (node: THREE.Object3D, x = 0, y = 0, z = 0) => ({ node, local: new THREE.Vector3(x, y, z) });
	const points: Record<PoseJointNameV1, ReturnType<typeof at>> = {
		nose: at(head, 0, 0, 0.25), left_eye: at(head, 0.07, 0.05, 0.18), right_eye: at(head, -0.07, 0.05, 0.18),
		left_ear: at(head, 0.2), right_ear: at(head, -0.2),
		left_shoulder: at(leftArm), right_shoulder: at(rightArm),
		left_elbow: at(leftArm, 0, -0.35), right_elbow: at(rightArm, 0, -0.35),
		left_wrist: at(leftArm, 0, -0.7), right_wrist: at(rightArm, 0, -0.7),
		left_hip: at(leftLeg), right_hip: at(rightLeg), left_knee: at(leftLeg, 0, -0.41), right_knee: at(rightLeg, 0, -0.41),
		left_ankle: at(leftLeg, 0, -0.76), right_ankle: at(rightLeg, 0, -0.76)
	};
	return {
		root,
		anchors: new Map(Object.entries(points)),
		rig: { id: 'neutral-humanoid', root, joints: humanCoco17PoseSchemaV1.joints.map(({ name }) => ({ name, ...points[name], estimated: true })) },
		apply(joints) {
			leftLeg.rotation.x = joints.leftLeg;
			rightLeg.rotation.x = joints.rightLeg;
			leftArm.rotation.x = joints.leftArm;
			rightArm.rotation.x = joints.rightArm;
			head.rotation.y = joints.headTurn;
		}
	};
}

function sedan(): Actor {
	const root = new THREE.Group();
	part(root, new THREE.BoxGeometry(1.9, 0.6, 4), '#b8433c', [0, 0.75, 0]);
	part(root, new THREE.BoxGeometry(1.7, 0.6, 2), '#c75a52', [0, 1.35, -0.25]);
	part(root, new THREE.BoxGeometry(1.72, 0.4, 1.7), '#34495c', [0, 1.38, -0.25]);
	part(root, new THREE.BoxGeometry(1.5, 0.16, 0.08), '#fff3c4', [0, 0.82, 2.02]);
	const wheels: THREE.Group[] = [];
	const anchors: Actor['anchors'] = new Map();
	anchors.set('front_bumper', { node: root, local: new THREE.Vector3(0, 0.75, 2) });
	anchors.set('rear_bumper', { node: root, local: new THREE.Vector3(0, 0.75, -2) });
	for (const x of [-0.98, 0.98]) for (const z of [-1.35, 1.35]) {
		const wheel = new THREE.Group();
		wheel.position.set(x, VEHICLE_WHEEL_RADIUS_V1, z);
		root.add(wheel);
		part(wheel, new THREE.CylinderGeometry(VEHICLE_WHEEL_RADIUS_V1, VEHICLE_WHEEL_RADIUS_V1, 0.28, 14), '#22242a', [0, 0, 0]).rotation.z = Math.PI / 2;
		// A hub bar, so that rolling is visible on a round wheel.
		part(wheel, new THREE.BoxGeometry(0.32, VEHICLE_WHEEL_RADIUS_V1 * 1.6, 0.1), '#c3c8d0', [0, 0, 0]);
		wheels.push(wheel);
		anchors.set((z > 0 ? 'front_' : 'rear_') + (x > 0 ? 'left' : 'right') + '_wheel', { node: wheel, local: new THREE.Vector3() });
	}
	return { root, anchors, apply(_joints, angle) { for (const wheel of wheels) wheel.rotation.x = angle; } };
}

const builders: Record<SceneMotionProfileV1, () => Actor> = { humanoid, vehicle: sedan };

function release(object: THREE.Object3D) {
	object.traverse((node) => {
		const mesh = node as THREE.Mesh;
		mesh.geometry?.dispose();
		(mesh.material as THREE.Material | undefined)?.dispose();
	});
	object.removeFromParent();
}

export function createMotionActorsV1(scene: THREE.Scene) {
	const paths = new THREE.Group();
	paths.name = 'motion-paths';
	paths.visible = false;
	scene.add(paths);
	let live: { actor: Actor; binding: SceneMotionBindingV1; line: THREE.Line; sampler: ReturnType<typeof createMotionSamplerV1> }[] = [];
	let shown: readonly SceneMotionBindingV1[] | null = null;

	const clear = () => {
		for (const { actor } of live) release(actor.root);
		for (const line of [...paths.children]) release(line);
		live = [];
	};

	return {
		paths,
		rigs: () => live.flatMap(({ actor }) => actor.rig ? [actor.rig] : []),
		roots: () => live.map(({ actor }) => actor.root),
		landmarks() {
			return live.flatMap(({ actor, binding }) => {
				const name = binding.landmark;
				const anchor = name && actor.anchors.get(name);
				return anchor ? [{ objectId: binding.objectId, name, world: anchor.node.localToWorld(anchor.local.clone()) }] : [];
			});
		},
		/** Point edits only change the sampler and guide. Keep meshes, rigs and BLAS alive. */
		sync(motions: readonly SceneMotionBindingV1[]): boolean {
			if (motions === shown) return false;
			if (motions.length === live.length && motions.every((m, i) => m.objectId === live[i]!.binding.objectId && m.profile === live[i]!.binding.profile)) {
				motions.forEach((binding, i) => {
					const item = live[i]!;
					if (binding.path !== item.binding.path) {
						item.sampler = createMotionSamplerV1(binding);
						item.line.geometry.setFromPoints(item.sampler.curve.getSpacedPoints(96).map(p => p.setY(p.y + 0.12)));
						item.line.geometry.computeBoundingSphere();
					}
					item.binding = binding;
				});
				shown = motions;
				return false;
			}
			const had = live.length;
			shown = motions;
			clear();
			for (const binding of motions) {
				const actor = builders[binding.profile]();
				actor.root.name = binding.objectId;
				actor.root.userData = { sceneMotionId: binding.objectId, conceptId: binding.conceptId, motionClass: 'MOVING', calibrated: false };
				scene.add(actor.root);
				const sampler = createMotionSamplerV1(binding);
				const line = new THREE.Line(
					new THREE.BufferGeometry().setFromPoints(sampler.curve.getSpacedPoints(96).map((p) => p.setY(p.y + 0.12))),
					new THREE.LineBasicMaterial({ color: binding.profile === 'vehicle' ? '#d1342f' : '#2f5fd1', depthTest: false })
				);
				paths.add(line);
				live.push({ actor, sampler, binding, line });
			}
			return had > 0 || live.length > 0;
		},
		pose(timeMs: number) {
			for (const { actor, sampler } of live) {
				const pose = sampler.at(timeMs);
				actor.root.position.set(...pose.position);
				actor.root.rotation.y = pose.yaw;
				actor.apply(humanoidJointsV1(pose, timeMs), wheelAngleV1(pose.distance));
			}
		},
		dispose() {
			clear();
			paths.removeFromParent();
		}
	};
}
