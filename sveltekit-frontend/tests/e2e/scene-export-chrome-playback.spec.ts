/**
 * Real 8 s export from /demos/scene-encoder in installed Chrome: browser-captured frames, two source
 * audio files mixed into one AAC stream, playback, seeking, colour and FFprobe checks.
 * Writes files only under SCENE_EXPORT_OUT; every other non-GET request is blocked.
 * Run with SCENE_EXPORT_CHROME=1 and PLAYWRIGHT_SKIP_GLOBAL_SETUP=true (the global setup writes cases).
 */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FFMPEG = process.env.FFMPEG_PATH || 'C:/Users/james/.stacher/ffmpeg.exe';
const FFPROBE = process.env.FFPROBE_PATH || 'C:/Users/james/.stacher/ffprobe.exe';
const OUT = resolve(process.env.SCENE_EXPORT_OUT || '../.tmp/review/scene-export-chrome-playback');
const FPS = 24;
const FRAMES = 192;
const SAMPLE_FRAMES = [12, 96, 180];
/** Mean absolute RGB difference allowed between a captured JPEG and Chrome's decoded frame (0-255). */
const MAX_MEAN_ABS = 8;
/** Mean signed difference allowed per channel, which catches a matrix or range shift. */
const MAX_CHANNEL_SHIFT = 4;

const sha = (data: Buffer) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

function toneWav(hz: number, seconds: number): Buffer {
	const rate = 48_000;
	const samples = rate * seconds;
	const wav = Buffer.alloc(44 + samples * 2);
	wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8);
	wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
	wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
	for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(0.3 * 32767 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
	return wav;
}

/** Amplitude of one frequency in a window of 48 kHz mono float samples (Goertzel). */
function tone(samples: Float32Array, hz: number, from: number, to: number): number {
	const k = 2 * Math.cos((2 * Math.PI * hz) / 48_000);
	let a = 0, b = 0;
	const start = Math.round(from * 48_000), end = Math.round(to * 48_000);
	for (let i = start; i < end; i++) { const s = samples[i] + k * a - b; b = a; a = s; }
	return (2 * Math.sqrt(a * a + b * b - k * a * b)) / (end - start);
}

test.use({
	channel: 'chrome',
	trace: 'on',
	launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] }
});

test('8 s export with two mixed audio sources plays in Chrome', async ({ page, browser }) => {
	test.skip(process.env.SCENE_EXPORT_CHROME !== '1', 'Set SCENE_EXPORT_CHROME=1; this renders and encodes on the GPU.');
	test.setTimeout(600_000);
	mkdirSync(OUT, { recursive: true });

	const blocked: string[] = [];
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await page.route('**/*', (route) => {
		const request = route.request();
		if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
		if (new URL(request.url()).pathname === '/demos/scene-encoder/export') return route.continue();
		blocked.push(`${request.method()} ${new URL(request.url()).pathname}`);
		return route.abort();
	});
	// Keep the exact upload and reply so both can be digested.
	await page.addInitScript(() => {
		// Timing only: when each JPEG encode was asked for and delivered.
		const timing = { encodes: [] as [number, number][], fetch: [0, 0] };
		(window as unknown as Record<string, unknown>).__timing = timing;
		const toBlob = HTMLCanvasElement.prototype.toBlob;
		HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
			const asked = performance.now();
			toBlob.call(this, (blob) => { timing.encodes.push([asked, performance.now()]); callback(blob); }, type, quality);
		};
		const original = window.fetch;
		window.fetch = async (input, init) => {
			const sent = performance.now();
			const response = await original(input, init);
			if (String(input).startsWith('/demos/scene-encoder/export') && init?.body instanceof FormData) {
				const w = window as unknown as Record<string, unknown>;
				w.__frames = init.body.get('frames');
				w.__receipt = response.headers.get('X-Scene-Export-Receipt');
				w.__status = response.status;
				w.__mp4 = await response.clone().blob();
				timing.fetch = [sent, performance.now()];
			}
			return response;
		};
	});

	await page.goto('/demos/scene-encoder');
	await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
	const exportButton = page.getByRole('button', { name: 'Export Video', exact: true });
	await expect(exportButton).toBeEnabled({ timeout: 60_000 });
	await page.locator('select', { has: page.locator('option', { hasText: '24 fps' }) }).selectOption(String(FPS));

	const audio = page.getByTestId('scene-audio-tracks');
	await audio.locator('input[type="file"]').setInputFiles([
		{ name: 'tone-440.wav', mimeType: 'audio/wav', buffer: toneWav(440, 8) },
		{ name: 'tone-1000.wav', mimeType: 'audio/wav', buffer: toneWav(1000, 2) }
	]);
	await expect(audio.getByText('checksum ready')).toHaveCount(2);
	const startFrame = audio.locator('li', { hasText: 'tone-1000.wav' }).getByLabel('Start frame');
	await startFrame.fill(String(3 * FPS));
	await startFrame.blur();
	await expect(audio.getByText('Timeline start 3.00 s')).toBeVisible();

	const startedAt = Date.now();
	await exportButton.click();
	await expect(page.locator('p.se-status')).toContainText(/Video ready|Export failed|failed/i, { timeout: 480_000 });
	const status = (await page.locator('p.se-status').textContent()) ?? '';
	const exportMs = Date.now() - startedAt;
	writeFileSync(join(OUT, 'status.txt'), status);
	await page.screenshot({ path: join(OUT, 'page.png'), fullPage: true });
	expect(status).toContain('Video ready');

	const video = page.locator('video[controls]').first();
	await video.scrollIntoViewIfNeeded();
	const playback = await video.evaluate(async (element: HTMLVideoElement) => {
		if (element.readyState < 2) await new Promise((done) => element.addEventListener('loadeddata', done, { once: true }));
		element.muted = true;
		await element.play();
		const before = element.currentTime;
		await new Promise((done) => setTimeout(done, 1500));
		const after = element.currentTime;
		element.pause();
		const seeks: number[] = [];
		for (const at of [6.5, 1.25, 7.9]) {
			await new Promise((done) => { element.addEventListener('seeked', done, { once: true }); element.currentTime = at; });
			seeks.push(element.currentTime);
		}
		return {
			width: element.videoWidth, height: element.videoHeight, duration: element.duration,
			advancedBy: after - before, seeks, decodedFrames: element.getVideoPlaybackQuality().totalVideoFrames,
			error: element.error ? `${element.error.code} ${element.error.message}` : null
		};
	});

	const colour = await video.evaluate(async (element: HTMLVideoElement, { samples, fps }) => {
		const blob = (window as unknown as { __frames: Blob }).__frames;
		const bytes = new Uint8Array(await blob.arrayBuffer());
		const starts: number[] = [];
		for (let i = 0; i + 2 < bytes.length; i++) if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) starts.push(i);
		const canvas = document.createElement('canvas');
		canvas.width = 1280; canvas.height = 720;
		const context = canvas.getContext('2d', { willReadFrequently: true })!;
		const source = async (f: number) => {
			const bitmap = await createImageBitmap(new Blob([bytes.slice(starts[f], starts[f + 1] ?? bytes.length)], { type: 'image/jpeg' }));
			context.drawImage(bitmap, 0, 0);
			return context.getImageData(0, 0, 1280, 720).data;
		};
		const compare = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
			let abs = 0, n = 0;
			const shift = [0, 0, 0];
			for (let y = 0; y < 720; y++) for (let x = 0; x < 1280; x++) {
				if (y < 64 && x < 660) continue; // the server burns the label here
				const i = (y * 1280 + x) * 4;
				for (let c = 0; c < 3; c++) { const d = b[i + c] - a[i + c]; abs += Math.abs(d); shift[c] += d; }
				n++;
			}
			return { meanAbs: abs / (n * 3), channelShift: shift.map((v) => v / n) };
		};
		const rows = [];
		for (const f of samples) {
			const captured = await source(f);
			await new Promise((done) => {
				element.addEventListener('seeked', done, { once: true });
				element.currentTime = (f + 0.5) / fps;
			});
			await new Promise((done) => setTimeout(done, 100));
			context.drawImage(element, 0, 0);
			rows.push({ frame: f, ...compare(captured, context.getImageData(0, 0, 1280, 720).data) });
		}
		// How different two captured frames are, so a small error above means the right frame.
		const control = compare(await source(samples[0]), await source(samples[samples.length - 1]));
		return { capturedFrames: starts.length, rows, control };
	}, { samples: SAMPLE_FRAMES, fps: FPS });

	const transferred = await page.evaluate(async () => {
		const w = window as unknown as { __frames: Blob; __mp4: Blob; __receipt: string; __status: number };
		const base64 = async (blob: Blob) => {
			const url = await new Promise<string>((done) => {
				const reader = new FileReader();
				reader.onload = () => done(reader.result as string);
				reader.readAsDataURL(blob);
			});
			return url.slice(url.indexOf(',') + 1);
		};
		return { frames: await base64(w.__frames), mp4: await base64(w.__mp4), receipt: w.__receipt, status: w.__status };
	});
	const frames = Buffer.from(transferred.frames, 'base64');
	const mp4 = Buffer.from(transferred.mp4, 'base64');
	const receipt = JSON.parse(transferred.receipt);
	const mp4Path = join(OUT, 'scene.mp4');
	writeFileSync(mp4Path, mp4);
	writeFileSync(join(OUT, 'captured-frames.mjpeg'), frames);

	const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4Path], { encoding: 'utf8' }));
	const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', mp4Path, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'], { maxBuffer: 32 * 1024 * 1024 });
	const samples = new Float32Array(new Uint8Array(pcm).buffer);
	const tones = {
		at1to2s: { hz440: tone(samples, 440, 1, 2), hz1000: tone(samples, 1000, 1, 2) },
		at3p5to4p5s: { hz440: tone(samples, 440, 3.5, 4.5), hz1000: tone(samples, 1000, 3.5, 4.5) },
		at6to7s: { hz440: tone(samples, 440, 6, 7), hz1000: tone(samples, 1000, 6, 7) },
		samples: samples.length
	};

	const timing = await page.evaluate(() => {
		const { encodes, fetch } = (window as unknown as { __timing: { encodes: [number, number][]; fetch: [number, number] } }).__timing;
		const stat = (values: number[]) => {
			const v = [...values].sort((a, b) => a - b);
			return { median: Math.round(v[v.length >> 1] ?? 0), p95: Math.round(v[Math.floor(v.length * 0.95)] ?? 0), total: Math.round(v.reduce((a, b) => a + b, 0)) };
		};
		const gl = document.createElement('canvas').getContext('webgl2');
		const info = gl?.getExtension('WEBGL_debug_renderer_info');
		return {
			renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unavailable',
			encodes: encodes.length,
			jpegEncodeMs: stat(encodes.map(([asked, done]) => done - asked)),
			renderBetweenMs: stat(encodes.slice(1).map(([asked], i) => asked - encodes[i][1])),
			uploadAndServerMs: Math.round(fetch[1] - fetch[0])
		};
	});

	const result = {
		timing,
		schema: 'scene-export-chrome-playback.v1',
		at: new Date().toISOString(),
		chrome: browser.version(),
		ffmpeg: execFileSync(FFMPEG, ['-version'], { encoding: 'utf8' }).split('\n')[0].trim(),
		status, exportMs, httpStatus: transferred.status,
		digests: { frames: sha(frames), framesBytes: frames.length, mp4: sha(mp4), mp4Bytes: mp4.length },
		serverReceipt: receipt,
		playback, colour, tones,
		streams: probe.streams.map((s: Record<string, unknown>) => ({
			type: s.codec_type, codec: s.codec_name, profile: s.profile, pixFmt: s.pix_fmt, range: s.color_range,
			space: s.color_space, width: s.width, height: s.height, channels: s.channels, sampleRate: s.sample_rate,
			start: s.start_time, duration: s.duration, frames: s.nb_frames
		})),
		blockedRequests: blocked, pageErrors
	};
	// Written before the assertions, so a failing run still leaves its measurements.
	writeFileSync(join(OUT, 'result.json'), JSON.stringify(result, null, 2));

	expect.soft(receipt.inputFramesSha256).toBe(sha(frames));
	expect.soft(receipt.mp4Sha256).toBe(sha(mp4));
	expect.soft(colour.capturedFrames).toBe(FRAMES);
	expect.soft(playback.error).toBeNull();
	expect.soft([playback.width, playback.height]).toEqual([1280, 720]);
	expect.soft(playback.duration).toBeCloseTo(8, 1);
	expect.soft(playback.advancedBy).toBeGreaterThan(0.5);
	expect.soft(playback.decodedFrames).toBeGreaterThan(0);
	[6.5, 1.25, 7.9].forEach((at, i) => expect.soft(playback.seeks[i]).toBeCloseTo(at, 1));
	for (const row of colour.rows) {
		expect.soft(row.meanAbs, `frame ${row.frame} mean absolute difference`).toBeLessThanOrEqual(MAX_MEAN_ABS);
		for (const shift of row.channelShift) expect.soft(Math.abs(shift), `frame ${row.frame} channel shift`).toBeLessThanOrEqual(MAX_CHANNEL_SHIFT);
	}
	// The export maps the mixed audio before the copied video, so pick streams by type, not position.
	const byType = (type: string) => probe.streams.filter((s: { codec_type: string }) => s.codec_type === type);
	expect.soft([byType('video').length, byType('audio').length, probe.streams.length]).toEqual([1, 1, 2]);
	expect.soft(Number(byType('video')[0]?.nb_frames)).toBe(FRAMES);
	expect.soft(Number(byType('audio')[0]?.duration)).toBeCloseTo(8, 1);
	expect.soft(tones.at1to2s.hz440).toBeGreaterThan(0.2);
	expect.soft(tones.at1to2s.hz1000).toBeLessThan(0.02);
	expect.soft(tones.at3p5to4p5s.hz440).toBeGreaterThan(0.2);
	expect.soft(tones.at3p5to4p5s.hz1000).toBeGreaterThan(0.2);
	expect.soft(tones.at6to7s.hz1000).toBeLessThan(0.02);
	expect.soft(pageErrors).toEqual([]);
});
