// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createJob = vi.fn();
vi.mock('$lib/server/video-library/coding-video-jobs-v1.js', () => ({
	codingVideoPathsV1: () => ({ library: process.env.ATLAS_VIDEO_LIBRARY_ROOT }),
	createCodingVideoJobV1: (input: unknown) => createJob(input),
}));

const { POST } = await import('./+server');
let library: string;

beforeEach(async () => {
	library = await mkdtemp(join(tmpdir(), 'video-upload-'));
	process.env.ATLAS_VIDEO_LIBRARY_ROOT = library;
	createJob.mockReset();
	createJob.mockResolvedValue({ id: 'job-1', videoSha256: 'sha256:x' });
});

afterEach(async () => {
	delete process.env.ATLAS_VIDEO_LIBRARY_ROOT;
	await rm(library, { recursive: true, force: true });
});

function post(body: BodyInit, headers: Record<string, string>, user: unknown = { id: '1' }) {
	const request = new Request('http://localhost/api/video-library/upload', {
		method: 'POST',
		headers: { 'content-type': 'application/octet-stream', ...headers },
		body,
		duplex: 'half',
	} as RequestInit);
	return POST({ request, locals: { user } } as unknown as Parameters<typeof POST>[0]);
}

describe('POST /api/video-library/upload', () => {
	it('refuses a signed-out caller and writes nothing', async () => {
		const response = await post('x', { 'x-video-file-name': 'a.webm', 'content-length': '1' }, null);
		expect(response.status).toBe(401);
		expect(await readdir(library)).toEqual([]);
	});

	it('refuses a file that is not a video, and one over the cap', async () => {
		expect((await post('x', { 'x-video-file-name': 'a.exe', 'content-length': '1' })).status).toBe(400);
		const huge = String(2 * 1024 ** 3 + 1);
		expect((await post('x', { 'x-video-file-name': 'a.webm', 'content-length': huge })).status).toBe(413);
		expect(createJob).not.toHaveBeenCalled();
	});

	it('refuses a body shorter than its stated length', async () => {
		const response = await post('abc', { 'x-video-file-name': 'a.webm', 'content-length': '10' });
		expect(response.status).toBe(400);
		expect(createJob).not.toHaveBeenCalled();
	});

	it('streams 100 MB to disk without holding it in memory', async () => {
		const chunk = 64 * 1024;
		const chunks = 1600;
		const expected = createHash('sha256');
		const used = () => {
			const memory = process.memoryUsage();
			return memory.heapUsed + memory.arrayBuffers;
		};
		const before = used();
		let peak = before;
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent === chunks) return controller.close();
				const data = new Uint8Array(chunk).fill(sent % 251);
				expected.update(data);
				sent += 1;
				if (sent % 16 === 0) peak = Math.max(peak, used());
				controller.enqueue(data);
			},
		});

		const response = await post(body, {
			'x-video-file-name': encodeURIComponent('Long lesson.webm'),
			'x-video-ocr': 'true',
			'content-length': String(chunk * chunks),
		});

		expect(response.status).toBe(202);
		const stored = createJob.mock.calls[0]![0] as { stagedPath: string; videoSha256: string; ocr: boolean };
		expect(stored.videoSha256).toBe(`sha256:${expected.digest('hex')}`);
		expect(stored.ocr).toBe(true);
		expect((await stat(stored.stagedPath)).size).toBe(chunk * chunks);
		const growthMiB = (peak - before) / 1024 ** 2;
		console.log(`peak memory growth while uploading 100 MiB: ${growthMiB.toFixed(1)} MiB`);
		expect(growthMiB).toBeLessThan(80);
	}, 60_000);
});
