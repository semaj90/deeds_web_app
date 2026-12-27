import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, normalize, posix, resolve, sep, win32 } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Match the existing durable video-analysis ceiling so the API never queues a source the worker rejects.
export const LOCAL_VIDEO_VAULT_MAX_BYTES_V1 = 2 * 1024 * 1024 * 1024;
export const LOCAL_VIDEO_VAULT_MIN_FREE_BYTES_V1 = 2 * 1024 * 1024 * 1024;

export interface LocalVideoVaultObjectV1 {
	uri: string;
	path: string;
	sha256: string;
	byteLength: number;
	fileName: string;
}

export function validateLocalVideoVaultRootV1(root: string, platform = process.platform): string {
	const value = root.trim();
	if (!value || !(platform === 'win32' ? win32.isAbsolute(value) : posix.isAbsolute(value))) throw new Error('VIDEO_VAULT_ROOT_MUST_BE_ABSOLUTE');
	const normalized = platform === 'win32' ? win32.resolve(value) : posix.resolve(value);
	const drive = normalized.slice(0, 2).toUpperCase();
	const isDDrive = platform === 'win32' ? drive === 'D:' : normalized.replaceAll('\\', '/').toLowerCase().startsWith('/mnt/d/');
	if (!isDDrive) throw new Error('VIDEO_VAULT_ROOT_MUST_BE_ON_D_DRIVE');
	return normalized;
}

export function getLocalVideoVaultRootV1(): string {
	const configured = process.env.ATLAS_VIDEO_VAULT_ROOT?.trim();
	if (!configured) throw new Error('ATLAS_VIDEO_VAULT_ROOT_REQUIRED');
	return validateLocalVideoVaultRootV1(configured);
}

async function hashFileV1(path: string): Promise<string> {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
	return hash.digest('hex');
}

function safeExtension(fileName: string): string {
	const candidate = extname(fileName).toLowerCase();
	return /^\.[a-z0-9]{1,10}$/.test(candidate) ? candidate : '.bin';
}

export async function writeLocalVideoVaultStreamV1(input: {
	root: string;
	stream: Readable;
	fileName: string;
	contentLength?: number;
	minimumFreeBytes?: number;
	maximumBytes?: number;
}): Promise<LocalVideoVaultObjectV1> {
	const root = resolve(input.root);
	const maximumBytes = input.maximumBytes ?? LOCAL_VIDEO_VAULT_MAX_BYTES_V1;
	const minimumFreeBytes = input.minimumFreeBytes ?? LOCAL_VIDEO_VAULT_MIN_FREE_BYTES_V1;
	if (input.contentLength !== undefined && (!Number.isSafeInteger(input.contentLength) || input.contentLength <= 0 || input.contentLength > maximumBytes)) {
		throw new Error('VIDEO_VAULT_CONTENT_LENGTH_INVALID');
	}
	await mkdir(root, { recursive: true });
	const filesystem = await statfs(root);
	const availableBytes = Number(filesystem.bavail) * Number(filesystem.bsize);
	if (!Number.isSafeInteger(availableBytes) || availableBytes - minimumFreeBytes <= 0 ||
		(input.contentLength !== undefined && input.contentLength > availableBytes - minimumFreeBytes)) {
		throw new Error('VIDEO_VAULT_CAPACITY_PREFLIGHT_FAILED');
	}

	const tempPath = join(root, `.upload-${randomUUID()}.partial`);
	const hash = createHash('sha256');
	let byteLength = 0;
	const limiter = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			byteLength += chunk.byteLength;
			if (byteLength > maximumBytes || byteLength > availableBytes - minimumFreeBytes) {
				callback(new Error('VIDEO_VAULT_STREAM_LIMIT_EXCEEDED'));
				return;
			}
			hash.update(chunk);
			callback(null, chunk);
		},
	});

	try {
		await pipeline(input.stream, limiter, createWriteStream(tempPath, { flags: 'wx' }));
		if (byteLength === 0 || (input.contentLength !== undefined && byteLength !== input.contentLength)) {
			throw new Error('VIDEO_VAULT_STREAM_LENGTH_MISMATCH');
		}
		const sha256 = hash.digest('hex');
		const relative = join('objects', sha256.slice(0, 2), sha256.slice(2, 4), `${sha256}${safeExtension(input.fileName)}`);
		const objectPath = resolve(root, relative);
		if (!objectPath.startsWith(`${root}${sep}`)) throw new Error('VIDEO_VAULT_PATH_ESCAPE');
		await mkdir(dirname(objectPath), { recursive: true });
		try {
			await rename(tempPath, objectPath);
		} catch (error) {
			const existing = await stat(objectPath).catch(() => null);
			if (!existing || existing.size !== byteLength || await hashFileV1(objectPath) !== sha256) throw error;
			await rm(tempPath, { force: true });
		}
		const readback = await stat(objectPath);
		if (readback.size !== byteLength || await hashFileV1(objectPath) !== sha256) throw new Error('VIDEO_VAULT_READBACK_CHECKSUM_MISMATCH');
		return {
			uri: `atlas-video-vault://sha256/${sha256}`,
			path: objectPath,
			sha256,
			byteLength,
			fileName: normalize(input.fileName).split(/[\\/]/).at(-1) || 'video.bin',
		};
	} catch (error) {
		await rm(tempPath, { force: true }).catch(() => undefined);
		throw error;
	}
}

export async function resolveLocalVideoVaultObjectV1(root: string, uri: string): Promise<string> {
	const match = /^atlas-video-vault:\/\/sha256\/([a-f0-9]{64})$/.exec(uri);
	if (!match) throw new Error('VIDEO_VAULT_URI_INVALID');
	const sha256 = match[1]!;
	const base = resolve(root);
	const candidates = await import('node:fs/promises').then(({ readdir }) => readdir(join(base, 'objects', sha256.slice(0, 2), sha256.slice(2, 4))));
	const name = candidates.find((candidate) => candidate.startsWith(sha256));
	if (!name) throw new Error('VIDEO_VAULT_OBJECT_NOT_FOUND');
	const path = resolve(base, 'objects', sha256.slice(0, 2), sha256.slice(2, 4), name);
	if (!path.startsWith(`${base}${sep}`)) throw new Error('VIDEO_VAULT_PATH_ESCAPE');
	return path;
}
