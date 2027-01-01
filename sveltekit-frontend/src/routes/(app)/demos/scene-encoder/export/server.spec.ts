// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { encode, receipt, FFMPEG } = vi.hoisted(() => ({
	encode: vi.fn(),
	receipt: vi.fn(),
	FFMPEG: process.env.FFMPEG_PATH || 'C:/Users/james/.stacher/ffmpeg.exe'
}));

vi.mock('$lib/server/env.server.js', () => ({ ENV: { FFMPEG_PATH: FFMPEG } }));
vi.mock('$lib/server/reconstruction/scene-video-export-v1.js', async (original) => ({
	...(await original<object>()),
	encodeSceneFramesV1: encode,
	buildSceneVideoReceiptV1: receipt
}));

import { buildSceneExportFormV1, type SceneAudioTrackV1 } from '$lib/reconstruction/scene-audio-track-v1.js';
import { SCENE_VIDEO_MAX_BYTES_V1 } from '$lib/server/reconstruction/scene-video-export-v1.js';
import { POST } from './+server.js';

const HASH = 'b'.repeat(64);

function call(options: { body?: BodyInit; headers?: Record<string, string>; user?: unknown; query?: string } = {}) {
	const url = new URL('http://localhost/demos/scene-encoder/export' + (options.query ?? ''));
	const request = new Request(url, {
		method: 'POST',
		headers: { 'content-type': 'application/octet-stream', ...options.headers },
		body: options.body ?? new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
		duplex: 'half'
	} as RequestInit);
	const user = 'user' in options ? options.user : { id: '1' };
	return POST({ request, url, locals: { user } } as never) as Promise<Response>;
}

describe('scene-encoder export route', () => {
	beforeEach(() => {
		encode.mockReset().mockResolvedValue(Buffer.from('mp4'));
		receipt.mockReset().mockReturnValue({ schema: 'scene-video-export-receipt.v1' });
	});

	it('returns the receipt in a response header', async () => {
		const response = await call({ headers: { 'x-scene-manifest-sha256': HASH } });
		expect(response.status).toBe(200);
		expect(JSON.parse(response.headers.get('x-scene-export-receipt')!)).toEqual({ schema: 'scene-video-export-receipt.v1' });
		expect(receipt.mock.calls[0][0].clientManifestSha256).toBe(HASH);
		expect(receipt.mock.calls[0][0].frames).toBe(encode.mock.calls[0][0].frames);
	});

	it('takes a duration beside the colour grade', async () => {
		expect((await call({ query: '?durationMs=20000' })).status).toBe(200);
		expect(encode.mock.calls[0]![0]).toMatchObject({ durationMs: 20000, grade: undefined });
		await call({ query: '?durationMs=12000&saturation=1&brightness=0&contrast=1' });
		expect(encode.mock.calls[1]![0]).toMatchObject({ durationMs: 12000, grade: { saturation: 1 } });
		await expect(call({ query: '?durationMs=60000' })).rejects.toMatchObject({ status: 400 });
	});

	it('takes a frame rate of 15, 24 or 30', async () => {
		await call({ query: '?fps=24' });
		expect(encode.mock.calls[0]![0]).toMatchObject({ fps: 24, grade: undefined });
		expect(receipt.mock.calls[0]![0].fps).toBe(24);
		await call();
		expect(encode.mock.calls[1]![0].fps).toBe(30);
		await expect(call({ query: '?fps=60' })).rejects.toMatchObject({ status: 400 });
	});

	it('requires a user', async () => {
		await expect(call({ user: null })).rejects.toMatchObject({ status: 401 });
		expect(encode).not.toHaveBeenCalled();
	});

	it('rejects a malformed manifest hash', async () => {
		await expect(call({ headers: { 'x-scene-manifest-sha256': 'nope' } })).rejects.toMatchObject({ status: 400 });
		expect(encode).not.toHaveBeenCalled();
	});

	it('rejects a streamed body over the cap that declares no length', async () => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent <= SCENE_VIDEO_MAX_BYTES_V1) {
					sent += chunk.length;
					controller.enqueue(chunk);
				} else controller.close();
			}
		});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const response = await call({ body });
		expect(response.status).toBe(413);
		expect(encode).not.toHaveBeenCalled();
	});
});

describe('scene-encoder export route abort', () => {
	beforeEach(() => {
		encode.mockReset();
		receipt.mockReset().mockReturnValue({ schema: 'scene-video-export-receipt.v1' });
	});

	it('passes the request signal to the encoder and answers 499 when the client aborts', async () => {
		// The encoder stands in for a running FFmpeg: it rejects as soon as its signal aborts.
		encode.mockImplementation(
			({ signal }: { signal: AbortSignal }) =>
				new Promise((_, reject) =>
					signal.addEventListener('abort', () => reject(new Error('SCENE_VIDEO_ABORTED: the request was cancelled')))
				)
		);
		const controller = new AbortController();
		const url = new URL('http://localhost/demos/scene-encoder/export');
		const request = new Request(url, {
			method: 'POST',
			headers: { 'content-type': 'application/octet-stream' },
			body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
			signal: controller.signal,
			duplex: 'half'
		} as RequestInit);
		vi.spyOn(console, 'error').mockImplementation(() => {});

		const pending = POST({ request, url, locals: { user: { id: '1' } } } as never) as Promise<Response>;
		await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(1));
		const passed = encode.mock.calls[0][0].signal as AbortSignal;
		expect(passed.aborted).toBe(false);

		controller.abort();
		const response = await pending;
		expect(passed.aborted).toBe(true);
		expect(response.status).toBe(499);
		expect(await response.json()).toEqual({ error: 'SCENE_VIDEO_ABORTED' });
		expect(receipt).not.toHaveBeenCalled();
	});
});

describe.skipIf(!existsSync(FFMPEG))('scene-encoder export route with audio', () => {
	const sha = (data: Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;
	const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
	const track = (data: Uint8Array, change: Partial<SceneAudioTrackV1> = {}): SceneAudioTrackV1 => ({
		ref: 'tône.wav', sha256: sha(data), inMs: 0, outMs: 500, offsetMs: 0, gain: 1, fadeInMs: 0, fadeOutMs: 0, ...change
	});

	/** Builds the request the page would send. */
	async function send(tracks: SceneAudioTrackV1[], files: Uint8Array<ArrayBuffer>[]) {
		const form = buildSceneExportFormV1(new Blob([jpeg]), tracks, files.map((f) => new Blob([f])));
		const encoded = new Response(form);
		return call({ headers: { 'content-type': encoded.headers.get('content-type')! }, body: await encoded.arrayBuffer() });
	}

	function fixtures(run: (video: Buffer, tone: Buffer<ArrayBuffer>) => Promise<void>) {
		return async () => {
			const dir = mkdtempSync(join(tmpdir(), 'scene-route-spec-'));
			try {
				const video = join(dir, 'v.mp4');
				const tone = join(dir, 't.wav');
				execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x32:r=30:d=2', '-c:v', 'mpeg4', video]);
				execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', tone]);
				await run(readFileSync(video), readFileSync(tone) as Buffer<ArrayBuffer>);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		};
	}

	beforeEach(async () => {
		const real = await vi.importActual<typeof import('$lib/server/reconstruction/scene-video-export-v1.js')>(
			'$lib/server/reconstruction/scene-video-export-v1.js'
		);
		encode.mockReset();
		receipt.mockReset().mockImplementation(real.buildSceneVideoReceiptV1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it('muxes two tracks and records them in the receipt', fixtures(async (video, tone) => {
		encode.mockResolvedValue(video);
		const response = await send([track(tone), track(tone, { offsetMs: 1000 })], [tone, tone]);
		expect(response.status).toBe(200);
		const header = JSON.parse(response.headers.get('x-scene-export-receipt')!);
		expect(header.frameCount).toBe(60);
		expect(header.audio).toHaveLength(2);
		expect(header.audio[0]).toMatchObject({ ref: 'tône.wav', sha256: sha(tone), format: 'wav', bytes: tone.length });
		const mp4 = Buffer.from(await response.arrayBuffer());
		expect(header.mp4Sha256).toBe(sha(mp4));
		expect(mp4.includes('mp4a')).toBe(true);
	}));

	it('refuses a wrong digest, a playlist and bytes that are not audio data', fixtures(async (video, tone) => {
		encode.mockResolvedValue(video);
		expect((await send([track(tone, { sha256: `sha256:${'0'.repeat(64)}` })], [tone])).status).toBe(400);
		const playlist = new Uint8Array(Buffer.from('#EXTM3U\nfile:///etc/passwd\n'));
		expect((await send([track(playlist)], [playlist])).status).toBe(415);
		expect(encode).not.toHaveBeenCalled();
		const broken = new Uint8Array(Buffer.from('RIFF0000WAVEnot really audio'));
		expect((await send([track(broken)], [broken])).status).toBe(422);
	}));
});
