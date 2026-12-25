// Render one still synthetic scene from 48 known cameras, with transforms.json for a later 2D-to-splat test (RND-07).
// Needs the dev server. Usage: node scripts/reconstruction/render-multi-view-scene.mjs <new output folder> [base url]
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { writeVlmJpegV1 } from './vlm-jpeg.mjs';

const [out, base = 'http://127.0.0.1:5173'] = process.argv.slice(2);
if (!out) throw new Error('Give a new output folder.');
await mkdir(path.dirname(path.resolve(out)), { recursive: true });
await mkdir(out); // Fails if it exists, so earlier renders are never overwritten.
await mkdir(path.join(out, 'images'));
await mkdir(path.join(out, 'vlm'));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	await page.goto(`${base}/demos/cutscene-shots`, { waitUntil: 'networkidle' });
	const { csv, intrinsics, views } = await page.evaluate(async (options) => {
		const load = (name) => import(/* @vite-ignore */ `/src/lib/reconstruction/${name}.ts`);
		const [parse, shotsModule, three, multi, fixture] = await Promise.all(['cutscene-csv-v1', 'cutscene-shots-v1', 'cutscene-shots-three-v1', 'multi-view-scene-three-v1', 'cutscene-demo-fixture-v1'].map(load));
		const [shot] = shotsModule.buildCutsceneShotsV1(parse.parseCutsceneCsvV1(fixture.CUTSCENE_DEMO_CSV_V1));
		return { csv: fixture.CUTSCENE_DEMO_CSV_V1, ...multi.renderMultiViewSceneV1(shot, await three.loadShotActorModelV1(), options) };
	}, { width: 800, height: 600, fovDeg: 45, perRing: 16 });
	const frames = [];
	let worst = { off: 0 };
	for (const { png, boxes, ...view } of views) {
		const bytes = Buffer.from(png.split(',')[1], 'base64');
		await writeFile(path.join(out, view.file_path), bytes, { flag: 'wx' });
		for (const { role, predicted, seen } of boxes) {
			const off = Math.max(...predicted.map((value, i) => Math.abs(value - seen[i])));
			if (!(off <= worst.off)) worst = { off, role, view: view.file_path };
		}
		frames.push({ ...view, sha256: sha256(bytes), vlm: await writeVlmJpegV1(bytes, out, view.file_path), boxes: Object.fromEntries(boxes.map(({ role, predicted }) => [role, predicted])) });
	}
	if (new Set(frames.map((frame) => frame.sha256)).size !== frames.length) throw new Error('MULTI_VIEW_DUPLICATE_IMAGES');
	await writeFile(path.join(out, 'transforms.json'), `${JSON.stringify({ schema: 'atlas.multi-view-scene.v1', label: 'SYNTHETIC_FIXTURE', camera_model: 'PINHOLE', ...intrinsics, k1: 0, k2: 0, p1: 0, p2: 0, csvSha256: sha256(csv), frames }, null, 2)}\n`, { flag: 'wx' });
	console.log(`${frames.length} views in ${path.resolve(out)}; largest box error ${worst.off.toFixed(2)} px (${worst.role} in ${worst.view}); vision JPGs at most ${Math.ceil(Math.max(...frames.map(({ vlm }) => vlm.bytes)) / 1024)} KB`);
	if (!(worst.off <= 2)) throw new Error(`MULTI_VIEW_BOX_MISMATCH:${worst.view}`);
} finally {
	await browser.close();
}
