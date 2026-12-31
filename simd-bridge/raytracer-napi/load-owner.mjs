// Loads the TS owner by bundling it in memory with the installed esbuild (nothing is written).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export async function loadOwner() {
  const webgpu = new URL('../../sveltekit-frontend/src/lib/webgpu/', import.meta.url);
  const result = await build({
    stdin: {
      contents: "export * from './mbvh4-raytracer-v1.ts'; export * from './mbvh4-accelerator.ts';",
      resolveDir: fileURLToPath(webgpu),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
    // Test-only: also export the owner's integrator, so orthographic references reuse its shading
    // instead of copying it. The file on disk is not changed.
    plugins: [
      {
        name: 'export-internals',
        setup(builder) {
          builder.onLoad({ filter: /mbvh4-raytracer-v1\.ts$/ }, async ({ path }) => ({
            contents: `${await readFile(path, 'utf8')}\nexport { tracePath, shadeDirect, streamSeed };`,
            loader: 'ts',
          }));
        },
      },
    ],
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

/** Deterministic triangle soup with a few materials, for a deeper BVH than the demo room. */
export function soupScene(owner, count, seed) {
  const random = owner.createRng(seed);
  const materials = [
    { albedo: [0.7, 0.2, 0.2] },
    { albedo: [0.2, 0.7, 0.3] },
    { albedo: [0.8, 0.8, 0.8], emission: [4, 3.5, 3] },
  ];
  const triangles = Array.from({ length: count }, (_, i) => {
    const centre = [random() * 8 - 4, random() * 8 - 4, random() * 8 - 4];
    const point = () => centre.map((v) => v + random() * 1.2 - 0.6);
    return { a: point(), b: point(), c: point(), material: i % materials.length };
  });
  return {
    scene: owner.createRtScene(triangles, materials),
    camera: { position: [1, 2, 11], target: [0, 0, 0], verticalFovDegrees: 50 },
  };
}
