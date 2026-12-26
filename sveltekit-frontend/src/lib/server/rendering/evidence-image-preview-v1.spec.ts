// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
	buildEvidenceImagePreviewV1,
	readEvidenceImagePreviewV1,
	storeEvidenceImagePreviewV1
} from './evidence-image-preview-v1.js';

const identity = { evidenceId: '00000000-0000-4000-8000-000000000001', sourceRevision: 'rev-1' };
const image = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#421719' } }).png().toBuffer();

describe('evidence image preview', () => {
	it('fits the longest side to 128 px and returns a PNG', async () => {
		const { manifest, artifact } = await buildEvidenceImagePreviewV1({ ...identity, bytes: await image(400, 200) });
		expect([manifest.width, manifest.height]).toEqual([128, 64]);
		const meta = await sharp(artifact).metadata();
		expect([meta.format, meta.width, meta.height]).toEqual(['png', 128, 64]);
		expect(manifest.byteLength).toBe(artifact.byteLength);
		expect(manifest.canonical).toBe(false);
	});

	it('does not enlarge a small image and repeats byte for byte', async () => {
		const bytes = await image(32, 16);
		const first = await buildEvidenceImagePreviewV1({ ...identity, bytes });
		const second = await buildEvidenceImagePreviewV1({ ...identity, bytes });
		expect([first.manifest.width, first.manifest.height]).toEqual([32, 16]);
		expect(second.manifest).toEqual(first.manifest);
	});

	it.each(['jpeg', 'png', 'webp', 'tiff'] as const)('accepts %s input and fits it to 128 px', async (format) => {
		const bytes = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#884422' } }).toFormat(format).toBuffer();
		const { manifest, artifact } = await buildEvidenceImagePreviewV1({
			evidenceId: '6b2749f6-03d8-42b7-a4e0-93983c62cc1d', sourceRevision: `sha256:${'a'.repeat(64)}`, bytes
		});
		expect([manifest.width, manifest.height]).toEqual([128, 64]);
		expect((await sharp(artifact).metadata()).format).toBe('png');
	});

	it('fails on input that is not an image', async () => {
		await expect(buildEvidenceImagePreviewV1({ ...identity, bytes: new Uint8Array([1, 2, 3]) })).rejects.toThrow();
	});

	it('stores the artifact and manifest beside the original, and reports a failed write', async () => {
		const keys: string[] = [];
		const bytes = await image(200, 200);
		const stored = await storeEvidenceImagePreviewV1({
			...identity, bytes, originalObjectKey: 'case/a.png', put: async ({ objectKey }) => void keys.push(objectKey)
		});
		expect(stored.status).toBe('STORED');
		expect(keys).toEqual(['case/a.png.preview128.png', 'case/a.png.preview128.png.json']);
		const failed = await storeEvidenceImagePreviewV1({
			...identity, bytes, originalObjectKey: 'case/a.png', put: async () => { throw new Error('down'); }
		});
		expect(failed.status).toBe('UNAVAILABLE');
	});

	it('reads back only for the same evidence, source bytes and artifact digest', async () => {
		const objects = new Map<string, Uint8Array>();
		const bytes = await image(200, 100);
		await storeEvidenceImagePreviewV1({
			...identity, bytes, originalObjectKey: 'case/a.png', put: async (o) => void objects.set(o.objectKey, o.bytes)
		});
		const manifest = JSON.parse(Buffer.from(objects.get('case/a.png.preview128.png.json')!).toString('utf8'));
		const get = async (key: string) => objects.get(key)!;
		const read = (sourceRevision: string, evidenceId = identity.evidenceId) =>
			readEvidenceImagePreviewV1({ evidenceId, sourceRevision, originalObjectKey: 'case/a.png', get });
		expect(await read(manifest.sourceSha256)).not.toBeNull();
		expect(await read(`sha256:${'0'.repeat(64)}`)).toBeNull();
		expect(await read(manifest.sourceSha256, '00000000-0000-4000-8000-000000000002')).toBeNull();
		objects.set('case/a.png.preview128.png', new Uint8Array([1]));
		expect(await read(manifest.sourceSha256)).toBeNull();
	});
});
