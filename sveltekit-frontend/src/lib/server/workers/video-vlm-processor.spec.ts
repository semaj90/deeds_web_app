// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client', () => ({ db: {} }));
vi.mock('$lib/server/ollama.js', () => ({ bifrostChat: vi.fn(), VLM_MODELS: [] }));
vi.mock('$lib/server/config/llama-server.js', () => ({ getLlamaServerUrl: () => '' }));
vi.mock('$lib/server/llm/runtime-contract.js', () => ({ LLM_MODEL_ID: 'test' }));

import { parseFrameRate, parseVideoMetadataFromFfprobe, VideoVLMProcessor } from './video-vlm-processor.js';

const ffprobeJson = (video: Record<string, unknown>, format: Record<string, unknown> = {}) =>
	JSON.stringify({
		streams: [{ codec_type: 'audio', codec_name: 'opus' }, { codec_type: 'video', codec_name: 'av1', width: 1920, height: 1080, ...video }],
		format: { duration: '614.800000', bit_rate: '2500000', ...format }
	});

describe('ffprobe video metadata readback', () => {
	it('keeps r_frame_rate when it is a valid fraction', () => {
		const m = parseVideoMetadataFromFfprobe(ffprobeJson({ r_frame_rate: '30000/1001', avg_frame_rate: '30000/1001' }));
		expect(m.fps).toBeCloseTo(29.97, 2);
		expect(m).toMatchObject({ width: 1920, height: 1080, codec: 'av1', bitrate: 2500000 });
	});

	it('falls back to avg_frame_rate when r_frame_rate is 0/0 (AV1 without a base rate)', () => {
		const m = parseVideoMetadataFromFfprobe(ffprobeJson({ r_frame_rate: '0/0', avg_frame_rate: '25/1' }));
		expect(m.fps).toBe(25);
	});

	it('returns fps 0 when both rates are unknown', () => {
		expect(parseVideoMetadataFromFfprobe(ffprobeJson({ r_frame_rate: '0/0', avg_frame_rate: '0/0' })).fps).toBe(0);
	});

	it('reads duration from the container format (614.8 s sample)', () => {
		const m = parseVideoMetadataFromFfprobe(ffprobeJson({ r_frame_rate: '0/0', avg_frame_rate: '0/0' }));
		expect(m.duration).toBeCloseTo(614.8, 3);
	});

	it('defaults duration and bitrate to 0 when format omits them', () => {
		const json = JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'h264' }], format: {} });
		expect(parseVideoMetadataFromFfprobe(json)).toMatchObject({ duration: 0, bitrate: 0, fps: 0, codec: 'h264' });
	});

	it('throws when there is no video stream or the JSON is malformed', () => {
		expect(() => parseVideoMetadataFromFfprobe(JSON.stringify({ streams: [{ codec_type: 'audio' }], format: {} }))).toThrow(/No video stream/);
		expect(() => parseVideoMetadataFromFfprobe('{not json')).toThrow();
	});
});

describe('video metadata probe', () => {
	it('reads frame-rate fractions without evaluating them', () => {
		expect(parseFrameRate('30/1')).toBe(30);
		expect(parseFrameRate('30000/1001')).toBeCloseTo(29.97, 2);
		for (const bad of ['0/0', '1/0', undefined, 'process.exit(1)']) expect(parseFrameRate(bad)).toBe(0);
	});

	it('uses FFPROBE_PATH and rejects when the binary is missing', async () => {
		vi.stubEnv('FFPROBE_PATH', 'missing-ffprobe-for-test');
		const probe = (new VideoVLMProcessor() as unknown as { extractVideoMetadata(path: string): Promise<unknown> }).extractVideoMetadata('x.mp4');
		await expect(probe).rejects.toThrow(/missing-ffprobe-for-test/);
		vi.unstubAllEnvs();
	});
});
