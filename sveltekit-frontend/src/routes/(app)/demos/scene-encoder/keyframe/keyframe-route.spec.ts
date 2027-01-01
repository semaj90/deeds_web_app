// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spawn = vi.hoisted(() => vi.fn());
// No Python or GPU: every child process is a fake emitter.
vi.mock('node:child_process', () => ({ spawn, default: { spawn } }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: { PYTHON_PATH: 'python-not-run' } }));

import { POST } from './+server';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function fakeChild() {
	return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
}

async function call({ bytes = PNG, box, length, user = { id: '1' } as unknown }: {
	bytes?: number[];
	box?: string;
	length?: number;
	user?: unknown;
} = {}) {
	const form = new FormData();
	form.set('image', new File([new Uint8Array(bytes)], 'frame.png'));
	if (box !== undefined) form.set('box', box);
	const encoded = new Response(form);
	const body = await encoded.arrayBuffer();
	const request = new Request('http://test/demos/scene-encoder/keyframe', {
		method: 'POST',
		body,
		headers: {
			'content-type': encoded.headers.get('content-type')!,
			'content-length': String(length ?? body.byteLength)
		}
	});
	return POST({ request, locals: { user } } as unknown as Parameters<typeof POST>[0]);
}

describe('POST /demos/scene-encoder/keyframe refusals', () => {
	beforeEach(() => spawn.mockReset());

	it('refuses an unauthenticated request', async () => {
		expect((await call({ user: null })).status).toBe(401);
		expect(spawn).not.toHaveBeenCalled();
	});

	it('refuses a file that is not PNG or JPEG, whatever its name', async () => {
		expect((await call({ bytes: [0x47, 0x49, 0x46, 0x38] })).status).toBe(415);
		expect(spawn).not.toHaveBeenCalled();
	});

	it('refuses an oversize upload', async () => {
		expect((await call({ length: 16 * 1024 * 1024 + 4097 })).status).toBe(413);
		expect(spawn).not.toHaveBeenCalled();
	});

	it.each(['[0.5,0.5,0.4,0.9]', '[0,0,2,1]', '[0,0,1]', 'not json'])('refuses the box %s', async (box) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		expect((await call({ box })).status).toBe(400);
		expect(spawn).not.toHaveBeenCalled();
	});

	it('answers 429 while a job runs, then accepts the next one', async () => {
		const child = fakeChild();
		spawn.mockReturnValueOnce(child);
		const first = call();
		await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));

		expect((await call()).status).toBe(429);
		expect(spawn).toHaveBeenCalledTimes(1);

		child.stdout.emit('data', JSON.stringify({ width: 4, height: 4, detections: [] }));
		child.emit('close', 0);
		expect((await first).status).toBe(200);
		expect((await call({ user: { id: '1' }, bytes: [0] })).status).toBe(415);
	});
});
