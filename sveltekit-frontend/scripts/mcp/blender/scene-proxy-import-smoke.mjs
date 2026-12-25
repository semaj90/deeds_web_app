// Scene proxies: an OBJ and an FBX convert to GLB with hash, converter, origin and triangle budget recorded.
// Runs Blender headless. Run from sveltekit-frontend: node scripts/mcp/blender/scene-proxy-import-smoke.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const workspace = path.resolve(process.env.BLENDER_MCP_WORKSPACE ?? path.join(frontend, '../.tmp/blender-mcp-workspace'));
const blender = process.env.BLENDER_EXECUTABLE ?? 'C:/Program Files/Blender Foundation/Blender 4.3/blender.exe';
const folder = `smoke/scene-proxy-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const dir = path.join(workspace, folder);
await mkdir(dir, { recursive: true });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const at = (name) => path.join(dir, name);

const budget = await readFile(path.join(frontend, 'src/lib/reconstruction/cutscene-shots-v1.ts'), 'utf8');
assert.match(budget, /SHOT_CLASS_TRIANGLE_BUDGET_V1.*\bglb: 500\b/, 'the shot budget and the proxy limit differ');

// A strip of n quads is 2n triangles.
const strip = (n) => [...Array.from({ length: n + 1 }, (_, i) => `v ${i} 0 0\nv ${i} 1 0`), ...Array.from({ length: n }, (_, i) => `f ${2 * i + 1} ${2 * i + 3} ${2 * i + 4} ${2 * i + 2}`), ''].join('\n');
await writeFile(at('at-limit.obj'), strip(250), { flag: 'wx' });
await writeFile(at('over-limit.obj'), strip(251), { flag: 'wx' });
await writeFile(at('make-fbx.py'), `import bpy\nbpy.ops.mesh.primitive_cube_add(size=1)\nbpy.ops.export_scene.fbx(filepath=${JSON.stringify(at('cube.fbx'))}, use_selection=True, bake_anim=False)\n`, { flag: 'wx' });
execFileSync(blender, ['--background', '--factory-startup', '--python', at('make-fbx.py')], { stdio: 'pipe', windowsHide: true });
await writeFile(at('already.glb'), 'x', { flag: 'wx' });

const names = ['at-limit.obj', 'over-limit.obj', 'cube.fbx'];
const before = await Promise.all(names.map(async (name) => sha(await readFile(at(name)))));
const client = new Client({ name: 'scene-proxy-smoke', version: '1.0.0' }, { capabilities: {} });
await client.connect(new StdioClientTransport({
	command: process.execPath, args: [path.join(frontend, 'scripts/mcp/blender-model-mcp.mjs')], cwd: frontend,
	env: { ...process.env, BLENDER_EXECUTABLE: blender, BLENDER_MCP_WORKSPACE: workspace }
}));
const convert = (name, out) => client.callTool({ name: 'blender_import_model', arguments: { inputPath: `${folder}/${name}`, outputPath: `${folder}/${out}.blend`, sceneProxy: true } }, undefined, { timeout: 130_000 });
const record = async (out) => JSON.parse(await readFile(at(`${out}.proxy.json`), 'utf8'));
try {
	for (const [name, triangles, provenance] of [['at-limit.obj', 500, 'source-obj'], ['cube.fbx', 12, 'source-fbx']]) {
		const out = `out-${path.parse(name).name}`;
		const result = await convert(name, out);
		assert.notEqual(result.isError, true, result.content?.[0]?.text);
		const glb = await readFile(at(`${out}.glb`));
		const saved = await record(out);
		assert.deepEqual({ ...saved, converterVersion: undefined }, {
			schema: 'atlas.scene-proxy-conversion.v1', sourceFormat: path.extname(name).slice(1).toUpperCase(), sourceSha256: before[names.indexOf(name)],
			provenance, triangleLimit: 500, status: 'ACCEPTED', triangleCount: triangles, converter: 'blender', converterVersion: undefined, glbSha256: sha(glb)
		});
		assert.match(saved.converterVersion, /^\d+\.\d+/);
		assert.equal(glb.toString('ascii', 0, 4), 'glTF');
		const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
		assert.equal(json.scenes[0].extras.source_sha256, saved.sourceSha256);
		assert.equal(json.scenes[0].extras.provenance, provenance);
	}
	assert.equal((await convert('over-limit.obj', 'out-over')).isError, true);
	const { status, reason, triangleCount } = await record('out-over');
	assert.deepEqual({ status, reason, triangleCount }, { status: 'REJECTED', reason: 'TRIANGLE_BUDGET', triangleCount: 502 });
	await assert.rejects(access(at('out-over.glb')));
	assert.equal((await convert('already.glb', 'out-glb')).isError, true, 'a proxy source must be OBJ or FBX');
	assert.deepEqual(await Promise.all(names.map(async (name) => sha(await readFile(at(name))))), before, 'a source file changed');
	console.log(`PASS ${dir}`);
} finally {
	await client.close().catch(() => {});
}
