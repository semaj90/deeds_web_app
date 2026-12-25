// Render the synthetic cutscene demo to 1280x720 PNG frames at 4 fps with a sidecar of known answers (RND-02).
// Needs the dev server. Usage: node scripts/reconstruction/render-cutscene-frames.mjs <new output folder> [base url]
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { writeVlmJpegV1 } from './vlm-jpeg.mjs';

const [out, base = 'http://127.0.0.1:5173'] = process.argv.slice(2);
if (!out) throw new Error('Give a new output folder.');
await mkdir(path.dirname(path.resolve(out)), { recursive: true });
await mkdir(out); // Fails if it exists, so earlier frames are never overwritten.
await mkdir(path.join(out, 'vlm'));
const [fps, width, height] = [4, 1280, 720];
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 1 });
	await page.goto(`${base}/demos/cutscene-shots`, { waitUntil: 'networkidle' });
	const { csv, frames } = await page.evaluate(async (options) => {
		const load = (name) => import(/* @vite-ignore */ `/src/lib/reconstruction/${name}.ts`);
		const [parse, shotsModule, three, truth, fixture] = await Promise.all(['cutscene-csv-v1', 'cutscene-shots-v1', 'cutscene-shots-three-v1', 'cutscene-frames-three-v1', 'cutscene-demo-fixture-v1'].map(load));
		const shots = shotsModule.buildCutsceneShotsV1(parse.parseCutsceneCsvV1(fixture.CUTSCENE_DEMO_CSV_V1));
		return { csv: fixture.CUTSCENE_DEMO_CSV_V1, frames: truth.buildCutsceneFrameTruthV1(shots, { ...options, actorModel: await three.loadShotActorModelV1() }) };
	}, { fps, width, height });
	// Whole-pixel position: a fractional offset would make the captured frame a row too tall.
	await page.addStyleTag({ content: `.cutscene-modal{inset:0!important;margin:0!important;width:100vw!important;height:100vh!important;max-height:none!important;border-radius:0!important;z-index:2147483647!important}.cutscene-modal .viewer-frame{position:fixed!important;inset:0 auto auto 0!important;z-index:99;margin:0!important;width:${width}px!important;height:${height}px!important}` });
	await page.getByRole('button', { name: 'Open cutscene' }).click();
	const canvas = page.getByRole('dialog').locator('canvas.three-crime-canvas');
	for (const frame of frames) {
		await page.getByLabel('Cutscene time').fill(String(frame.timeMs));
		await page.locator(`[data-shot="${frame.shotId}"]`).waitFor();
		const model = frame.objects.some(({ mesh }) => mesh === 'detective-model');
		await page.locator(`canvas[data-shot-actor="${model ? 'model' : 'prism'}"]`).waitFor();
		await page.waitForTimeout(250);
		const png = await canvas.screenshot();
		if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw new Error(`FRAME_SIZE:${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
		// Prop-coloured pixels check its projected box against the real picture; skin is orange too, so look nearby only.
		const seen = await page.evaluate(async ({ data, near }) => {
			const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
			const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
			context.drawImage(bitmap, 0, 0);
			const { data: px } = context.getImageData(0, 0, bitmap.width, bitmap.height);
			const box = [Infinity, Infinity, -1, -1];
			for (let i = 0; i < px.length; i += 4) {
				const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
				// The side camera's blue-green light turns one face of the prop dark green.
				const orange = r >= 22 && r >= 1.25 * g && g >= 1.8 * b;
				if (!orange && !(r < 10 && g >= 28 && g >= 2.5 * b)) continue;
				const [x, y] = [(i / 4) % bitmap.width, Math.floor(i / 4 / bitmap.width)];
				if (x < near[0] - 40 || y < near[1] - 40 || x > near[2] + 40 || y > near[3] + 40) continue;
				box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
			}
			return box;
		}, { data: png.toString('base64'), near: frame.objects.find(({ role }) => role === 'prop').box });
		frame.propPixelBox = seen;
		frame.file = `frame-${String(frame.frame).padStart(4, '0')}.png`;
		frame.sha256 = createHash('sha256').update(png).digest('hex');
		await writeFile(path.join(out, frame.file), png, { flag: 'wx' });
		frame.vlm = await writeVlmJpegV1(png, out, frame.file);
	}
	const label = 'SYNTHETIC_FIXTURE';
	await writeFile(path.join(out, 'frames.json'), `${JSON.stringify({ schema: 'atlas.cutscene-frames.v1', label, fps, width, height, csvSha256: createHash('sha256').update(csv).digest('hex'), frames }, null, 2)}\n`, { flag: 'wx' });
	const offBy = frames.map(({ objects, propPixelBox }) => Math.max(...objects.find(({ role }) => role === 'prop').box.map((v, i) => Math.abs(v - propPixelBox[i]))));
	const worst = Math.max(...offBy);
	console.log(`${frames.length} frames in ${path.resolve(out)}; largest prop box error ${worst.toFixed(1)} px; vision JPGs at most ${Math.ceil(Math.max(...frames.map(({ vlm }) => vlm.bytes)) / 1024)} KB`);
	if (!(worst <= 2)) throw new Error(`FRAME_BOX_MISMATCH:frame ${offBy.indexOf(worst)}`);
} finally {
	await browser.close();
}
