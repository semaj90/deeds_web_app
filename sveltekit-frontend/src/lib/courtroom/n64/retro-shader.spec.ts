// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { warmRetroLook, makeRetroMaterial, LOOKS } from './retro-shader.js';

function fakeRenderer() {
	return { compileAsync: vi.fn(async () => undefined) } as unknown as THREE.WebGLRenderer & {
		compileAsync: ReturnType<typeof vi.fn>;
	};
}

describe('warmRetroLook', () => {
	it('compiles each look once per renderer', async () => {
		const renderer = fakeRenderer();
		const camera = new THREE.PerspectiveCamera();

		expect(await warmRetroLook(renderer, camera, 'toon')).toBe(true);
		expect(await warmRetroLook(renderer, camera, 'toon')).toBe(false);
		expect(await warmRetroLook(renderer, camera, 'n64')).toBe(true);
		expect(renderer.compileAsync).toHaveBeenCalledTimes(2);
	});

	it('tracks warm-up per renderer, not globally', async () => {
		const a = fakeRenderer();
		const b = fakeRenderer();
		const camera = new THREE.PerspectiveCamera();

		await warmRetroLook(a, camera, 'toy');
		await warmRetroLook(b, camera, 'toy');
		expect(a.compileAsync).toHaveBeenCalledTimes(1);
		expect(b.compileAsync).toHaveBeenCalledTimes(1);
	});

	it('falls back to the n64 look for an unknown name', async () => {
		const renderer = fakeRenderer();
		const camera = new THREE.PerspectiveCamera();

		await warmRetroLook(renderer, camera, 'nope');
		expect(await warmRetroLook(renderer, camera, 'n64')).toBe(false);
	});

	it('does nothing without a renderer that can compile', async () => {
		const camera = new THREE.PerspectiveCamera();
		expect(await warmRetroLook(null, camera, 'toon')).toBe(false);
		expect(await warmRetroLook({} as THREE.WebGLRenderer, camera, 'toon')).toBe(false);
	});

	it('warms the probe with the look settings applied', async () => {
		const renderer = fakeRenderer();
		const camera = new THREE.PerspectiveCamera();
		let seenSteps: number | undefined;
		renderer.compileAsync = vi.fn(async (scene: THREE.Object3D) => {
			scene.traverse((o) => {
				const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
				if (m?.uniforms?.uSteps) seenSteps = m.uniforms.uSteps.value;
			});
		}) as unknown as typeof renderer.compileAsync;

		await warmRetroLook(renderer, camera, 'toon');
		expect(seenSteps).toBe(LOOKS.toon.steps);
		expect(makeRetroMaterial().uniforms.uSteps.value).toBe(3);
	});
});
