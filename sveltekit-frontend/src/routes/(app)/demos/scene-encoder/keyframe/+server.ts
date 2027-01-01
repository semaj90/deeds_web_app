import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { ENV } from '$lib/server/env.server.js';
import type { RequestHandler } from './$types';

const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

const boxSchema = z
	.tuple([z.number(), z.number(), z.number(), z.number()])
	.refine(([x0, y0, x1, y1]) => x0 >= 0 && y0 >= 0 && x1 <= 1 && y1 <= 1 && x0 < x1 && y0 < y1);

const detectionsSchema = z.object({
	width: z.number().int().positive(),
	height: z.number().int().positive(),
	detections: z.array(
		z.object({ classLabel: z.string(), detectionConfidence: z.number(), bboxXYXY: z.array(z.number()).length(4) })
	)
});

function run(args: string[], signal: AbortSignal): Promise<string> {
	const root = [path.resolve('python'), path.resolve('..', 'python')].find((dir) =>
		existsSync(path.join(dir, 'atlas_keyframe_relief_inputs_v1.py'))
	);
	if (!root) return Promise.reject(new Error('helper not installed'));
	const [command, ...prefix] = ENV.PYTHON_PATH
		? [ENV.PYTHON_PATH]
		: process.platform === 'win32'
			? ['py', '-3.13']
			: ['python3'];
	return new Promise((resolve, reject) => {
		const child = spawn(command, [...prefix, 'atlas_keyframe_relief_inputs_v1.py', ...args], {
			cwd: root,
			shell: false,
			windowsHide: true,
			signal,
			timeout: 320_000,
			env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
		});
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (chunk) => (stdout = (stdout + chunk).slice(-200_000)));
		child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4000)));
		child.on('error', reject);
		child.on('close', (code) => (code === 0 ? resolve(stdout) : reject(new Error(`exit ${code}: ${stderr}`))));
	});
}

// One model job at a time: the GPU is shared.
let busy = false;

/**
 * Multipart `image`, and optionally `box` (JSON [x0,y0,x1,y1] in 0..1).
 * Without a box: JSON detections. With one: multipart `mask` (PNG) and `depth` (NPY) for ./relief.
 * Nothing is stored.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const fail = (status: number, message: string) => json({ message }, { status });
	if (!locals.user) return fail(401, 'Sign in to read a keyframe');
	if (Number(request.headers.get('content-length') ?? MAX_IMAGE_BYTES * 2) > MAX_IMAGE_BYTES + 4096) {
		return fail(413, 'The image is over 16 MiB');
	}
	if (busy) return fail(429, 'Another keyframe is being processed');
	busy = true;
	let dir: string | undefined;
	try {
		const form = await request.formData().catch(() => null);
		const image = form?.get('image');
		if (!(image instanceof File)) return fail(400, 'Send an image file');
		const bytes = Buffer.from(await image.arrayBuffer());
		const kind = bytes.toString('hex', 0, 4) === '89504e47' ? 'png' : bytes.toString('hex', 0, 3) === 'ffd8ff' ? 'jpg' : null;
		if (!kind) return fail(415, 'The image must be a PNG or JPEG');

		const rawBox = form?.get('box');
		let box: z.infer<typeof boxSchema> | null = null;
		if (typeof rawBox === 'string') {
			let value: unknown = null;
			try {
				value = JSON.parse(rawBox);
			} catch {
				// Not JSON: the schema refuses null below.
			}
			const parsed = boxSchema.safeParse(value);
			if (!parsed.success) return fail(400, 'The box must be [x0,y0,x1,y1] in 0..1');
			box = parsed.data;
		}

		dir = await mkdtemp(path.join(tmpdir(), 'scene-keyframe-'));
		const file = path.join(dir, `keyframe.${kind}`);
		await writeFile(file, bytes);
		if (!box) return json(detectionsSchema.parse(JSON.parse(await run(['detect', file], request.signal))));

		await run(['segment', file, box.join(','), dir], request.signal);
		const reply = new FormData();
		reply.set('mask', new Blob([new Uint8Array(await readFile(path.join(dir, 'mask.png')))], { type: 'image/png' }), 'mask.png');
		reply.set('depth', new Blob([new Uint8Array(await readFile(path.join(dir, 'depth.npy')))]), 'depth.npy');
		return new Response(reply, { headers: { 'Cache-Control': 'no-store' } });
	} catch (cause) {
		console.error('[scene-encoder/keyframe]', cause);
		return fail(500, 'Keyframe processing failed');
	} finally {
		if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
		busy = false;
	}
};
