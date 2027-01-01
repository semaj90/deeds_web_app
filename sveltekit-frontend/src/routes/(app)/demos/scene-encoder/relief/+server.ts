import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { ENV } from '$lib/server/env.server.js';
import type { RequestHandler } from './$types';

const MIB = 1024 * 1024;

/** Underscore prefix: SvelteKit allows such exports from a route; the spec reads them. */
export const _RELIEF_LIMITS = {
	fileBytes: { image: 16 * MIB, mask: 8 * MIB, depth: 20 * MIB },
	bodyBytes: 40 * MIB,
	maxSide: 2048,
	maxPixels: 2048 * 1024,
	timeoutMs: 180_000,
	maxConcurrent: 1
};

const PART_HEADER_BYTES = 2048;
const VARIANT_NAMES = ['source', 'near', 'mid', 'far'] as const;

class ReliefError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string
	) {
		super(message);
	}
}

const fail = (status: number, code: string, message: string) => new ReliefError(status, code, message);
const sha256 = (data: Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

/**
 * Reads a multipart body while enforcing the total cap and the cap of each part as bytes arrive.
 * No multipart streaming parser is a dependency here, so parts are delimited by scanning for the
 * boundary; the buffered, bounded body is then parsed by `Response.formData()`.
 */
async function readCappedMultipart(request: Request): Promise<FormData> {
	const contentType = request.headers.get('content-type') ?? '';
	const boundary = /^multipart\/form-data\s*;.*?boundary=(?:"([^"]{1,200})"|([^\s;]{1,200}))/i.exec(contentType);
	if (!boundary) throw fail(415, 'RELIEF_CONTENT_TYPE', 'Expected multipart/form-data');
	const { bodyBytes, fileBytes } = _RELIEF_LIMITS;
	const tooLarge = () => fail(413, 'RELIEF_TOO_LARGE', 'Upload is over the size limit');
	if (Number(request.headers.get('content-length') ?? 0) > bodyBytes) throw tooLarge();
	if (!request.body) throw fail(400, 'RELIEF_MALFORMED', 'Empty body');

	const fieldCaps: Record<string, number> = { ...fileBytes, invertDepth: 8, camera: 128, depthUnit: 32 };
	const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
	let buffer = Buffer.allocUnsafe(64 * 1024);
	let length = 0;
	let partStart = 0;
	let searchFrom = 0;
	let partCap = PART_HEADER_BYTES;
	let headerRead = false;
	let delimiters = 0;

	const reader = request.body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (length + value.byteLength > bodyBytes) throw tooLarge();
			if (length + value.byteLength > buffer.length) {
				const grown = Buffer.allocUnsafe(Math.max(buffer.length * 2, length + value.byteLength));
				buffer.copy(grown, 0, 0, length);
				buffer = grown;
			}
			buffer.set(value, length);
			length += value.byteLength;

			const seen = buffer.subarray(0, length);
			for (;;) {
				const found = seen.indexOf(delimiter, searchFrom);
				const end = found === -1 ? length : found;
				if (!headerRead && delimiters > 0) {
					const headerEnd = seen.indexOf('\r\n\r\n', partStart);
					if (headerEnd !== -1 && headerEnd < end) {
						const header = seen.toString('latin1', partStart, headerEnd);
						const name = /;\s*name="([^"]*)"/i.exec(header)?.[1];
						if (!name || !Object.hasOwn(fieldCaps, name))
							throw fail(400, 'RELIEF_INVALID_FIELDS', 'Unknown form field');
						partCap = headerEnd + 4 - partStart + fieldCaps[name];
						headerRead = true;
					}
				}
				// Slack: the CRLF before a delimiter, plus a delimiter that has only partly arrived.
				if (end - partStart > partCap + delimiter.length + 2) throw tooLarge();
				if (found === -1) {
					searchFrom = Math.max(partStart, length - delimiter.length + 1);
					break;
				}
				partStart = searchFrom = found + delimiter.length;
				partCap = PART_HEADER_BYTES;
				headerRead = false;
				// Six fields plus the closing delimiter.
				if (++delimiters > 7) throw fail(400, 'RELIEF_INVALID_FIELDS', 'Too many form parts');
			}
		}
	} catch (cause) {
		await reader.cancel().catch(() => {});
		throw cause;
	}

	try {
		return await new Response(new Uint8Array(buffer.subarray(0, length)), {
			headers: { 'content-type': contentType }
		}).formData();
	} catch {
		throw fail(400, 'RELIEF_MALFORMED', 'The multipart body could not be parsed');
	}
}

const fieldsSchema = z
	.object({
		image: z.instanceof(File),
		mask: z.instanceof(File),
		depth: z.instanceof(File),
		invertDepth: z.enum(['true', 'false']).default('false'),
		/** JSON `[fx, fy, cx, cy]` in image pixels: depth is then distance along the camera axis. */
		camera: z.string().optional(),
		depthUnit: z.coerce.number().positive().max(1000).optional()
	})
	.strict();

type Kind = 'png' | 'jpg' | 'npy';
type Sniffed = { kind: Kind; width: number; height: number };

function sniffPng(data: Buffer): Sniffed | null {
	if (data.length < 33 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
	if (data.toString('latin1', 12, 16) !== 'IHDR') return null;
	return { kind: 'png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function sniffJpeg(data: Buffer): Sniffed | null {
	if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return null;
	for (let i = 2; i + 9 < data.length; ) {
		if (data[i] !== 0xff) return null;
		const marker = data[i + 1];
		if (marker === 0xff) {
			i += 1;
			continue;
		}
		// Start-of-frame markers, excluding DHT (C4), JPG (C8) and DAC (CC).
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
			return { kind: 'jpg', height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
		if (marker === 0xd9 || marker === 0xda) return null;
		i += 2 + data.readUInt16BE(i + 2);
	}
	return null;
}

function sniffNpy(data: Buffer): Sniffed | null {
	if (data.length < 12 || data.toString('latin1', 0, 6) !== '\x93NUMPY') return null;
	const major = data[6];
	if (major < 1 || major > 3) return null;
	const offset = major === 1 ? 10 : 12;
	const headerLength = major === 1 ? data.readUInt16LE(8) : data.readUInt32LE(8);
	if (headerLength > 4096 || offset + headerLength > data.length) return null;
	const header = data.toString('latin1', offset, offset + headerLength);
	const match =
		/^\{'descr': '(?:\|[ui]1|<[ui][248]|<f[248])', 'fortran_order': (?:True|False), 'shape': \((\d{1,9}), (\d{1,9})\), \}\s*$/.exec(
			header
		);
	if (!match) return null;
	const itemBytes = Number(/'descr': '..(\d)/.exec(header)![1]);
	const [height, width] = [Number(match[1]), Number(match[2])];
	if (data.length !== offset + headerLength + width * height * itemBytes) return null;
	return { kind: 'npy', width, height };
}

function sniff(data: Buffer, field: 'image' | 'mask' | 'depth'): Sniffed {
	if (data.length > _RELIEF_LIMITS.fileBytes[field])
		throw fail(413, 'RELIEF_TOO_LARGE', `The ${field} file is over the size limit`);
	const found = sniffPng(data) ?? sniffJpeg(data) ?? (field === 'depth' ? sniffNpy(data) : null);
	if (!found)
		throw fail(
			415,
			'RELIEF_UNSUPPORTED_TYPE',
			field === 'depth' ? 'Depth must be a PNG, JPEG or 2-D NPY file' : `The ${field} must be a PNG or JPEG file`
		);
	const { width, height } = found;
	const { maxSide, maxPixels } = _RELIEF_LIMITS;
	if (width < 1 || height < 1 || width > maxSide || height > maxSide || width * height > maxPixels)
		throw fail(413, 'RELIEF_DIMENSIONS', `The ${field} is over ${maxSide} px a side or ${maxPixels} pixels`);
	return found;
}

function pythonRoot(): string {
	for (const root of [path.resolve('python'), path.resolve('..', 'python')])
		if (existsSync(path.join(root, 'atlas_spatial', 'masked_relief_glb_v1.py'))) return root;
	throw fail(503, 'RELIEF_UNAVAILABLE', 'The relief producer is not installed');
}

/** Maps the producer's `ValueError` text to a code; stderr itself holds temp paths and is not returned. */
function rejection(stderr: string): ReliefError {
	if (stderr.includes('mask is empty')) return fail(422, 'RELIEF_MASK_EMPTY', 'The mask selects no pixels');
	if (stderr.includes('has no triangles'))
		return fail(422, 'RELIEF_NO_TRIANGLES', 'The masked area is too small or too broken for every detail level');
	if (stderr.includes('aspect differs'))
		return fail(422, 'RELIEF_DEPTH_ASPECT', 'The depth aspect ratio differs from the mask');
	if (stderr.includes('NaN or infinite'))
		return fail(422, 'RELIEF_DEPTH_NOT_FINITE', 'The depth map has NaN or infinite values');
	return fail(422, 'RELIEF_INPUT_REJECTED', 'The relief producer rejected the inputs');
}

function runProducer(args: string[], signal: AbortSignal): Promise<void> {
	const [command, ...prefix] = ENV.PYTHON_PATH
		? [ENV.PYTHON_PATH]
		: process.platform === 'win32'
			? ['py', '-3.13']
			: ['python3'];
	const cwd = pythonRoot();
	return new Promise((resolve, reject) => {
		const child = spawn(command, [...prefix, '-m', 'atlas_spatial.masked_relief_glb_v1', ...args], {
			cwd,
			shell: false,
			windowsHide: true,
			stdio: ['ignore', 'ignore', 'pipe'],
			env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
		});
		let stderr = '';
		let stopped: ReliefError | null = null;
		child.stderr?.on('data', (chunk: Buffer) => {
			stderr = (stderr + chunk.toString('utf8')).slice(-4000);
		});
		const stop = (reason: ReliefError) => {
			stopped = reason;
			child.kill('SIGKILL');
		};
		const timer = setTimeout(
			() => stop(fail(504, 'RELIEF_TIMEOUT', 'Relief generation took too long')),
			_RELIEF_LIMITS.timeoutMs
		);
		const onAbort = () => stop(fail(499, 'RELIEF_ABORTED', 'The request was cancelled'));
		signal.addEventListener('abort', onAbort, { once: true });
		const settle = (error?: ReliefError) => {
			clearTimeout(timer);
			signal.removeEventListener('abort', onAbort);
			if (error) reject(error);
			else resolve();
		};
		child.on('error', (cause) => {
			console.error('[scene-encoder/relief] spawn failed', cause.message);
			settle(fail(503, 'RELIEF_UNAVAILABLE', 'Python could not be started'));
		});
		child.on('close', (code) => {
			if (stopped) return settle(stopped);
			if (code === 0) return settle();
			console.error('[scene-encoder/relief] producer exit', code, stderr);
			settle(code === 2 ? rejection(stderr) : fail(500, 'RELIEF_FAILED', 'Relief generation failed'));
		});
	});
}

const positive = z.number().finite().positive();
const cameraSchema = z.tuple([positive, positive, z.number().finite().nonnegative(), z.number().finite().nonnegative()]);

function parseCamera(text: string): z.infer<typeof cameraSchema> {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		value = null;
	}
	const parsed = cameraSchema.safeParse(value);
	if (!parsed.success) throw fail(400, 'RELIEF_INVALID_FIELDS', 'camera must be [fx, fy, cx, cy] with fx and fy above 0');
	return parsed.data;
}

const digestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const manifestSchema = z.object({
	schema: z.literal('atlas.masked-relief-glb-variants.v1'),
	inputSha256: z.object({ rgb: digestSchema, mask: digestSchema, depth: digestSchema }),
	sourceSize: z.tuple([count, count]),
	textureBbox: z.tuple([count, count, count, count]),
	depthScale: z.number(),
	jumpThreshold: z.number(),
	invertDepth: z.boolean(),
	camera: cameraSchema.nullable().optional(),
	depthUnit: z.number().nullable().optional(),
	canonicalAuthority: z.literal(false),
	variants: z
		.array(
			// `glbPath` is dropped here: files are read by their fixed names, never by a reported path.
			z.object({
				name: z.enum(VARIANT_NAMES),
				step: count,
				vertices: count,
				triangles: count,
				textureSize: z.tuple([count, count]),
				glbBytes: count,
				glbSha256: digestSchema
			})
		)
		.length(VARIANT_NAMES.length)
});

let running = 0;

/**
 * Body: multipart `image`, `mask`, `depth` files and `invertDepth` ("true"/"false"), plus optional
 * `camera` and `depthUnit` (metres per depth value) for back-projected geometry.
 * Reply: multipart with a `meta` JSON field and one `glb.<variant>` file per variant.
 * Errors are always `{ error, message }`. Nothing is stored; the temp directory is removed.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	let holdsSlot = false;
	let dir: string | undefined;
	try {
		if (!locals.user) throw fail(401, 'RELIEF_UNAUTHENTICATED', 'Sign in to generate a relief');
		if (running >= _RELIEF_LIMITS.maxConcurrent)
			throw fail(429, 'RELIEF_BUSY', 'Another relief is being generated');
		running += 1;
		holdsSlot = true;

		const form = await readCappedMultipart(request);
		if (new Set(form.keys()).size !== [...form.keys()].length)
			throw fail(400, 'RELIEF_INVALID_FIELDS', 'Each form field may appear once');
		const fields = fieldsSchema.safeParse(Object.fromEntries(form));
		if (!fields.success)
			throw fail(400, 'RELIEF_INVALID_FIELDS', 'Send image, mask and depth files, and invertDepth as true or false');

		const [image, mask, depth] = await Promise.all(
			[fields.data.image, fields.data.mask, fields.data.depth].map(async (file) =>
				Buffer.from(await file.arrayBuffer())
			)
		);
		const camera = fields.data.camera === undefined ? null : parseCamera(fields.data.camera);
		if (camera && fields.data.invertDepth === 'true')
			throw fail(400, 'RELIEF_INVALID_FIELDS', 'Invert depth does not apply to camera depth');
		if (!camera && fields.data.depthUnit !== undefined)
			throw fail(400, 'RELIEF_INVALID_FIELDS', 'depthUnit needs a camera');
		const imageInfo = sniff(image, 'image');
		const maskInfo = sniff(mask, 'mask');
		const depthInfo = sniff(depth, 'depth');
		if (imageInfo.width !== maskInfo.width || imageInfo.height !== maskInfo.height)
			throw fail(400, 'RELIEF_SIZE_MISMATCH', 'The mask must have the same pixel size as the image');
		if (camera && (depthInfo.width !== maskInfo.width || depthInfo.height !== maskInfo.height))
			throw fail(400, 'RELIEF_SIZE_MISMATCH', 'Camera depth must have the same pixel size as the image');
		if (camera && (camera[2] > imageInfo.width || camera[3] > imageInfo.height))
			throw fail(400, 'RELIEF_INVALID_FIELDS', 'The camera centre must lie inside the image');

		dir = await mkdtemp(path.join(tmpdir(), 'scene-relief-'));
		// Names come from the sniffed type only; the producer picks its NPY loader by suffix.
		const paths = {
			rgb: path.join(dir, `rgb.${imageInfo.kind}`),
			mask: path.join(dir, `mask.${maskInfo.kind}`),
			depth: path.join(dir, `depth.${depthInfo.kind}`),
			out: path.join(dir, 'out')
		};
		await Promise.all([writeFile(paths.rgb, image), writeFile(paths.mask, mask), writeFile(paths.depth, depth)]);
		const invertDepth = fields.data.invertDepth === 'true';
		await runProducer(
			[
				'--rgb', paths.rgb,
				'--mask', paths.mask,
				'--depth', paths.depth,
				'--out', paths.out,
				...(invertDepth ? ['--invert-depth'] : []),
				...(camera ? ['--camera', ...camera.map(String), '--depth-unit', String(fields.data.depthUnit ?? 1)] : [])
			],
			request.signal
		);

		const invalidOutput = () => fail(500, 'RELIEF_OUTPUT_INVALID', 'The producer output failed verification');
		const manifest = manifestSchema.safeParse(
			JSON.parse(await readFile(path.join(paths.out, 'variants.json'), 'utf8'))
		);
		if (
			!manifest.success ||
			manifest.data.inputSha256.rgb !== sha256(image) ||
			manifest.data.inputSha256.mask !== sha256(mask) ||
			manifest.data.inputSha256.depth !== sha256(depth) ||
			manifest.data.invertDepth !== invertDepth ||
			JSON.stringify(manifest.data.camera ?? null) !== JSON.stringify(camera)
		)
			throw invalidOutput();

		const reply = new FormData();
		reply.set('meta', JSON.stringify(manifest.data));
		for (const variant of manifest.data.variants) {
			const glb = await readFile(path.join(paths.out, `relief-${variant.name}.glb`));
			if (glb.length !== variant.glbBytes || sha256(glb) !== variant.glbSha256) throw invalidOutput();
			reply.set(
				`glb.${variant.name}`,
				new Blob([new Uint8Array(glb)], { type: 'model/gltf-binary' }),
				`relief-${variant.name}.glb`
			);
		}
		return new Response(reply, { headers: { 'Cache-Control': 'no-store' } });
	} catch (cause) {
		if (cause instanceof ReliefError)
			return json({ error: cause.code, message: cause.message }, { status: cause.status });
		console.error('[scene-encoder/relief]', cause);
		return json({ error: 'RELIEF_FAILED', message: 'Relief generation failed' }, { status: 500 });
	} finally {
		if (dir)
			await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((cause) =>
				console.error('[scene-encoder/relief] temp cleanup', cause)
			);
		if (holdsSlot) running -= 1;
	}
};
