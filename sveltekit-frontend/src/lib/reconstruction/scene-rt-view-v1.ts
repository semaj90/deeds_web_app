/**
 * Camera model of the ray-traced export: a perspective or orthographic three.js camera reduced to an
 * eye, a basis and half extents. The tracer's own camera is a level pinhole, so rays are made here.
 * Vertical extent (fov, or top to bottom) is kept and the aspect follows the output size.
 */
import * as THREE from 'three';
import type { Vec3 } from '../webgpu/mbvh4-accelerator.js';

export interface RtViewV1 {
	orthographic: boolean;
	/** Eye, or for orthographic the centre of the view rectangle on the camera plane. */
	position: Vec3;
	forward: Vec3;
	right: Vec3;
	up: Vec3;
	/** Perspective: tangent of the half angle. Orthographic: scene units. */
	halfWidth: number;
	halfHeight: number;
	/** Depths along `forward`. */
	near: number;
	far: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Reads a clone of the camera; the source is not changed. */
export function rtViewFromCameraV1(source: THREE.Camera, width: number, height: number): RtViewV1 {
	const perspective = (source as THREE.PerspectiveCamera).isPerspectiveCamera;
	if (!perspective && !(source as THREE.OrthographicCamera).isOrthographicCamera) throw new Error('RT_CAMERA_UNSUPPORTED');
	const camera = source.clone() as THREE.PerspectiveCamera | THREE.OrthographicCamera;
	camera.updateMatrixWorld(true);
	const axis = (i: number) => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, i).normalize();
	const right = axis(0);
	const up = axis(1);
	const forward = axis(2).negate();
	const position = camera.getWorldPosition(new THREE.Vector3());
	let halfWidth: number;
	let halfHeight: number;
	if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
		halfHeight = Math.tan(((camera as THREE.PerspectiveCamera).getEffectiveFOV() * Math.PI) / 360);
		halfWidth = halfHeight * (width / height);
	} else {
		const ortho = camera as THREE.OrthographicCamera;
		halfHeight = (ortho.top - ortho.bottom) / (2 * ortho.zoom);
		halfWidth = halfHeight * (width / height);
		position
			.addScaledVector(right, (ortho.left + ortho.right) / 2)
			.addScaledVector(up, (ortho.top + ortho.bottom) / 2);
	}
	const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
	return {
		orthographic: !perspective,
		position: vec(position), forward: vec(forward), right: vec(right), up: vec(up),
		halfWidth, halfHeight, near: camera.near, far: camera.far
	};
}

export interface RtRayV1 {
	origin: Vec3;
	dir: Vec3;
}

/** Ray through an image point in pixels, origin top-left. Orthographic rays are parallel. */
export function rtRayV1(view: RtViewV1, width: number, height: number): (px: number, py: number) => RtRayV1 {
	const { position, forward, right, up, halfWidth, halfHeight, orthographic } = view;
	return (px, py) => {
		const sx = (2 * (px / width) - 1) * halfWidth;
		const sy = (1 - 2 * (py / height)) * halfHeight;
		const offset: Vec3 = [right[0] * sx + up[0] * sy, right[1] * sx + up[1] * sy, right[2] * sx + up[2] * sy];
		if (orthographic) {
			return { origin: [position[0] + offset[0], position[1] + offset[1], position[2] + offset[2]], dir: forward };
		}
		const d: Vec3 = [forward[0] + offset[0], forward[1] + offset[1], forward[2] + offset[2]];
		const length = Math.hypot(...d);
		return { origin: position, dir: [d[0] / length, d[1] / length, d[2] / length] };
	};
}

/** UV (top-left origin) of a world point, or null when a perspective camera cannot see in front. */
export function rtProjectV1(view: RtViewV1, point: Vec3): [number, number] | null {
	const v: Vec3 = [point[0] - view.position[0], point[1] - view.position[1], point[2] - view.position[2]];
	const z = view.orthographic ? 1 : dot(v, view.forward);
	if (z <= 1e-6) return null;
	return [(dot(v, view.right) / (z * view.halfWidth) + 1) / 2, (1 - dot(v, view.up) / (z * view.halfHeight)) / 2];
}

/** Reversed-Z window depth of a depth along the view axis: 1 at near, 0 at far. */
export function rtReversedDepthV1({ orthographic, near, far }: RtViewV1, z: number): number {
	const value = orthographic ? (far - z) / (far - near) : (near * (far - z)) / (z * (far - near));
	return Math.min(1, Math.max(0, value));
}
