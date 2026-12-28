import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
	DETERMINISTIC_RULE_PRIOR,
	classifyRenderer,
	extractThreeQuerySlots,
	extractThreeTuples,
	verifyThreeSpans,
} from './threejs-spec-tuples-v1.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const frontend = resolve(root, 'sveltekit-frontend');
const file = (path, text) => ({ path, bytes: Buffer.from(text, 'utf8') });

test('classifyRenderer separates webgl, webgpu, and shared declarations cleanly', () => {
	assert.equal(classifyRenderer({ declarationFile: 'src/materials/ShaderMaterial.d.ts', owner: 'ShaderMaterial' }), 'webgl');
	assert.equal(classifyRenderer({ declarationFile: 'src/renderers/WebGLRenderer.d.ts', owner: 'WebGLRenderer' }), 'webgl');
	assert.equal(classifyRenderer({ declarationFile: 'src/Three.WebGPU.d.ts', owner: 'WebGPURenderer' }), 'webgpu');
	assert.equal(classifyRenderer({ declarationFile: 'src/Three.TSL.d.ts', owner: 'TSL', member: 'uniform' }), 'webgpu');
	assert.equal(classifyRenderer({ declarationFile: 'src/math/Vector3.d.ts', owner: 'Vector3' }), 'shared');
	assert.equal(classifyRenderer({ declarationFile: 'src/lib/courtroom/n64/retro-shader.ts', sourceText: 'new THREE.ShaderMaterial({})' }), 'webgl');
	assert.equal(classifyRenderer({ declarationFile: 'src/lib/gpu/node-pass.ts', sourceText: "import { Fn } from 'three/tsl';" }), 'webgpu');
});

test('TS type checker resolves real Three.js calls, ignores unrelated objects, and verifies UTF-8 spans past Svelte markup', () => {
	const webglSrc = file(
		'sveltekit-frontend/src/__fixture__/retro.svelte',
		`<h1>é — §</h1>
<script lang="ts">
	import * as THREE from 'three';
	const fake = { compileAsync: () => {} };
	export async function warm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
		fake.compileAsync();
		const mat = new THREE.ShaderMaterial({ uniforms: { uBaseColor: { value: new THREE.Color(0xffffff) } } });
		void mat.uniforms.uBaseColor;
		await renderer.compileAsync(scene, camera);
		return mat;
	}
</script>
<p>ü</p>`,
	);
	const webgpuSrc = file(
		'sveltekit-frontend/src/__fixture__/gpu-scene.ts',
		`import { MeshBasicNodeMaterial } from 'three/webgpu';
export function makeNodeMat() {
	return new MeshBasicNodeMaterial();
}`,
	);

	const { tuples } = extractThreeTuples({ root, frontend, files: [webglSrc, webgpuSrc] });
	assert.equal(verifyThreeSpans(tuples, [webglSrc, webgpuSrc]), tuples.length);

	const shaderMat = tuples.find((t) => t.predicate === 'constructs' && t.object.includes('ShaderMaterial'));
	assert.ok(shaderMat, 'expected ShaderMaterial constructor tuple');
	assert.equal(shaderMat.renderer, 'webgl');
	assert.equal(shaderMat.symbol, 'warm');

	const compileCall = tuples.find((t) => t.predicate === 'calls' && t.object.endsWith('.compileAsync'));
	assert.ok(compileCall, 'expected WebGLRenderer.compileAsync call tuple');
	assert.equal(compileCall.renderer, 'webgl');

	const fakeCall = tuples.find((t) => webglSrc.bytes.subarray(t.startByte, t.endByte).toString('utf8').includes('fake.compileAsync'));
	assert.equal(fakeCall, undefined, 'must ignore unrelated fake.compileAsync()');

	const webgpuImport = tuples.find((t) => t.file === webgpuSrc.path && t.predicate === 'imports');
	assert.ok(webgpuImport);
	assert.equal(webgpuImport.renderer, 'webgpu');

	const nodeMat = tuples.find((t) => t.file === webgpuSrc.path && t.predicate === 'constructs');
	assert.ok(nodeMat, 'expected MeshBasicNodeMaterial constructor tuple');
	assert.equal(nodeMat.renderer, 'webgpu');
});

test('extractThreeQuerySlots extracts renderer, classes, methods, and uniforms', () => {
	const glSlots = extractThreeQuerySlots('How to precompile ShaderMaterial uBaseColor with compileAsync in WebGL?');
	assert.equal(glSlots.renderer, 'webgl');
	assert.ok(glSlots.classes.includes('ShaderMaterial'));
	assert.ok(glSlots.methods.includes('compileAsync'));
	assert.ok(glSlots.uniforms.includes('uBaseColor'));

	const gpuSlots = extractThreeQuerySlots('Using WebGPURenderer and TSL NodeMaterial with shader-cache-manager');
	assert.equal(gpuSlots.renderer, 'webgpu');
	assert.ok(gpuSlots.classes.includes('WebGPURenderer'));
	assert.ok(gpuSlots.classes.includes('NodeMaterial'));

	assert.equal(extractThreeQuerySlots('Compare ShaderMaterial GLSL vs WebGPURenderer TSL').renderer, 'mixed');
});

test('DETERMINISTIC_RULE_PRIOR probabilities sum to 1.0 per state and stay marked uncalibrated', () => {
	assert.equal(DETERMINISTIC_RULE_PRIOR.kind, 'DETERMINISTIC_RULE_PRIOR');
	assert.equal(DETERMINISTIC_RULE_PRIOR.calibrated, false);
	assert.equal(DETERMINISTIC_RULE_PRIOR.modelBacked, false);
	for (const state of DETERMINISTIC_RULE_PRIOR.states) {
		const row = DETERMINISTIC_RULE_PRIOR.transitions[state];
		assert.ok(row, `missing transition row for ${state}`);
		const total = Object.values(row).reduce((sum, p) => sum + p, 0);
		assert.ok(Math.abs(total - 1) < 1e-9, `${state} transitions sum to ${total}`);
	}
});
