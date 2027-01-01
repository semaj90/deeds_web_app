// @vitest-environment node
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { crc32, deflateSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({ spawn: undefined as unknown as ReturnType<typeof vi.fn> }));

vi.mock('$lib/server/env.server.js', () => ({ ENV: { PYTHON_PATH: undefined } }));
vi.mock('node:child_process', async (original) => {
	const actual = await original<typeof import('node:child_process')>();
	// Built with the real function as its base, so a mock reset between tests keeps it.
	hoisted.spawn = vi.fn(actual.spawn as never);
	return { ...actual, default: actual, spawn: hoisted.spawn };
});

import { _RELIEF_LIMITS, POST } from './+server.js';

/** 8-bit PNG; `channels` 1 is greyscale, 3 is RGB. */
function png(width: number, height: number, channels: 1 | 3, pixel: (x: number, y: number) => number[]) {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = channels === 1 ? 0 : 2;
	const rows = Buffer.alloc(height * (width * channels + 1));
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * (width * channels + 1) + 1 + x * channels);
	return Buffer.concat([
		Buffer.from('89504e470d0a1a0a', 'hex'),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

function npy(width: number, height: number) {
	const header = `{'descr': '<f4', 'fortran_order': False, 'shape': (${height}, ${width}), }`.padEnd(117) + '\n';
	const prefix = Buffer.from('\x93NUMPY\x01\x00\x00\x00', 'latin1');
	prefix.writeUInt16LE(header.length, 8);
	const data = new Float32Array(width * height).map((_, i) => (i % width) / width / 10);
	return Buffer.concat([prefix, Buffer.from(header, 'latin1'), Buffer.from(data.buffer)]);
}

// Large enough that the depth ramp steps under the jump threshold even at the coarsest level.
const SIZE = 256;
const image = png(SIZE, SIZE, 3, (x, y) => [x, y, 128]);
const mask = png(SIZE, SIZE, 1, (x, y) => [x >= 16 && x < 240 && y >= 16 && y < 240 ? 255 : 0]);
const depth = npy(SIZE, SIZE);
const digest = (data: Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

type Parts = Record<string, Buffer | string | undefined>;

function form(parts: Parts = {}) {
	const body = new FormData();
	for (const [name, value] of Object.entries({ image, mask, depth, ...parts })) {
		if (value === undefined) continue;
		if (typeof value === 'string') body.set(name, value);
		else body.set(name, new Blob([new Uint8Array(value)]), '../../evil name.exe');
	}
	return body;
}

function call(init: RequestInit = { body: form() }, user: unknown = { id: '1' }) {
	const request = new Request('http://localhost/demos/scene-encoder/relief', {
		method: 'POST',
		duplex: 'half',
		...init
	} as RequestInit);
	return POST({ request, locals: { user } } as never) as Promise<Response>;
}

async function expectError(response: Promise<Response>, status: number, code: string) {
	const reply = await response;
	const body = await reply.json();
	expect([reply.status, body.error]).toEqual([status, code]);
	expect(Object.keys(body).sort()).toEqual(['error', 'message']);
}

describe('scene-encoder relief route', () => {
	beforeEach(() => {
		hoisted.spawn.mockClear();
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it('requires a user', async () => {
		await expectError(call({ body: form() }, null), 401, 'RELIEF_UNAUTHENTICATED');
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it('rejects a non-multipart body', async () => {
		await expectError(
			call({ body: '{}', headers: { 'content-type': 'application/json' } }),
			415,
			'RELIEF_CONTENT_TYPE'
		);
	});

	it('rejects missing, unknown and malformed fields', async () => {
		await expectError(call({ body: form({ depth: undefined }) }), 400, 'RELIEF_INVALID_FIELDS');
		await expectError(call({ body: form({ extra: 'x' }) }), 400, 'RELIEF_INVALID_FIELDS');
		await expectError(call({ body: form({ invertDepth: 'yes' }) }), 400, 'RELIEF_INVALID_FIELDS');
		const twice = form();
		twice.append('mask', new Blob([new Uint8Array(mask)]), 'm.png');
		await expectError(call({ body: twice }), 400, 'RELIEF_INVALID_FIELDS');
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it('rejects content that is not PNG, JPEG or (depth only) NPY', async () => {
		await expectError(call({ body: form({ image: Buffer.from('GIF89a, not allowed') }) }), 415, 'RELIEF_UNSUPPORTED_TYPE');
		await expectError(call({ body: form({ mask: depth }) }), 415, 'RELIEF_UNSUPPORTED_TYPE');
		await expectError(call({ body: form({ depth: depth.subarray(0, depth.length - 4) }) }), 415, 'RELIEF_UNSUPPORTED_TYPE');
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it('caps pixel dimensions from the header and requires the mask size to match', async () => {
		const huge = Buffer.from(image);
		huge.writeUInt32BE(100_000, 16);
		await expectError(call({ body: form({ image: huge }) }), 413, 'RELIEF_DIMENSIONS');
		await expectError(call({ body: form({ depth: npy(4096, 2) }) }), 413, 'RELIEF_DIMENSIONS');
		await expectError(
			call({ body: form({ mask: png(32, 32, 1, () => [255]) }) }),
			400,
			'RELIEF_SIZE_MISMATCH'
		);
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it.each([
		['one part over its own cap', 'mask', _RELIEF_LIMITS.fileBytes.mask],
		['a body over the total cap', 'depth', _RELIEF_LIMITS.bodyBytes]
	])('stops reading %s when no length is declared', async (_label, field, cap) => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(
					Buffer.from(`--b\r\nContent-Disposition: form-data; name="${field}"; filename="x"\r\n\r\n`)
				);
			},
			pull(controller) {
				sent += chunk.length;
				controller.enqueue(chunk);
			},
			cancel() {
				cancelled = true;
			}
		});
		await expectError(
			call({ body, headers: { 'content-type': 'multipart/form-data; boundary=b' } }),
			413,
			'RELIEF_TOO_LARGE'
		);
		// The stream never ends on its own, so it was cut at the cap.
		expect(cancelled).toBe(true);
		expect(sent).toBeLessThan(cap + 4 * chunk.length);
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it('generates four GLB variants from synthetic inputs with the real producer', async () => {
		const response = await call({ body: form({ invertDepth: 'true' }) });
		expect(response.status).toBe(200);
		const reply = await response.formData();
		const meta = JSON.parse(reply.get('meta') as string);
		expect(meta.inputSha256).toEqual({ rgb: digest(image), mask: digest(mask), depth: digest(depth) });
		expect(meta.invertDepth).toBe(true);
		expect(meta.sourceSize).toEqual([SIZE, SIZE]);
		expect(meta.variants.map((v: { name: string }) => v.name)).toEqual(['source', 'near', 'mid', 'far']);
		for (const variant of meta.variants) {
			expect(variant).not.toHaveProperty('glbPath');
			expect(variant.triangles).toBeGreaterThan(0);
			const glb = Buffer.from(await (reply.get(`glb.${variant.name}`) as File).arrayBuffer());
			expect(glb.toString('latin1', 0, 4)).toBe('glTF');
			expect(digest(glb)).toBe(variant.glbSha256);
		}
		const [command, args, options] = hoisted.spawn.mock.calls[0];
		expect(options.shell).toBe(false);
		expect(command).toBeTypeOf('string');
		expect(args.join(' ')).not.toContain('evil');
	}, 60_000);

	it('back-projects through a camera and reports it', async () => {
		const camera = '[200,200,128,128]';
		const response = await call({ body: form({ camera, depthUnit: '10' }) });
		expect(response.status).toBe(200);
		const meta = JSON.parse(String((await response.formData()).get('meta')));
		expect([meta.camera, meta.depthUnit]).toEqual([[200, 200, 128, 128], 10]);
	}, 60_000);

	it.each([
		['text that is not JSON', { camera: 'fx=1' }],
		['a zero focal length', { camera: '[0,200,128,128]' }],
		['a centre outside the image', { camera: '[200,200,999,128]' }],
		['inverted camera depth', { camera: '[200,200,128,128]', invertDepth: 'true' }],
		['a depth unit with no camera', { depthUnit: '0.001' }]
	])('refuses %s before running Python', async (_label, parts) => {
		await expectError(call({ body: form(parts) }), 400, 'RELIEF_INVALID_FIELDS');
		expect(hoisted.spawn).not.toHaveBeenCalled();
	});

	it('reports an empty mask without leaking temp paths', async () => {
		await expectError(call({ body: form({ mask: png(SIZE, SIZE, 1, () => [0]) }) }), 422, 'RELIEF_MASK_EMPTY');
	}, 60_000);

	it('kills a producer that runs too long, then frees the slot', async () => {
		const child = Object.assign(new EventEmitter(), {
			stderr: new EventEmitter(),
			kill: vi.fn(() => queueMicrotask(() => child.emit('close', null)))
		});
		hoisted.spawn.mockImplementationOnce(() => child);
		const normal = _RELIEF_LIMITS.timeoutMs;
		_RELIEF_LIMITS.timeoutMs = 25;
		try {
			const slow = call();
			await vi.waitFor(() => expect(hoisted.spawn).toHaveBeenCalled(), { interval: 1 });
			await expectError(call(), 429, 'RELIEF_BUSY');
			await expectError(slow, 504, 'RELIEF_TIMEOUT');
			expect(child.kill).toHaveBeenCalledWith('SIGKILL');
		} finally {
			_RELIEF_LIMITS.timeoutMs = normal;
		}
		await expectError(call({ body: form({ extra: 'x' }) }), 400, 'RELIEF_INVALID_FIELDS');
	});
});
