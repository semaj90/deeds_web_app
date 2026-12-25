// Write a GLB's triangles as raw little-endian files that C++, Cython and WebGPU can read, with a mesh.json description.
// Usage: npx tsx scripts/reconstruction/glb-to-buffers.mts <model.glb> <new output folder>
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extractGlbMeshBuffersV1 } from '../../src/lib/character-animation/glb-mesh-buffers-v1.js';

const [input, out] = process.argv.slice(2);
if (!input || !out) throw new Error('Give a GLB file and a new output folder.');
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const source = await readFile(input);
const { positions, normals, uvs, indices, parts } = extractGlbMeshBuffersV1(source);
await mkdir(out); // Fails if it exists, so earlier output is never overwritten.
const files: Record<string, { file: string; format: string; count: number; sha256: string }> = {};
const save = async (name: string, file: string, format: string, width: number, data: Float32Array | Uint16Array | Uint32Array | null) => {
	if (!data) return;
	const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
	await writeFile(path.join(out, file), bytes, { flag: 'wx' });
	files[name] = { file, format, count: data.length / width, sha256: sha256(bytes) };
};
await save('positions', 'vertices.f32le.bin', 'float32x3', 3, positions);
await save('normals', 'normals.f32le.bin', 'float32x3', 3, normals);
await save('uvs', 'uvs.f32le.bin', 'float32x2', 2, uvs);
await save('indices', indices instanceof Uint16Array ? 'indices.u16le.bin' : 'indices.u32le.bin', indices instanceof Uint16Array ? 'uint16' : 'uint32', 1, indices);
await writeFile(path.join(out, 'mesh.json'), `${JSON.stringify({ schema: 'atlas.glb-mesh-buffers.v1', source: { file: path.basename(input), sha256: sha256(source) }, topology: 'triangle-list', frontFace: 'ccw', files, parts }, null, 2)}\n`, { flag: 'wx' });
console.log(`${positions.length / 3} vertices, ${indices.length / 3} triangles, ${parts.length} parts in ${path.resolve(out)}`);
