// Usage: node scene.cjs <appDir> <outDir> save|views <revision> | drag <revision> <plan.json>
// Every write is aborted except the two read-only preview POSTs and, in "save" mode, ONE scene revision.
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const [appDir, outDir, mode, revision, planFile] = process.argv.slice(2);
const { chromium } = createRequire(path.join(appDir, 'package.json'))('@playwright/test');
const CASE = 'e24ea092-6495-4e0c-85c5-5bb2189f233e';
const SCENE = '3114f453-d7cf-46ad-9e12-c08c24627127';
const URL_ = `http://127.0.0.1:5199/cases/${CASE}/crime-scene?previewScene=${SCENE}&previewRevision=${revision}`;
const PREVIEW = new RegExp(`^/api/cases/${CASE}/scene-reconstruction/(parameters|plans)$`);
const REVISIONS = new RegExp(`^/api/cases/${CASE}/scenes/[0-9a-f-]{36}/revisions$`);

(async () => {
	fs.mkdirSync(outDir, { recursive: true });
	const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
	const context = await browser.newContext({ viewport: { width: 1600, height: 1100 }, serviceWorkers: 'block' });
	const log = { browser: `chrome ${browser.version()}`, allowedWrites: [], blockedWrites: [], httpErrors: [], pageErrors: [], steps: {} };
	let allowSave = mode === 'save';
	await context.route('**/*', (route) => {
		const request = route.request();
		if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
		const pathname = new URL(request.url()).pathname;
		if (request.method() === 'POST' && PREVIEW.test(pathname)) return route.continue();
		if (allowSave && request.method() === 'POST' && REVISIONS.test(pathname)) {
			allowSave = false;
			log.allowedWrites.push(`POST ${pathname}`);
			return route.continue();
		}
		log.blockedWrites.push(`${request.method()} ${pathname}`);
		return route.abort();
	});
	const page = await context.newPage();
	page.on('pageerror', (error) => log.pageErrors.push(error.message.slice(0, 300)));
	page.on('response', (r) => r.status() >= 400 && log.httpErrors.push(`${r.status()} ${new URL(r.url()).pathname}`));

	const picker = page.locator('label').filter({ hasText: /^\s*Scene object/ }).locator('select');
	const editor = page.getByTestId('object-transform-editor');
	const canvas = page.getByLabel('Illustrative 3D scene preview');
	const tools = page.getByRole('group', { name: 'Drag the selected object' });
	const undo = page.getByRole('button', { name: 'Undo', exact: true });
	const values = () => editor.locator('input[type=number]').evaluateAll((inputs) => inputs.map((i) => Number(i.value)));
	const panel = async () => (await page.getByTestId('scene-object-inspector').locator('p').allTextContents()).filter((t) => /position|turn/i.test(t));
	const wait = (ms = 900) => page.waitForTimeout(ms);
	const shot = (name) => canvas.screenshot({ path: path.join(outDir, `${name}.png`) });
	const tool = async (name, on) => {
		const button = tools.getByRole('button', { name });
		if ((await button.getAttribute('aria-pressed')) !== String(on)) await button.click();
		await wait();
	};
	// Points are offsets from the canvas centre, in units of canvas height.
	const drag = async ([fx, fy], [dx, dy]) => {
		await canvas.scrollIntoViewIfNeeded();
		const box = await canvas.boundingBox();
		const from = { x: box.x + box.width / 2 + fx * box.height, y: box.y + box.height / 2 + fy * box.height };
		await page.mouse.move(from.x, from.y);
		await wait(200);
		await page.mouse.down();
		await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
		await page.mouse.up();
		await wait();
	};

	const view = async (name) => {
		const before = await picker.inputValue();
		await page.getByRole('button', { name }).click();
		await wait(2000);
		const after = await picker.inputValue();
		(log.selection ??= []).push(`${name}: ${before || 'none'} -> ${after || 'none'}`);
		if (!after) {
			await picker.selectOption('OBJECT-01');
			await editor.waitFor({ timeout: 30000 });
			await wait(1000);
		}
	};

	try {
		await page.goto(URL_, { waitUntil: 'load', timeout: 240000 });
		await picker.waitFor({ timeout: 180000 });
		await wait(8000);
		log.gpu = await page.evaluate(() => {
			const gl = document.createElement('canvas').getContext('webgl2');
			const info = gl?.getExtension('WEBGL_debug_renderer_info');
			return { webgl: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null, webgpu: 'gpu' in navigator };
		});
		const options = await picker.locator('option').allTextContents();
		await picker.selectOption({ index: options.findIndex((t) => /OBJECT-01/.test(t)) });
		await editor.waitFor({ timeout: 30000 });
		await wait(1500);
		log.steps.open = await values();
		log.steps.panelOnOpen = await panel();
		await page.getByRole('button', { name: 'Top down' }).click();
		await wait(1500);

		if (mode === 'save') {
			await shot('save-0-before');
			await tool('Drag to move', true);
			const box = await canvas.boundingBox();
			const [x] = await values();
			// Top-down camera: 70 units above the origin, 48 degree field of view.
			await drag([x / (2 * 70 * Math.tan((24 * Math.PI) / 180)) + 0.095, 0], [80, 0]);
			log.steps.afterDrag = await values();
			log.canvas = { w: box.width, h: box.height };
			await tool('Drag to move', false);
			await editor.getByLabel('Keep proportions').uncheck();
			for (const [name, value] of [['Width', '2'], ['Height', '1.5']]) {
				await editor.getByLabel(`${name} ×`).fill(value);
				await editor.getByLabel(`${name} ×`).press('Tab');
				await wait();
			}
			log.steps.beforeSave = await values();
			log.steps.panelBeforeSave = await panel();
			await shot('save-1-edited');
			const moved = JSON.stringify(log.steps.afterDrag.slice(0, 3)) !== JSON.stringify(log.steps.open.slice(0, 3));
			if (!moved) throw new Error('the drag did not move the object; not saving');
			const saved = page.waitForResponse((r) => r.request().method() === 'POST' && REVISIONS.test(new URL(r.url()).pathname), { timeout: 60000 });
			await page.getByRole('button', { name: 'Save scene draft' }).click({ timeout: 20000 });
			const response = await saved;
			log.saveStatus = response.status();
			const body = await response.json();
			log.saved = { revision: body.data?.manifest?.revision, manifestSha256: body.data?.manifestSha256, transformEdits: body.data?.manifest?.proceduralPreviewDraft?.transformEdits, message: body.message };
		}

		if (mode === 'views') {
			for (const name of ['Top down', 'Isometric', 'Perspective']) {
				const key = name.toLowerCase().replace(' ', '-');
				await view(name);
				await tool('Drag to move', true);
				await shot(`${key}-move`);
				await tool('Drag to turn', true);
				await shot(`${key}-turn`);
				await tool('Drag to turn', false);
			}
		}

		if (mode === 'drag') {
			// plan: { "<view>": { "move": [[fx,fy],[dx,dy]], "turn": [[fx,fy],[dx,dy]] } }
			for (const [name, gestures] of Object.entries(JSON.parse(fs.readFileSync(planFile, 'utf8')))) {
				await view(name);
				const result = {};
				for (const [kind, gesture] of Object.entries(gestures)) {
					const toolName = kind.startsWith('turn') ? 'Drag to turn' : 'Drag to move';
					await tool(toolName, true);
					const before = { values: await values(), panel: await panel() };
					if (kind === 'turn-free') await page.keyboard.down('Shift');
					await drag(...gesture);
					if (kind === 'turn-free') await page.keyboard.up('Shift');
					result[kind] = { before: before.values, after: await values(), panelAfter: await panel() };
					await shot(`${name.toLowerCase().replace(' ', '-')}-after-${kind}`);
					if (JSON.stringify(result[kind].after) !== JSON.stringify(before.values) || result[kind].panelAfter.join() !== before.panel.join()) {
						await undo.click();
						await wait();
						result[kind].afterUndo = await values();
					}
					await tool(toolName, false);
				}
				log.steps[name] = result;
			}
		}
	} catch (error) {
		log.failure = String(error.message).split('\n')[0];
		await page.screenshot({ path: path.join(outDir, `failure-${mode}.png`), fullPage: true }).catch(() => {});
	} finally {
		console.log(JSON.stringify(log, null, 2));
		await browser.close();
	}
})();
