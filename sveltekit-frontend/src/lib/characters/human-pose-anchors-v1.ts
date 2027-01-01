/**
 * COCO-17 anchors for the human figures shipped with the app, so their points come from the
 * model itself rather than from a pose detector.
 *
 * Joints come from bones (or from part meshes on the unrigged sample). Face points are
 * hand-placed estimates. "Left" is always the figure's own left (+X for a figure facing +Z).
 * Illustrative only: these are synthetic figures, not observations of any evidence.
 */
import * as THREE from 'three';
import { humanCoco17PoseSchemaV1 } from '../shared/pose-skeleton-schema-v1.js';

export type PoseJointNameV1 = (typeof humanCoco17PoseSchemaV1.joints)[number]['name'];

/**
 * `bone`: the bone's own origin. `offset`: a rest-pose point in model space that follows the bone.
 * `part`: a fraction of a part mesh's local bounding box.
 */
type AnchorSpec =
	| { kind: 'bone'; node: string }
	| { kind: 'offset'; node: string; at: [number, number, number] }
	| { kind: 'part'; node: string; at: [number, number, number] };

export interface PoseRigSpecV1 {
	id: string;
	/** Node names as they appear in the file; three.js strips the dots when it loads them. */
	anchors: Record<PoseJointNameV1, AnchorSpec>;
}

const bone = (node: string): AnchorSpec => ({ kind: 'bone', node });
const offset = (node: string, x: number, y: number, z: number): AnchorSpec => ({ kind: 'offset', node, at: [x, y, z] });
const part = (node: string, x = 0.5, y = 0.5, z = 0.5): AnchorSpec => ({ kind: 'part', node, at: [x, y, z] });

function limbs(arm: [string, string, string], leg: [string, string, string]) {
	const [shoulder, elbow, wrist] = arm;
	const [hip, knee, ankle] = leg;
	return {
		left_shoulder: bone(`${shoulder}.L`), right_shoulder: bone(`${shoulder}.R`),
		left_elbow: bone(`${elbow}.L`), right_elbow: bone(`${elbow}.R`),
		left_wrist: bone(`${wrist}.L`), right_wrist: bone(`${wrist}.R`),
		left_hip: bone(`${hip}.L`), right_hip: bone(`${hip}.R`),
		left_knee: bone(`${knee}.L`), right_knee: bone(`${knee}.R`),
		left_ankle: bone(`${ankle}.L`), right_ankle: bone(`${ankle}.R`)
	};
}

/** The sample's meshes named "left" sit at -X, which is the figure's right, so the sides swap here. */
function sampleLimbs() {
	const side = (ours: 'left' | 'right', theirs: 'left' | 'right') => ({
		[`${ours}_shoulder`]: part(`body.arm.upper.${theirs}`, 0.5, 0.85),
		[`${ours}_elbow`]: part(`body.arm.lower.${theirs}`, 0.5, 1),
		[`${ours}_wrist`]: part(`body.hand.${theirs}`, 0.5, 1),
		[`${ours}_hip`]: part(`body.leg.upper.${theirs}`, 0.5, 0.97),
		[`${ours}_knee`]: part(`body.leg.lower.${theirs}`, 0.5, 1),
		[`${ours}_ankle`]: part(`body.foot.${theirs}`, 0.5, 1, 0.26),
		[`${ours}_eye`]: part(`face.eye.${theirs}`),
		[`${ours}_ear`]: part(`face.ear.${theirs}`)
	});
	return { ...side('left', 'right'), ...side('right', 'left') };
}

export const HUMAN_POSE_RIGS_V1: readonly PoseRigSpecV1[] = [
	{
		id: 'detective-actor-v1',
		anchors: {
			nose: offset('head', 0, 1.535, 0.125),
			left_eye: offset('head', 0.045, 1.575, 0.11), right_eye: offset('head', -0.045, 1.575, 0.11),
			left_ear: offset('head', 0.135, 1.555, 0), right_ear: offset('head', -0.135, 1.555, 0),
			...limbs(['upper_arm', 'forearm', 'hand'], ['thigh', 'shin', 'foot'])
		}
	},
	{
		id: 'rubber-hose-actor-v1',
		anchors: {
			nose: offset('head', 0, 1.4, 0.28),
			left_eye: offset('head', 0.075, 1.5, 0.22), right_eye: offset('head', -0.075, 1.5, 0.22),
			left_ear: bone('ear.L'), right_ear: bone('ear.R'),
			...limbs(['upper_arm', 'forearm', 'hand'], ['upper_leg', 'lower_leg', 'foot'])
		}
	},
	{
		id: 'detective-lowpoly-sample',
		anchors: { nose: part('face.head', 0.5, 0.42, 1), ...sampleLimbs() } as Record<PoseJointNameV1, AnchorSpec>
	}
];

/** How far behind the first surface a point may sit and still count as visible (model metres). */
function depthAllowance(name: PoseJointNameV1): number {
	if (/nose|eye|ear/.test(name)) return 0.04;
	if (/hip/.test(name)) return 0.17;
	if (/shoulder/.test(name)) return 0.14;
	if (/knee/.test(name)) return 0.16; // the unrigged sample's thighs are this deep
	if (/ankle/.test(name)) return 0.11;
	return 0.09;
}

export interface BoundPoseRigV1 {
	id: string;
	root: THREE.Object3D;
	/** In COCO-17 order: a node plus a point in that node's local space. */
	joints: { name: PoseJointNameV1; node: THREE.Object3D; local: THREE.Vector3; estimated: boolean }[];
}

/** Rest-pose model point to bone-local, from the skin's bind data so the current pose does not matter. */
function boneLocal(root: THREE.Object3D, node: THREE.Object3D, at: THREE.Vector3): THREE.Vector3 | null {
	let found: THREE.Vector3 | null = null;
	root.traverse((child) => {
		const mesh = child as THREE.SkinnedMesh;
		if (found || !mesh.isSkinnedMesh) return;
		const index = mesh.skeleton.bones.indexOf(node as THREE.Bone);
		if (index >= 0) found = at.clone().applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[index]!);
	});
	return found;
}

function bindAnchor(root: THREE.Object3D, spec: AnchorSpec): { node: THREE.Object3D; local: THREE.Vector3 } | null {
	const node = root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(spec.node));
	if (!node) return null;
	if (spec.kind === 'bone') return { node, local: new THREE.Vector3() };
	if (spec.kind === 'offset') {
		const local = boneLocal(root, node, new THREE.Vector3(...spec.at));
		return local && { node, local };
	}
	const geometry = (node as THREE.Mesh).geometry;
	if (!geometry) return null;
	geometry.computeBoundingBox();
	const { min, max } = geometry.boundingBox!;
	const local = new THREE.Vector3(...spec.at).multiply(max.clone().sub(min)).add(min);
	return { node, local };
}

/** The anchors for a loaded model, or null when it is not one of the known figures. */
export function bindPoseRigV1(root: THREE.Object3D): BoundPoseRigV1 | null {
	for (const rig of HUMAN_POSE_RIGS_V1) {
		const joints: BoundPoseRigV1['joints'] = [];
		for (const { name } of humanCoco17PoseSchemaV1.joints) {
			const spec = rig.anchors[name];
			const bound = bindAnchor(root, spec);
			if (!bound) break;
			joints.push({ name, ...bound, estimated: spec.kind !== 'bone' });
		}
		if (joints.length === humanCoco17PoseSchemaV1.joints.length) return { id: rig.id, root, joints };
	}
	return null;
}

export interface PosePointV1 {
	index: number;
	name: PoseJointNameV1;
	world: [number, number, number];
	/** Pixels from the top-left of a `width` by `height` view; null when outside it. */
	x: number | null;
	y: number | null;
	visibility: 'visible' | 'occluded' | 'not_labeled';
	estimated: boolean;
}

const shown = (object: THREE.Object3D): boolean => {
	for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
	return true;
};

/**
 * Projects the anchors through `camera`. `occluders` is whatever can hide a point, usually the
 * whole scene including the figure. World matrices must be current (they are after a render).
 */
export function evaluatePoseV1(
	rig: BoundPoseRigV1, camera: THREE.Camera, width: number, height: number, occluders: THREE.Object3D
): PosePointV1[] {
	const meshes: THREE.Object3D[] = [];
	occluders.traverse((node) => { if ((node as THREE.Mesh).isMesh && shown(node)) meshes.push(node); });
	const raycaster = new THREE.Raycaster();
	const hidden = !shown(rig.root);
	const scale = rig.root.getWorldScale(new THREE.Vector3()).x;
	return rig.joints.map((joint, index) => {
		const world = joint.local.clone().applyMatrix4(joint.node.matrixWorld);
		const ndc = world.clone().project(camera);
		const point = { index, name: joint.name, world: world.toArray(), estimated: joint.estimated };
		if (hidden || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1 || Math.abs(ndc.z) > 1) {
			return { ...point, x: null, y: null, visibility: 'not_labeled' as const };
		}
		raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
		// Measured along the ray, so it holds for perspective and orthographic cameras alike.
		const distance = world.clone().sub(raycaster.ray.origin).dot(raycaster.ray.direction);
		const first = raycaster.intersectObjects(meshes, false)[0];
		const blocked = !!first && first.distance < distance - depthAllowance(joint.name) * scale;
		return {
			...point,
			x: ((ndc.x + 1) / 2) * width,
			y: ((1 - ndc.y) / 2) * height,
			visibility: blocked ? ('occluded' as const) : ('visible' as const)
		};
	});
}
