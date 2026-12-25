// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client', () => ({ db: {} }));
vi.mock('$lib/server/ollama.js', () => ({ bifrostChat: vi.fn(), VLM_MODELS: [] }));
vi.mock('$lib/server/config/llama-server.js', () => ({ getLlamaServerUrl: () => '' }));
vi.mock('$lib/server/llm/runtime-contract.js', () => ({ LLM_MODEL_ID: 'test' }));

import { parseFrameRate, VideoVLMProcessor } from './video-vlm-processor.js';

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
