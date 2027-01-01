/**
 * Parity check: simd-bridge/cpp/ray_aabb_batch_v1.h against raycastAabbBruteForceV1 (the reference).
 * Boxes are the triangle boxes of a mesh built by the spatial primitive owner from a synthetic depth field
 * (with flat patches, so equal-distance ties occur). No database, no model. Windows only (clang via VS 2022).
 * Run from sveltekit-frontend: npx tsx scripts/verify-ray-aabb-simd-v1.mts [--output <receipt.json>]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { raycastAabbBruteForceV1, type Ray3V1 } from '../src/lib/spatial/procedural-world-bvh-v1.js';
import { buildSpatialPrimitiveV1, decodeSpatialArtifactV1, triangleBoxesV1 } from '../src/lib/spatial/spatial-primitive-v1.js';

const repo = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'ray-aabb-'));

const cols = 64;
const depth = Float32Array.from({ length: (cols + 1) ** 2 }, (_, i) => {
	const x = i % (cols + 1);
	const y = Math.floor(i / (cols + 1));
	return x < 20 && y < 20 ? 0.5 : 0.5 + 0.45 * Math.sin(x / 5) * Math.cos(y / 7);
});
const zero = `sha256:${'0'.repeat(64)}`;
const built = buildSpatialPrimitiveV1(
	{
		evidenceId: '00000000-0000-4000-8000-000000000001', sourceRevision: zero, modelId: 'synthetic', modelRevision: 'fixture',
		depthSha256: zero, imageWidth: 640, imageHeight: 480, parameters: { cols, rows: cols, reliefScale: 0.6, frameSize: 4 }
	},
	depth
);
const mesh = decodeSpatialArtifactV1(built.artifact, built.descriptor.bounds);
// Three boxes are dropped so the count is not a multiple of 4 or 8 and the scalar tail runs.
const boxes = triangleBoxesV1(mesh.positions, mesh.indices).slice(0, -3);

let seed = 12345;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const rays: Ray3V1[] = [];
// Straight down through mesh vertices: axis-parallel, and several boxes share the entry distance.
for (let i = 0; i < 128; i++) {
	const v = Math.floor(random() * (mesh.positions.length / 3)) * 3;
	rays.push({ ox: mesh.positions[v]!, oy: mesh.positions[v + 1]!, oz: 2, dx: 0, dy: 0, dz: -1 });
}
for (let i = 0; i < 384; i++) {
	const origin = [random() * 8 - 4, random() * 8 - 4, random() * 4 - 1] as const;
	const target = [random() * 5 - 2.5, random() * 4 - 2, random() * 0.6 - 0.3] as const;
	rays.push({ ox: origin[0], oy: origin[1], oz: origin[2], dx: target[0] - origin[0], dy: target[1] - origin[1], dz: target[2] - origin[2] });
}
// Origin inside a box, and one ray with every axis parallel.
rays.push({ ox: (boxes[100]!.minX + boxes[100]!.maxX) / 2, oy: (boxes[100]!.minY + boxes[100]!.maxY) / 2, oz: (boxes[100]!.minZ + boxes[100]!.maxZ) / 2, dx: 1, dy: 1, dz: 0 });
rays.push({ ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0 });

const started = process.hrtime.bigint();
const expected = rays.map((ray) => raycastAabbBruteForceV1(boxes, ray));
const typescriptNsPerBoxTest = Number(process.hrtime.bigint() - started) / (rays.length * boxes.length);

const f64 = (values: number[]) => Buffer.from(Float64Array.from(values).buffer);
const i32 = (values: number[]) => Buffer.from(Int32Array.from(values).buffer);
const fixture = (ids: number[]) =>
	Buffer.concat([
		Buffer.from(Uint32Array.from([boxes.length, rays.length]).buffer),
		...(['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'] as const).map((k) => f64(boxes.map((b) => b[k]))),
		i32(boxes.map((b) => b.id)),
		f64(rays.flatMap((r) => [r.ox, r.oy, r.oz, r.dx, r.dy, r.dz])),
		i32(ids),
		f64(expected.map((h) => h?.t ?? 0))
	]);
const expectedIds = expected.map((h) => h?.id ?? -1);
writeFileSync(join(work, 'fixture.bin'), fixture(expectedIds));
writeFileSync(join(work, 'corrupt.bin'), fixture([expectedIds[0]! + 1, ...expectedIds.slice(1)]));

const source = join(repo, 'simd-bridge', 'cpp', 'ray_aabb_batch_v1_parity.cpp');
const exe = join(work, 'parity.exe');
const flags = ['-O3', '-D_CRT_SECURE_NO_WARNINGS']; // no '=': clang-vs.bat splits arguments there
execFileSync('cmd.exe', ['/c', join(repo, 'scripts', 'dev', 'clang-vs.bat'), source, exe, ...flags], { stdio: 'inherit' });

const run = spawnSync(exe, [join(work, 'fixture.bin')], { encoding: 'utf8' });
const corrupted = spawnSync(exe, [join(work, 'corrupt.bin')], { encoding: 'utf8' });
const sha = (path: string) => `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
const receipt = {
	schema: 'atlas.ray-aabb-simd-parity.v1',
	pass: run.status === 0 && corrupted.status === 1,
	generatedAt: new Date().toISOString(),
	boxes: boxes.length,
	rays: rays.length,
	referenceHits: expected.filter(Boolean).length,
	compilerFlags: flags,
	headerSha256: sha(join(repo, 'simd-bridge', 'cpp', 'ray_aabb_batch_v1.h')),
	binarySha256: sha(exe),
	typescriptNsPerBoxTest: Number(typescriptNsPerBoxTest.toFixed(3)),
	...(run.stdout ? JSON.parse(run.stdout) : { error: run.stderr }),
	corruptedFixtureRejected: corrupted.status === 1,
	writesPerformed: false
};
const text = JSON.stringify(receipt, null, 2);
const out = process.argv.indexOf('--output');
if (out > 0) writeFileSync(resolve(process.argv[out + 1]!), `${text}\n`);
console.log(text);
process.exit(receipt.pass ? 0 : 1);
