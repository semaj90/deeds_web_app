import * as THREE from 'three';
import { createMotionSamplerV1, type SceneMotionBindingV1 } from './scene-motion-v1.js';

export interface MotionDragViewportV1 {
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface MotionPathHitV1 {
	timeMs: number;
	distancePixels: number;
	distanceAlongPath: number;
}

/** Map a pointer to the closest visible screen-space segment of an actor's existing spline. */
export function closestMotionTimeAtScreenV1(input: {
	binding: SceneMotionBindingV1;
	camera: THREE.Camera;
	viewport: MotionDragViewportV1;
	clientX: number;
	clientY: number;
	samples?: number;
}): MotionPathHitV1 | null {
	const { binding, camera, viewport, clientX, clientY } = input;
	if (![viewport.left, viewport.top, viewport.width, viewport.height, clientX, clientY].every(Number.isFinite) ||
		viewport.width <= 0 || viewport.height <= 0) return null;
	const sampler = createMotionSamplerV1(binding);
	const samples = Math.max(16, Math.min(2048, Math.floor(input.samples ?? 512)));
	const points = sampler.curve.getSpacedPoints(samples);
	camera.updateWorldMatrix(true, false);
	const projected = points.map((point) => point.clone().project(camera));
	const px = clientX - viewport.left;
	const py = clientY - viewport.top;
	let best: MotionPathHitV1 | null = null;

	for (let i = 0; i < samples; i++) {
		const a = projected[i]!;
		const b = projected[i + 1]!;
		if ((a.z < -1 && b.z < -1) || (a.z > 1 && b.z > 1)) continue;
		const ax = (a.x + 1) * viewport.width * 0.5;
		const ay = (1 - a.y) * viewport.height * 0.5;
		const bx = (b.x + 1) * viewport.width * 0.5;
		const by = (1 - b.y) * viewport.height * 0.5;
		const dx = bx - ax;
		const dy = by - ay;
		const denominator = dx * dx + dy * dy;
		const u = denominator > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / denominator)) : 0;
		const distancePixels = Math.hypot(px - (ax + dx * u), py - (ay + dy * u));
		if (best && distancePixels >= best.distancePixels) continue;
		const distanceAlongPath = sampler.length * (i + u) / samples;
		best = { timeMs: sampler.timeAtDistance(distanceAlongPath), distancePixels, distanceAlongPath };
	}
	return best;
}
