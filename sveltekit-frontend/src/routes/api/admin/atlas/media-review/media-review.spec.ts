// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { POST } from './+server.js';
import { verifySourceExcerptV1 } from '$lib/server/atlas/execution/topk-evidence-fetch-v1.js';

const caseId = '10000000-0000-4000-8000-000000000001';
const evidenceId = '20000000-0000-4000-8000-000000000002';
const eventId = '30000000-0000-4000-8000-000000000003';
const referenceId = '40000000-0000-4000-8000-000000000004';
const digest = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const imageBytes = new Uint8Array([137, 80, 78, 71]);
const sourceRevision = digest(imageBytes);
const artifactSha256 = `sha256:${'b'.repeat(64)}`;
const analysisRevision = 'analysis-v1';
const scope = { caseId, evidenceId, sourceRevision };
const videoSelection = { ...scope, eventId, lane: 'temporal_observation' };
const imageSelection = { ...scope, lane: 'image_observation' };
const imageReadback = {
	...scope, status: 'CURRENT', analysisRevision,
	storybook: {
		schema: 'atlas.storybook-image-observations.v1', evidenceId, sourceRevision, analysisRevision,
		observationRevision: artifactSha256, coordinateSpace: 'ORIGINAL_IMAGE_PIXELS', width: 64, height: 48,
		detectionCoverage: 'RECORDED', maskCoverage: 'NOT_RUN', unresolvedMaskCount: 0, masks: [],
		detections: [{ kind: 'detection', observationId: artifactSha256, label: 'sign', modelRevision: 'detector-v1',
			ordinal: 0, confidence: 0.9, bbox: [0, 0, 12, 14] }],
	},
};
const timeline = {
	...scope, analysisRevision, processingRevision: 'video-event-fusion-v1',
	schema: 'atlas.video-event-timeline.v1', status: 'PROPOSED', canonicalAuthority: false,
	orderingSemantics: 'SOURCE_TIME_DISPLAY_ONLY_NOT_CAUSAL', bucketWidthMs: 10000, omittedObservationCount: 0,
	events: [{ eventId, startMs: 1000, endMs: 1001, label: 'Frame observation', summary: 'One sample.',
		reviewStatus: 'UNREVIEWED_PROPOSAL', sceneAdmission: 'NOT_ADMITTED',
		sourceReferences: [{ kind: 'frame_ocr', referenceId, frameIndex: 0, timestampMs: 1000, artifactSha256,
			text: 'Sample', modelRevision: 'ocr-v1' }],
	}],
};

function post(body: object, fetch: ReturnType<typeof vi.fn>, role = 'admin') {
	return POST({
		locals: { user: { id: 1, role } },
		request: new Request('http://localhost/api/admin/atlas/media-review', { method: 'POST', body: JSON.stringify(body) }),
		fetch,
	} as never);
}

describe('Taskboard evidence verification', () => {
	it('decodes exact UTF-8 bytes and rejects stale revisions and split characters', () => {
		const bytes = Buffer.from('x é\r\ny');
		expect(verifySourceExcerptV1(bytes, digest(bytes), 2, 4)).toEqual({ text: 'é', spanSha256: digest(bytes.subarray(2, 4)) });
		expect(verifySourceExcerptV1(bytes, digest(bytes), 3, 4)).toEqual({ error: 'SPAN_NOT_UTF8_BOUNDARY' });
		expect(verifySourceExcerptV1(bytes, artifactSha256, 2, 4)).toEqual({ error: 'SOURCE_REVISION_STALE' });
		expect(verifySourceExcerptV1(bytes, digest(bytes), 2, bytes.length + 1)).toEqual({ error: 'SPAN_OUT_OF_RANGE' });
	});

	it('rejects non-admins before calling an evidence owner', async () => {
		const fetch = vi.fn();
		await expect(post(imageSelection, fetch, 'user')).rejects.toMatchObject({ status: 403 });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('checks the current image and hashes the original bytes', async () => {
		const readImage = (bytes: Uint8Array<ArrayBuffer>) => vi.fn()
			.mockResolvedValueOnce(Response.json(imageReadback))
			.mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'image/png' } }));
		const read = readImage(imageBytes);
		const valid = await post(imageSelection, read);
		expect(await valid.json()).toMatchObject({ status: 'VERIFIED', item: { lane: 'image_observation', sourceRevision } });
		expect(read.mock.calls[1][0]).toContain(`caseId=${caseId}`);
		const changed = await post(imageSelection, readImage(new Uint8Array([0])));
		expect(changed.status).toBe(409);
	});

	it('rejects a cross-case image or video before requesting its bytes', async () => {
		const wrongCase = '50000000-0000-4000-8000-000000000005';
		const readImage = vi.fn().mockResolvedValueOnce(Response.json({ ...imageReadback, caseId: wrongCase }));
		const readVideo = vi.fn().mockResolvedValueOnce(Response.json({ success: true, eventTimeline: { ...timeline, caseId: wrongCase } }));
		expect((await post(imageSelection, readImage)).status).toBe(409);
		expect((await post(videoSelection, readVideo)).status).toBe(409);
		expect(readImage).toHaveBeenCalledTimes(1);
		expect(readVideo).toHaveBeenCalledTimes(1);
	});

	it('binds video reviews to the current frame digest, revision, and exact timestamp', async () => {
		const readVideo = (timestamp: string) => vi.fn().mockResolvedValueOnce(Response.json({ success: true, eventTimeline: timeline }))
			.mockResolvedValueOnce(new Response('frame', { headers: { 'X-Frame-Index': '0', 'X-Frame-Timestamp-Ms': timestamp,
				'X-Source-Revision': sourceRevision, 'X-Analysis-Revision': analysisRevision } }));
		const read = readVideo('1000');
		const valid = await post(videoSelection, read);
		expect(await valid.json()).toMatchObject({ status: 'VERIFIED', item: {
			frames: [{ frameIndex: 0, timestampMs: 1000, sha256: artifactSha256 }],
		} });
		expect(read.mock.calls[1][0]).toContain('timestampMs=1000');
		expect(read.mock.calls[1][0]).toContain(encodeURIComponent(artifactSha256));
		expect((await post(videoSelection, readVideo('1001'))).status).toBe(409);
	});
});
