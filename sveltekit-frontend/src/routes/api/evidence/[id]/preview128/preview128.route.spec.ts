// @vitest-environment node
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEvidenceImagePreviewV1 } from '$lib/server/rendering/evidence-image-preview-v1.js';

const mocks = vi.hoisted(() => ({ rows: [] as unknown[], getFile: vi.fn() }));
vi.mock('$lib/server/db/client', () => {
	const node: Record<string, unknown> = {};
	for (const name of ['select', 'from', 'leftJoin', 'where']) node[name] = () => node;
	node.limit = async () => mocks.rows;
	return { db: node };
});
vi.mock('$lib/server/env.server.js', () => ({ ENV: { SEAWEED_EVIDENCE_BUCKET: 'legal-evidence' } }));
vi.mock('$lib/server/storage/seaweed.js', () => ({ getFileFromSeaweed: (...args: unknown[]) => mocks.getFile(...args) }));

import { GET } from './+server.js';

const evidenceId = '6b2749f6-03d8-42b7-a4e0-93983c62cc1d';
const call = (id = evidenceId, user: { id: string } | null = { id: '7' }) => GET({ params: { id }, locals: { user } } as never);

describe('evidence 128 px preview route', () => {
	let objects: Map<string, Buffer>;
	beforeEach(async () => {
		const original = await sharp({ create: { width: 300, height: 150, channels: 3, background: '#225588' } }).png().toBuffer();
		const hash = `sha256:${createHash('sha256').update(original).digest('hex')}`;
		const { manifest, artifact } = await buildEvidenceImagePreviewV1({ evidenceId, sourceRevision: hash, bytes: original });
		objects = new Map([
			['a/photo.png.preview128.png', Buffer.from(artifact)],
			['a/photo.png.preview128.png.json', Buffer.from(JSON.stringify(manifest))]
		]);
		mocks.rows = [{ hash, fileUrl: 'seaweed://legal-evidence/a/photo.png' }];
		mocks.getFile.mockReset().mockImplementation(async ({ objectKey }: { objectKey: string }) => {
			const bytes = objects.get(objectKey);
			if (!bytes) throw new Error('NoSuchKey');
			return bytes;
		});
	});

	it('serves the stored preview for an authorized user', async () => {
		const response = await call();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width).toBe(128);
	});

	it('finds the preview of an upload recorded with a bare object key', async () => {
		const [row] = mocks.rows as { hash: string }[];
		mocks.rows = [{ hash: row.hash, fileUrl: 'evidence/7/photo.png' }];
		for (const [key, bytes] of [...objects]) objects.set(key.replace('a/', 'evidence/7/'), bytes);
		expect((await call()).status).toBe(200);
	});

	it('reads no object for a signed-out user, a bad ID or evidence outside the user scope', async () => {
		expect((await call(evidenceId, null)).status).toBe(401);
		expect((await call('not-a-uuid')).status).toBe(400);
		mocks.rows = [];
		expect((await call()).status).toBe(404);
		expect(mocks.getFile).not.toHaveBeenCalled();
	});

	it('returns 404 when the source changed, the bytes changed or no preview exists', async () => {
		const [row] = mocks.rows as { hash: string; fileUrl: string }[];
		mocks.rows = [{ ...row, hash: `sha256:${'f'.repeat(64)}` }];
		expect((await call()).status).toBe(404);
		mocks.rows = [row];
		objects.set('a/photo.png.preview128.png', Buffer.from('changed'));
		expect((await call()).status).toBe(404);
		objects.clear();
		expect((await call()).status).toBe(404);
	});
});
