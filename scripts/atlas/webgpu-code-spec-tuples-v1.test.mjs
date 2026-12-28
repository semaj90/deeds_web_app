import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractTuples, scriptOnly, specMembers, verifySpans } from './webgpu-code-spec-tuples-v1.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const frontend = resolve(root, 'sveltekit-frontend');
const dfn = (owner, type, id) => `<dfn data-dfn-for="${owner}" data-dfn-type="${type}" data-export id="${id}">x</dfn>`;
const members = specMembers(
	[
		dfn('GPUDevice', 'method', 'dom-gpudevice-createbuffer'),
		dfn('GPUBufferDescriptor', 'dict-member', 'dom-gpubufferdescriptor-size'),
		dfn('GPUBufferUsage', 'const', 'dom-gpubufferusage-copy_dst'),
		dfn('GPUDevice/createBuffer(descriptor)', 'argument', 'dom-gpudevice-createbuffer-descriptor-descriptor'),
	].join('\n'),
);
const file = (path, text) => ({ path, bytes: Buffer.from(text, 'utf8') });
const run = (files) => extractTuples({ root, frontend, files, members });

test('argument definitions are not members', () => {
	assert.equal(members.size, 3);
});

test('a member counts only when the type checker proves it is the WebGPU one', () => {
	const source = file(
		'sveltekit-frontend/src/__fixture__/gpu.ts',
		`export function make(device: GPUDevice, gl: WebGL2RenderingContext, loose: any) {
	gl.createBuffer();
	loose.createBuffer();
	return device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST });
}`,
	);
	const { tuples, untyped } = run([source]);
	assert.deepEqual(tuples.map((t) => [t.predicate, t.object, t.symbol]), [
		['calls', 'GPUDevice.createBuffer', 'make'],
		['sets', 'GPUBufferDescriptor.size', 'make'],
		['reads', 'GPUBufferUsage.COPY_DST', 'make'],
	]);
	assert.equal(untyped.length, 1, 'the untyped receiver is reported, not counted');
	assert.equal(verifySpans(tuples, [source]), tuples.length);
	const [call] = tuples;
	assert.ok(source.bytes.subarray(call.startByte, call.endByte).toString('utf8') === 'device.createBuffer');
});

test('Svelte scripts resolve runes and keep byte offsets past multibyte markup', () => {
	const source = file(
		'sveltekit-frontend/src/__fixture__/Panel.svelte',
		`<h1>é — 🚀</h1>
<script lang="ts">
	let device = $state<GPUDevice | null>(null);
	const go = () => device!.createBuffer({ size: 4, usage: 8 });
</script>
<p>ü</p>`,
	);
	const { tuples } = run([source]);
	const call = tuples.find((t) => t.object === 'GPUDevice.createBuffer');
	assert.ok(call, 'call resolved inside <script>');
	assert.equal(call.symbol, 'go');
	assert.equal(source.bytes.subarray(call.startByte, call.endByte).toString('utf8'), 'device!.createBuffer');
	assert.equal(scriptOnly(source.bytes.toString('utf8')).length, source.bytes.toString('utf8').length);
});
