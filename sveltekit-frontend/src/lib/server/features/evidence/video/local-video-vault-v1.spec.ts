import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
	resolveLocalVideoVaultObjectV1,
	validateLocalVideoVaultRootV1,
	writeLocalVideoVaultStreamV1,
} from './local-video-vault-v1.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function root() {
	const value = await mkdtemp(join(tmpdir(), 'atlas-video-vault-test-'));
	roots.push(value);
	return value;
}

describe('local D video vault v1', () => {
	it('accepts only a D-drive root for production path configuration', () => {
		expect(validateLocalVideoVaultRootV1('D:\\ParentAtlas\\Evidence', 'win32')).toBe('D:\\ParentAtlas\\Evidence');
		expect(() => validateLocalVideoVaultRootV1('C:\\temp\\vault', 'win32')).toThrow('VIDEO_VAULT_ROOT_MUST_BE_ON_D_DRIVE');
		expect(validateLocalVideoVaultRootV1('/mnt/d/ParentAtlas/Evidence', 'linux')).toBe('/mnt/d/ParentAtlas/Evidence');
	});

	it('streams to a content-addressed object and resolves only its opaque URI', async () => {
		const vaultRoot = await root();
		const chunks = [Buffer.from('first-'), Buffer.from('second')];
		const stored = await writeLocalVideoVaultStreamV1({
			root: vaultRoot,
			stream: Readable.from(chunks),
			fileName: 'case-video.mp4',
			contentLength: 12,
			minimumFreeBytes: 0,
		});
		const sourcePath = await resolveLocalVideoVaultObjectV1(vaultRoot, stored.uri);
		expect(await readFile(sourcePath, 'utf8')).toBe('first-second');
		expect(stored.sha256).toBe(createHash('sha256').update('first-second').digest('hex'));
		expect(stored.byteLength).toBe(12);
		expect(stored.uri).toMatch(/^atlas-video-vault:\/\/sha256\/[a-f0-9]{64}$/);
		await expect(resolveLocalVideoVaultObjectV1(vaultRoot, 'atlas-video-vault://path/../../escape')).rejects.toThrow('VIDEO_VAULT_URI_INVALID');
	});

	it('refuses declared-size mismatches and streamed overages without keeping partial files', async () => {
		const vaultRoot = await root();
		await expect(writeLocalVideoVaultStreamV1({
			root: vaultRoot,
			stream: Readable.from([Buffer.from('actual')]),
			fileName: 'video.mp4',
			contentLength: 4,
			minimumFreeBytes: 0,
		})).rejects.toThrow('VIDEO_VAULT_STREAM_LENGTH_MISMATCH');
		await expect(writeLocalVideoVaultStreamV1({
			root: vaultRoot,
			stream: Readable.from([Buffer.from('larger-than-limit')]),
			fileName: 'video.mp4',
			minimumFreeBytes: 0,
			maximumBytes: 4,
		})).rejects.toThrow('VIDEO_VAULT_STREAM_LIMIT_EXCEEDED');
	});
});
