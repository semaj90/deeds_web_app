// Usage: MESH_CHECK_EXE=<built program> node --test scripts/spatial/mesh_buffers_check.test.mjs
// Build on Windows: scripts\dev\clang-vs.bat scripts\spatial\mesh_buffers_check.cpp <output.exe>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const exe = process.env.MESH_CHECK_EXE;
const skip = exe ? false : 'set MESH_CHECK_EXE to the built program';

/** A box from (0,0,0) to (x,y,z) with four vertices per face and outward normals. */
function box(x, y, z) {
	const size = [x, y, z], positions = [], normals = [], indices = [];
	for (let axis = 0; axis < 3; axis++) for (const side of [0, 1]) {
		const u = (axis + 1) % 3, v = (axis + 2) % 3, first = positions.length / 3;
		for (const [du, dv] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
			const p = [0, 0, 0], n = [0, 0, 0];
			p[axis] = side * size[axis]; p[u] = du * size[u]; p[v] = dv * size[v]; n[axis] = side ? 1 : -1;
			positions.push(...p); normals.push(...n);
		}
		for (const i of side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) indices.push(first + i);
	}
	return { positions, normals, indices };
}
function check({ positions, normals, indices }, Index = Uint16Array) {
	const dir = mkdtempSync(path.join(tmpdir(), 'mesh-check-'));
	writeFileSync(path.join(dir, 'vertices.f32le.bin'), new Uint8Array(new Float32Array(positions).buffer));
	writeFileSync(path.join(dir, 'normals.f32le.bin'), new Uint8Array(new Float32Array(normals).buffer));
	writeFileSync(path.join(dir, `indices.${Index === Uint16Array ? 'u16' : 'u32'}le.bin`), new Uint8Array(new Index(indices).buffer));
	const run = spawnSync(exe, [dir], { encoding: 'utf8' });
	return { status: run.status, ...JSON.parse(run.stdout) };
}

test('measures a 1 x 2 x 3 box exactly with 16-bit and 32-bit indices', { skip }, () => {
	for (const Index of [Uint16Array, Uint32Array]) {
		assert.deepEqual(check(box(1, 2, 3), Index), {
			status: 0, ok: true, vertices: 24, triangles: 12, badValues: 0, badIndices: 0, badNormals: 0, zeroAreaTriangles: 0,
			awayFacingTriangles: 0, min: [0, 0, 0], max: [1, 2, 3], surfaceArea: 22, signedVolume: 6
		});
	}
});
test('counts flipped and zero-area triangles without failing the mesh', { skip }, () => {
	const flipped = box(1, 1, 1);
	for (let i = 0; i < flipped.indices.length; i += 3) flipped.indices.splice(i, 3, flipped.indices[i], flipped.indices[i + 2], flipped.indices[i + 1]);
	const inside = check(flipped);
	assert.deepEqual([inside.status, inside.awayFacingTriangles, inside.signedVolume], [0, 12, -1]);
	const flat = box(1, 1, 1);
	flat.indices.push(0, 0, 1);
	const result = check(flat);
	assert.deepEqual([result.status, result.zeroAreaTriangles, result.surfaceArea], [0, 1, 6]);
});
test('fails bad indices, non-finite positions, bad normals and part triangles', { skip }, () => {
	const cases = [[(m) => (m.indices[0] = 24), 'badIndices'], [(m) => (m.positions[4] = NaN), 'badValues'], [(m) => (m.normals[0] = -2), 'badNormals']];
	for (const [breakIt, field] of cases) {
		const mesh = box(1, 1, 1);
		breakIt(mesh);
		const result = check(mesh);
		assert.deepEqual([result.status, result.ok, result[field]], [1, false, 1], field);
	}
	const partial = box(1, 1, 1);
	partial.indices.pop();
	assert.deepEqual(check(partial), { status: 2, ok: false, error: 'INDEX_COUNT_NOT_TRIANGLES' });
});
