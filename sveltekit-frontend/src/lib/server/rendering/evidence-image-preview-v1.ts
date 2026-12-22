/**
 * 128 px PNG preview of an uploaded evidence image, following the video motion tile policy:
 * versioned processing revision, fixed bounds, a manifest bound to the source revision, a SHA-256
 * of the artifact, and failure instead of a fallback.
 *
 * The preview is derived and lossy (128 px, palette PNG). It is never OCR or detector input,
 * and the original bytes are never changed. Storage and upload wiring belong to the caller.
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';

export const EVIDENCE_IMAGE_PREVIEW_SCHEMA_V1 = 'atlas.evidence-image-preview.v1' as const;
export const EVIDENCE_IMAGE_PREVIEW_REVISION_V1 = 'fit128-lanczos3-palette-png-v1' as const;
export const EVIDENCE_IMAGE_PREVIEW_MAX_EDGE_V1 = 128;

const sha256Ref = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const evidenceImagePreviewManifestV1Schema = z
	.object({
		schema: z.literal(EVIDENCE_IMAGE_PREVIEW_SCHEMA_V1),
		processingRevision: z.literal(EVIDENCE_IMAGE_PREVIEW_REVISION_V1),
		evidenceId: z.string().uuid(),
		sourceRevision: z.string().min(1),
		sourceSha256: sha256Ref,
		width: z.number().int().min(1).max(EVIDENCE_IMAGE_PREVIEW_MAX_EDGE_V1),
		height: z.number().int().min(1).max(EVIDENCE_IMAGE_PREVIEW_MAX_EDGE_V1),
		artifactSha256: sha256Ref,
		byteLength: z.number().int().positive(),
		canonical: z.literal(false)
	})
	.strict();

export type EvidenceImagePreviewManifestV1 = z.infer<typeof evidenceImagePreviewManifestV1Schema>;

const sha = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

export async function buildEvidenceImagePreviewV1(input: {
	evidenceId: string;
	sourceRevision: string;
	bytes: Uint8Array;
}): Promise<{ manifest: EvidenceImagePreviewManifestV1; artifact: Uint8Array }> {
	const { data, info } = await sharp(input.bytes, { limitInputPixels: 40_000_000, failOn: 'error' })
		.rotate()
		.resize(EVIDENCE_IMAGE_PREVIEW_MAX_EDGE_V1, EVIDENCE_IMAGE_PREVIEW_MAX_EDGE_V1, {
			fit: 'inside',
			withoutEnlargement: true,
			kernel: 'lanczos3'
		})
		.toColourspace('srgb')
		.png({ palette: true, compressionLevel: 9 })
		.toBuffer({ resolveWithObject: true });
	const artifact = new Uint8Array(data);
	const manifest = evidenceImagePreviewManifestV1Schema.parse({
		schema: EVIDENCE_IMAGE_PREVIEW_SCHEMA_V1,
		processingRevision: EVIDENCE_IMAGE_PREVIEW_REVISION_V1,
		evidenceId: input.evidenceId,
		sourceRevision: input.sourceRevision,
		sourceSha256: sha(input.bytes),
		width: info.width,
		height: info.height,
		artifactSha256: sha(artifact),
		byteLength: artifact.byteLength,
		canonical: false
	});
	return { manifest, artifact };
}

export const evidenceImagePreviewKeyV1 = (originalObjectKey: string) => `${originalObjectKey}.preview128.png`;

/**
 * Returns the stored preview only if its manifest names this evidence and source bytes and the
 * artifact still matches its digest. A missing object throws; a mismatch returns null.
 */
export async function readEvidenceImagePreviewV1(input: {
	evidenceId: string;
	sourceRevision: string;
	originalObjectKey: string;
	get: (objectKey: string, maximumBytes: number) => Promise<Uint8Array>;
}): Promise<Uint8Array | null> {
	const objectKey = evidenceImagePreviewKeyV1(input.originalObjectKey);
	const raw = await input.get(`${objectKey}.json`, 4 * 1024);
	const manifest = evidenceImagePreviewManifestV1Schema.parse(JSON.parse(Buffer.from(raw).toString('utf8')));
	if (manifest.evidenceId !== input.evidenceId || manifest.sourceSha256 !== input.sourceRevision) return null;
	const artifact = await input.get(objectKey, 128 * 1024);
	return sha(artifact) === manifest.artifactSha256 ? artifact : null;
}

type PreviewPut = (object: { objectKey: string; bytes: Buffer; contentType: string }) => Promise<unknown>;

/**
 * Stores the preview and its manifest beside the original. Never throws: a preview is optional,
 * so a failure is reported as UNAVAILABLE and nothing is substituted for it.
 */
export async function storeEvidenceImagePreviewV1(input: {
	evidenceId: string;
	sourceRevision: string;
	bytes: Uint8Array;
	originalObjectKey: string;
	put: PreviewPut;
}): Promise<{ status: 'STORED'; objectKey: string } | { status: 'UNAVAILABLE'; reason: string }> {
	try {
		const { manifest, artifact } = await buildEvidenceImagePreviewV1(input);
		const objectKey = evidenceImagePreviewKeyV1(input.originalObjectKey);
		await input.put({ objectKey, bytes: Buffer.from(artifact), contentType: 'image/png' });
		await input.put({
			objectKey: `${objectKey}.json`,
			bytes: Buffer.from(JSON.stringify(manifest)),
			contentType: 'application/json'
		});
		return { status: 'STORED', objectKey };
	} catch (cause) {
		return { status: 'UNAVAILABLE', reason: cause instanceof Error ? cause.name : 'unknown' };
	}
}
