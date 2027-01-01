// @vitest-environment node
/**
 * Real (unmocked) export proof: synthetic JPEG frames -> encodeSceneFramesV1 (h264_nvenc)
 * -> muxSceneAudioV1 (two audio tracks), and the same request through the real POST handler.
 * Needs FFmpeg/ffprobe and an NVENC-capable GPU. Writes MP4s and a receipt to
 * <repo>/.tmp/review/scene-export-proof-2026-12-31/. Nothing is mocked.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSceneExportFormV1, type SceneAudioTrackV1 } from '$lib/reconstruction/scene-audio-track-v1.js';
import {
	buildSceneVideoReceiptV1,
	encodeSceneFramesV1,
	mp4VideoFrameCountV1,
	muxSceneAudioV1,
	verifySceneAudioV1
} from './scene-video-export-v1.js';

const FFMPEG = process.env.FFMPEG_PATH || 'C:/Users/james/.stacher/ffmpeg.exe';
const FFPROBE = join(dirname(FFMPEG), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
const RUNNABLE = existsSync(FFMPEG) && existsSync(FFPROBE);
const FPS = 30;
const SR = 48000;
const OUT = fileURLToPath(new URL('../../../../../.tmp/review/scene-export-proof-2026-12-31/', import.meta.url));
const ROUTE_PATH = '../../../routes/(app)/demos/scene-encoder/export/+server.js';

type Window = [number, number];
type CaseSpec = {
	durationMs: number;
	tones: { ref: string; hz: number; clipMs: number; offsetMs: number }[];
	windows: { solo440: Window; overlap: Window; solo1000: Window; silence: Window };
};

const CASES: CaseSpec[] = [
	{
		durationMs: 8000,
		tones: [
			{ ref: 'tone-440hz', hz: 440, clipMs: 3000, offsetMs: 0 },
			{ ref: 'tone-1000hz', hz: 1000, clipMs: 3000, offsetMs: 2000 }
		],
		windows: { solo440: [0.5, 1.0], overlap: [2.5, 3.0], solo1000: [3.5, 4.5], silence: [6.0, 7.5] }
	},
	{
		durationMs: 20000,
		tones: [
			{ ref: 'tone-440hz', hz: 440, clipMs: 6000, offsetMs: 0 },
			{ ref: 'tone-1000hz', hz: 1000, clipMs: 6000, offsetMs: 4000 }
		],
		windows: { solo440: [1.0, 1.5], overlap: [4.5, 5.0], solo1000: [7.5, 8.5], silence: [11.0, 12.0] }
	}
];

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { maxBuffer: 512 * 1024 * 1024 });
const commandLine = (cmd: string, args: string[]) => [cmd, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');

function probe(path: string) {
	const args = ['-v', 'error', '-count_frames', '-show_format', '-show_streams', '-of', 'json', path];
	return {
		command: commandLine(FFPROBE, args),
		json: JSON.parse(run(FFPROBE, args).toString()) as {
			format: { duration: string; size: string };
			streams: Record<string, any>[];
		}
	};
}

/** Mono float PCM at 48 kHz from the MP4's own audio stream. */
function decodePcm(path: string): Float32Array {
	const buf = run(FFMPEG, ['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1']);
	return new Float32Array(new Uint8Array(buf).buffer);
}

/** Goertzel magnitude of one frequency over a window; a pure sine of amplitude A gives about A. */
function toneMagnitude(pcm: Float32Array, [from, to]: Window, hz: number): number {
	const a = Math.floor(from * SR);
	const b = Math.floor(to * SR);
	const coeff = 2 * Math.cos((2 * Math.PI * hz) / SR);
	let s1 = 0;
	let s2 = 0;
	for (let i = a; i < b; i++) {
		const s = pcm[i] + coeff * s1 - s2;
		s2 = s1;
		s1 = s;
	}
	const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
	return (Math.sqrt(Math.max(power, 0)) * 2) / (b - a);
}

const records: Record<string, unknown>[] = [];
let frameDir = '';
let inputs: Record<number, { frames: Uint8Array; audioFiles: Buffer[] }> = {};
let routePost: ((arg: any) => Promise<Response>) | undefined;

function makeInputs(spec: CaseSpec) {
	const seconds = spec.durationMs / 1000;
	// Real FFmpeg testsrc2 frames, MJPEG concatenated, as the browser would upload.
	const frames = new Uint8Array(
		run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=${FPS}`, '-t', String(seconds),
			'-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1'])
	);
	const audioFiles = spec.tones.map((tone) => {
		const path = join(frameDir, `${tone.ref}-${spec.durationMs}.wav`);
		run(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i',
			`sine=frequency=${tone.hz}:duration=${tone.clipMs / 1000}:sample_rate=${SR}`, path]);
		return readBuffer(path);
	});
	return { frames, audioFiles };
}

function readBuffer(path: string): Buffer {
	return readFileSync(path);
}

function tracksFor(spec: CaseSpec): SceneAudioTrackV1[] {
	return spec.tones.map((tone, i) => ({
		ref: tone.ref,
		sha256: `sha256:${sha256(inputs[spec.durationMs].audioFiles[i])}`,
		inMs: 0,
		outMs: tone.clipMs,
		offsetMs: tone.offsetMs,
		gain: 0.5,
		fadeInMs: 50,
		fadeOutMs: 50
	}));
}

/** Every check that the MP4 must pass. Returns the measured values for the receipt. */
function verifyMp4(path: string, spec: CaseSpec) {
	const expectedFrames = (spec.durationMs * FPS) / 1000;
	const expectedSeconds = spec.durationMs / 1000;
	const p = probe(path);
	const video = p.json.streams.find((s) => s.codec_type === 'video')!;
	const audio = p.json.streams.filter((s) => s.codec_type === 'audio');
	const frameTolerance = 1 / FPS;

	expect(mp4VideoFrameCountV1(readBuffer(path))).toBe(expectedFrames);
	expect(Number(video.nb_read_frames)).toBe(expectedFrames);
	expect(video.width).toBe(640);
	expect(video.height).toBe(360);
	expect(video.avg_frame_rate).toBe(`${FPS}/1`);
	expect(Math.abs(Number(video.duration) - expectedSeconds)).toBeLessThanOrEqual(frameTolerance);
	expect(Math.abs(Number(p.json.format.duration) - expectedSeconds)).toBeLessThanOrEqual(frameTolerance);
	expect(audio).toHaveLength(1);
	expect(audio[0].codec_name).toBe('aac');
	expect(Math.abs(Number(audio[0].duration) - expectedSeconds)).toBeLessThanOrEqual(0.1);

	const pcm = decodePcm(path);
	const { windows } = spec;
	const m = {
		solo440_at440: toneMagnitude(pcm, windows.solo440, 440),
		solo440_at1000: toneMagnitude(pcm, windows.solo440, 1000),
		overlap_at440: toneMagnitude(pcm, windows.overlap, 440),
		overlap_at1000: toneMagnitude(pcm, windows.overlap, 1000),
		solo1000_at440: toneMagnitude(pcm, windows.solo1000, 440),
		solo1000_at1000: toneMagnitude(pcm, windows.solo1000, 1000),
		silence_at440: toneMagnitude(pcm, windows.silence, 440),
		silence_at1000: toneMagnitude(pcm, windows.silence, 1000)
	};
	expect(m.solo440_at440).toBeGreaterThan(0.02);
	expect(m.solo440_at1000).toBeLessThan(0.1 * m.solo440_at440);
	expect(m.solo1000_at1000).toBeGreaterThan(0.02);
	expect(m.solo1000_at440).toBeLessThan(0.1 * m.solo1000_at1000);
	// Both tracks audible in the overlap, at about the level each has on its own.
	expect(m.overlap_at440).toBeGreaterThan(0.5 * m.solo440_at440);
	expect(m.overlap_at1000).toBeGreaterThan(0.5 * m.solo1000_at1000);
	expect(m.silence_at440).toBeLessThan(0.005);
	expect(m.silence_at1000).toBeLessThan(0.005);

	return {
		ffprobe: {
			command: p.command,
			format: { duration: p.json.format.duration, size: p.json.format.size },
			video: {
				codec: video.codec_name, width: video.width, height: video.height,
				avg_frame_rate: video.avg_frame_rate, r_frame_rate: video.r_frame_rate,
				nb_read_frames: video.nb_read_frames, duration: video.duration, pixFmt: video.pix_fmt
			},
			audio: {
				count: audio.length, codec: audio[0].codec_name, channels: audio[0].channels,
				sample_rate: audio[0].sample_rate, duration: audio[0].duration
			}
		},
		expectedFrames,
		expectedSeconds,
		pcmSamples: pcm.length,
		goertzelMagnitudes: m
	};
}

beforeAll(async () => {
	if (!RUNNABLE) return;
	mkdirSync(OUT, { recursive: true });
	frameDir = mkdtempSync(join(tmpdir(), 'scene-export-proof-'));
	process.env.FFMPEG_PATH ??= FFMPEG;
	// The route reads ENV.FFMPEG_PATH; loaded here so it sees the value above.
	const mod = await import(/* @vite-ignore */ ROUTE_PATH);
	routePost = mod.POST;
}, 60_000);

afterAll(() => {
	if (frameDir) rmSync(frameDir, { recursive: true, force: true });
	writeFileSync(join(OUT, 'receipt.json'), JSON.stringify({
		schema: 'scene-export-proof-receipt.v1',
		generatedAt: new Date().toISOString(),
		scope: {
			synthetic: true,
			browser: 'not exercised (frames are FFmpeg testsrc2 MJPEG, not browser renders)',
			caddy: 'not exercised',
			database: 'not used',
			encoder: 'h264_nvenc via encodeSceneFramesV1 (no CPU fallback in the lib)',
			gradePath: 'not exercised (no colour grade in these runs)'
		},
		ffmpeg: FFMPEG,
		ffprobe: FFPROBE,
		cases: records
	}, null, 2));
});

describe.skipIf(!RUNNABLE)('real scene export: 8 s and 20 s with two audio tracks', () => {
	for (const spec of CASES) {
		it(`direct functions produce a ${spec.durationMs / 1000} s MP4 with two audible tracks`, async () => {
			const record: Record<string, unknown> = { durationMs: spec.durationMs, path: 'direct', status: 'FAIL' };
			records.push(record);
			inputs[spec.durationMs] = makeInputs(spec);
			const { frames, audioFiles } = inputs[spec.durationMs];
			const tracks = tracksFor(spec);
			const audio = verifySceneAudioV1(tracks, audioFiles);
			const expectedFrames = (spec.durationMs * FPS) / 1000;
			const started = Date.now();

			const video = await encodeSceneFramesV1({
				frames, fps: FPS, ffmpegPath: FFMPEG, durationMs: spec.durationMs, expectedFrames
			});
			const encodeMs = Date.now() - started;
			const muxed = await muxSceneAudioV1({ video, fps: FPS, audio, ffmpegPath: FFMPEG });
			const out = join(OUT, `scene-${spec.durationMs / 1000}s-direct.mp4`);
			writeFileSync(out, muxed);

			const verified = verifyMp4(out, spec);
			const receipt = buildSceneVideoReceiptV1({
				frames, video: muxed, fps: FPS, audio, serverEncodeMs: encodeMs
			});
			Object.assign(record, {
				status: 'PASS',
				file: out,
				sha256: sha256(muxed),
				bytes: muxed.length,
				commands: {
					frames: commandLine(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=${FPS}`, '-t', String(spec.durationMs / 1000), '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1']),
					encode: 'encodeSceneFramesV1 -> ffmpeg -f image2pipe -c:v mjpeg -framerate 30 -i pipe:0 -vf drawtext(label) -c:v h264_nvenc -pix_fmt yuv420p -movflags +faststart (src lib)',
					mux: 'muxSceneAudioV1 -> ffmpeg -i video.mp4 -protocol_whitelist file -f <fmt> -i audio-N ... -filter_complex (buildSceneAudioFilterArgsV1) -map 0:v:0 -c:v copy -c:a aac -movflags +faststart (src lib)'
				},
				tracks,
				receiptFromLib: { frameCount: receipt.frameCount, mp4Sha256: receipt.mp4Sha256, audio: receipt.audio.map((t) => ({ ref: t.ref, format: t.format, bytes: t.bytes })) },
				encodeMs,
				...verified
			});
		}, 300_000);

		it(`POST handler returns the same ${spec.durationMs / 1000} s export with a matching receipt`, async () => {
			const record: Record<string, unknown> = { durationMs: spec.durationMs, path: 'route', status: 'FAIL' };
			records.push(record);
			if (!inputs[spec.durationMs]) inputs[spec.durationMs] = makeInputs(spec);
			const { frames, audioFiles } = inputs[spec.durationMs];
			const tracks = tracksFor(spec);
			const form = buildSceneExportFormV1(
				new Blob([frames], { type: 'image/jpeg' }),
				tracks,
				audioFiles.map((b) => new Blob([new Uint8Array(b)], { type: 'audio/wav' }))
			);
			const request = new Request(
				`http://localhost/demos/scene-encoder/export?durationMs=${spec.durationMs}&fps=${FPS}`,
				{ method: 'POST', body: form }
			);
			expect(routePost).toBeTypeOf('function');
			const response = await routePost!({ request, locals: { user: { id: '1' } }, url: new URL(request.url) });
			expect(response.status).toBe(200);
			const routeMp4 = Buffer.from(await response.arrayBuffer());
			const out = join(OUT, `scene-${spec.durationMs / 1000}s-route.mp4`);
			writeFileSync(out, routeMp4);
			const header = response.headers.get('X-Scene-Export-Receipt');
			const receipt = JSON.parse(header!);
			const verified = verifyMp4(out, spec);
			expect(receipt.frameCount).toBe(verified.expectedFrames);
			expect(receipt.mp4Sha256).toBe(`sha256:${sha256(routeMp4)}`);
			expect(receipt.audio).toHaveLength(2);
			Object.assign(record, {
				status: 'PASS',
				file: out,
				sha256: sha256(routeMp4),
				bytes: routeMp4.length,
				receiptHeader: receipt,
				...verified
			});
		}, 300_000);
	}
});
