// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { buildDepthArtifactManifestV1, readCurrentDepthSha256V1 } from './depth-artifact-manifest-v1.js';

const valid = {
	evidenceId: '6b2749f6-03d8-42b7-a4e0-93983c62cc1d',
	sourceRevision: `sha256:${'a'.repeat(64)}`,
	width: 640,
	height: 480,
	depthSha256: 'b'.repeat(64),
};

describe('depth artifact manifest v1', () => {
	it('binds evidence, source, frame, dimensions and depth digest', () => {
		expect(buildDepthArtifactManifestV1({ ...valid, modelRevision: 'rev-1', modelRevisionStatus: 'VERIFIED' })).toMatchObject({
			evidenceId: valid.evidenceId, sourceRevision: valid.sourceRevision, frame: { kind: 'whole_image' },
			width: 640, height: 480, depthSha256: valid.depthSha256, modelRevision: 'rev-1', modelRevisionStatus: 'VERIFIED',
		});
	});

	it('never upgrades a missing or unverified model revision', () => {
		expect(buildDepthArtifactManifestV1({ ...valid, modelRevisionStatus: 'VERIFIED' })?.modelRevisionStatus).toBe('UNRECORDED');
		expect(buildDepthArtifactManifestV1({ ...valid, modelRevision: 'rev-1' })?.modelRevisionStatus).toBe('UNVERIFIED');
	});

	it.each([
		['evidence id', { evidenceId: 'nope' }],
		['source revision', { sourceRevision: 'a'.repeat(64) }],
		['width', { width: 0 }],
		['height', { height: '480' }],
		['depth digest', { depthSha256: `sha256:${'b'.repeat(64)}` }],
		['model revision', { modelRevision: 7 }],
	])('rejects an invalid %s', (_name, change) => {
		expect(buildDepthArtifactManifestV1({ ...valid, ...change })).toBeNull();
	});

	it('returns the current digest only when the stored value is a SHA-256', async () => {
		const execute = vi.fn()
			.mockResolvedValueOnce({ rows: [{ depth_sha256: 'b'.repeat(64) }] })
			.mockResolvedValueOnce({ rows: [{ depth_sha256: 'bad' }] })
			.mockResolvedValueOnce({ rows: [] });
		expect(await readCurrentDepthSha256V1({ execute }, valid.evidenceId, valid.sourceRevision)).toBe(`sha256:${'b'.repeat(64)}`);
		expect(await readCurrentDepthSha256V1({ execute }, valid.evidenceId, valid.sourceRevision)).toBeNull();
		expect(await readCurrentDepthSha256V1({ execute }, valid.evidenceId, valid.sourceRevision)).toBeNull();
	});
});
