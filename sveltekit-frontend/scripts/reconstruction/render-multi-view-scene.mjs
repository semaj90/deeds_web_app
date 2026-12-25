// Render one still synthetic scene from 48 known cameras, with transforms.json for a later 2D-to-splat test (RND-07).
// Needs the dev server. Usage: node scripts/reconstruction/render-multi-view-scene.mjs <new output folder> [base url]
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { writeVlmJpegV1 } from './vlm-jpeg.mjs';

const [out, base = 'http://127.0.0.1:5173'] = process.argv.slice(2);
if (!out) throw new Error('Give a new output folder.');
await mkdir(path.dirname(path.resolve(out)), { recursive: true });
await mkdir(out); // Fails if it exists, so earlier renders are never overwritten.
await mkdir(path.join(out, 'images'));
await mkdir(path.join(out, 'vlm'));
await mkdir(path.join(out, 'depth'));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	await page.goto(`${base}/demos/cutscene-shots`, { waitUntil: 'networkidle' });
	const { csv, intrinsics, views, floorMm } = await page.evaluate(async (options) => {
		const load = (name) => import(/* @vite-ignore */ `/src/lib/reconstruction/${name}.ts`);
		const [parse, shotsModule, three, multi, fixture] = await Promise.all(['cutscene-csv-v1', 'cutscene-shots-v1', 'cutscene-shots-three-v1', 'multi-view-scene-three-v1', 'cutscene-demo-fixture-v1'].map(load));
		const [shot] = shotsModule.buildCutsceneShotsV1(parse.parseCutsceneCsvV1(fixture.CUTSCENE_DEMO_CSV_V1));
		const rendered = multi.renderMultiViewSceneV1(shot, await three.loadShotActorModelV1(), options);
		// Every 20th pixel: where the saved camera says the floor should be, in millimetres (null off the floor).
		const floorMm = rendered.views.map((view) => {
			const samples = [];
			for (let row = 0; row < options.height; row += 20) for (let column = 0; column < options.width; column += 20) {
				const metres = multi.floorDepthV1(column, row, view, rendered.intrinsics);
				if (metres !== null) samples.push([column, row, metres * 1000]);
			}
			return samples;
		});
		return { csv: fixture.CUTSCENE_DEMO_CSV_V1, ...rendered, floorMm };
	}, { width: 800, height: 600, fovDeg: 45, perRing: 16 });
	const frames = [];
	let worst = { off: 0 };
	const floorCheck = { samples: 0, worstMm: 0 };
	for (const [index, { png, depthMm, boxes, ...view }] of views.entries()) {
		const bytes = Buffer.from(png.split(',')[1], 'base64');
		await writeFile(path.join(out, view.file_path), bytes, { flag: 'wx' });
		for (const { role, predicted, seen } of boxes) {
			const off = Math.max(...predicted.map((value, i) => Math.abs(value - seen[i])));
			if (!(off <= worst.off)) worst = { off, role, view: view.file_path };
		}
		const depth = Buffer.from(depthMm, 'base64');
		const { w, h } = intrinsics;
		const inBox = (x, y) => boxes.some(({ predicted: [x0, y0, x1, y1] }) => x >= x0 - 2 && x <= x1 + 2 && y >= y0 - 2 && y <= y1 + 2);
		for (const [x, y, expected] of floorMm[index]) {
			if (inBox(x, y)) continue;
			floorCheck.samples++;
			floorCheck.worstMm = Math.max(floorCheck.worstMm, Math.abs(depth.readUInt16LE((y * w + x) * 2) - expected));
		}
		const depth_file_path = view.file_path.replace('images/', 'depth/');
		const depthPng = await sharp(new Uint16Array(depth.buffer.slice(depth.byteOffset, depth.byteOffset + depth.length)), { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').png().toBuffer();
		await writeFile(path.join(out, depth_file_path), depthPng, { flag: 'wx' });
		frames.push({ ...view, depth_file_path, depthSha256: sha256(depthPng), sha256: sha256(bytes), vlm: await writeVlmJpegV1(bytes, out, view.file_path), boxes: Object.fromEntries(boxes.map(({ role, predicted }) => [role, predicted])) });
	}
	if (new Set(frames.map((frame) => frame.sha256)).size !== frames.length) throw new Error('MULTI_VIEW_DUPLICATE_IMAGES');
	await writeFile(path.join(out, 'transforms.json'), `${JSON.stringify({ schema: 'atlas.multi-view-scene.v1', label: 'SYNTHETIC_FIXTURE', camera_model: 'PINHOLE', ...intrinsics, depthUnit: 'millimetre along the camera axis, uint16, 0 = nothing', k1: 0, k2: 0, p1: 0, p2: 0, csvSha256: sha256(csv), frames }, null, 2)}\n`, { flag: 'wx' });
	console.log(`${frames.length} views in ${path.resolve(out)}; largest box error ${worst.off.toFixed(2)} px (${worst.role} in ${worst.view}); floor depth within ${floorCheck.worstMm.toFixed(1)} mm at ${floorCheck.samples} points; vision JPGs at most ${Math.ceil(Math.max(...frames.map(({ vlm }) => vlm.bytes)) / 1024)} KB`);
	if (!floorCheck.samples || !(floorCheck.worstMm <= 5)) throw new Error(`MULTI_VIEW_DEPTH_MISMATCH:${floorCheck.worstMm}`);
	if (!(worst.off <= 2)) throw new Error(`MULTI_VIEW_BOX_MISMATCH:${worst.view}`);
} finally {
	await browser.close();
}
