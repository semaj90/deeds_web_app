import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	LOOKS,
	applyLookToMaterial,
	applyShaderEventOverridesToMaterial,
	makeRetroMaterial
} from './retro-shader.js';

describe('retro-shader.ts (n64, ps1, snes, toy, toon)', () => {
	it('exposes independent PS1 vertex-snap and affine uniforms without mutating existing presets', () => {
		expect(LOOKS.n64.vertexSnap).toBe(0);
		expect(LOOKS.n64.affine).toBe(0);
		expect(LOOKS.toon.vertexSnap).toBe(0);
		expect(LOOKS.toy.vertexSnap).toBe(0);
		expect(LOOKS.snes.steps).toBe(5);
		expect(LOOKS.ps1.vertexSnap).toBe(160);
		expect(LOOKS.ps1.affine).toBe(1.0);

		const mat = makeRetroMaterial(new THREE.Color('#38bdf8'));
		expect(mat.uniforms.uVertexSnap.value).toBe(0);
		expect(mat.uniforms.uAffine.value).toBe(0);

		applyLookToMaterial(mat, 'ps1');
		expect(mat.uniforms.uVertexSnap.value).toBe(160);
		expect(mat.uniforms.uAffine.value).toBe(1.0);
		expect(mat.uniforms.uDither.value).toBe(0.35);

		applyShaderEventOverridesToMaterial(mat, {
			shaderId: 'retro-snes',
			uniforms: { uDither: 0.1 }
		});
		expect(mat.uniforms.uVertexSnap.value).toBe(0);
		expect(mat.uniforms.uAffine.value).toBe(0);
		expect(mat.uniforms.uDither.value).toBe(0.1);

		mat.dispose();
	});
});
