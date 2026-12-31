import { createHash } from 'node:crypto';
import { z } from 'zod';
import { storybookImageObservationsV1Schema } from '$lib/shared/storybook-image-observations-v1.js';
import { videoEventTimelineV1Schema } from '$lib/server/features/evidence/video/video-event-fusion-v1.js';
import { mediaReviewItemV1Schema, type MediaReviewRequestV1 } from '$lib/shared/taskboard-media-review-v1.js';

const imageReadback = z.object({
	status: z.literal('CURRENT'), caseId: z.uuid(), evidenceId: z.uuid(),
	sourceRevision: z.string(), analysisRevision: z.string(), storybook: storybookImageObservationsV1Schema,
});
const timelineReadback = z.object({ success: z.literal(true), eventTimeline: videoEventTimelineV1Schema });
type Read = (path: string, init?: RequestInit) => Promise<Response>;

async function verifyImage(response: Response, revision: string) {
	const limit = 32 * 1024 * 1024;
	if (!response.body) return false;
	const reader = response.body.getReader();
	try {
		if (response.status !== 200 || !/^image\/(?:jpeg|png|webp|gif)$/.test(response.headers.get('content-type') ?? '')) return false;
		const hash = createHash('sha256');
		let size = 0;
		for (;;) {
			const part = await reader.read();
			if (part.done) return size > 0 && `sha256:${hash.digest('hex')}` === revision;
			size += part.value.byteLength;
			if (size > limit) return false;
			hash.update(part.value);
		}
	} finally {
		await reader.cancel();
	}
}

export async function readTaskboardMediaReviewV1(input: MediaReviewRequestV1, read: Read, signal?: AbortSignal) {
	const { caseId, evidenceId, sourceRevision, lane } = input;
	const base = `/api/evidence/${evidenceId}`;
	const get = (path: string) => {
		signal?.throwIfAborted();
		return read(base + path, { cache: 'no-store', redirect: 'error', signal });
	};
	const scopeMatches = (source: { caseId: string; evidenceId: string; sourceRevision: string }) =>
		source.caseId === caseId && source.evidenceId === evidenceId && source.sourceRevision === sourceRevision;
	const unavailable = { status: 'ABSTAINED', item: null, error: 'Evidence is unavailable, stale, or outside the selected case.' } as const;
	if (lane === 'image_observation') {
		const response = await get('/multimodal-analysis');
		if (!response.ok) return unavailable;
		const parsed = imageReadback.safeParse(await response.json());
		if (!parsed.success || !scopeMatches(parsed.data)) return unavailable;
		const { storybook, analysisRevision } = parsed.data;
		if (storybook.evidenceId !== evidenceId || storybook.sourceRevision !== sourceRevision || storybook.analysisRevision !== analysisRevision) return unavailable;
		if (!storybook.detections.length && !storybook.masks.length) return unavailable;
		const original = await get(`/download?${new URLSearchParams({ caseId, sourceRevision, inline: '1' })}`);
		if (!await verifyImage(original, sourceRevision)) return unavailable;
		const masks = [];
		for (const mask of storybook.masks) {
			const query = new URLSearchParams({ maskObservation: mask.observationId, sourceRevision,
				caseId, analysisRevision, observationRevision: storybook.observationRevision });
			const artifact = await get(`/multimodal-analysis?${query}`);
			await artifact.body?.cancel();
			if (artifact.ok && artifact.headers.get('X-Artifact-Sha256') === mask.artifactSha256
				&& artifact.headers.get('X-Source-Revision') === sourceRevision
				&& artifact.headers.get('X-Analysis-Revision') === analysisRevision
				&& artifact.headers.get('X-Observation-Revision') === storybook.observationRevision) {
				masks.push({ id: mask.observationId, label: mask.label, sha256: mask.artifactSha256 });
			}
		}
		const detections = storybook.detections.filter(({ bbox: [x, y, right, bottom] }) =>
			x >= 0 && y >= 0 && right > x && bottom > y && right <= storybook.width && bottom <= storybook.height)
			.map(({ observationId, label, bbox }) => ({ id: observationId, label, bbox }));
		if (!detections.length && !masks.length) return unavailable;
		const item = mediaReviewItemV1Schema.parse({
			caseId, evidenceId, sourceRevision, lane, producerRevision: analysisRevision,
			reviewStatus: 'Ready for draft review', observationRevision: storybook.observationRevision,
			width: storybook.width, height: storybook.height, detections, masks,
		});
		return { status: 'VERIFIED', item, error: null } as const;
	}

	const response = await get('/video-events');
	if (!response.ok) return unavailable;
	const parsed = timelineReadback.safeParse(await response.json());
	if (!parsed.success || !scopeMatches(parsed.data.eventTimeline)) return unavailable;
	const timeline = parsed.data.eventTimeline;
	const event = timeline.events.find(({ eventId }) => eventId === input.eventId);
	if (!event) return unavailable;
	const frames = new Map<number, { frameIndex: number; timestampMs: number; sha256: string }>();
	for (const reference of event.sourceReferences) {
		if (reference.kind === 'transcript_segment') continue;
		const { frameIndex, timestampMs } = reference;
		const sha256 = `sha256:${reference.artifactSha256.replace(/^sha256:/, '')}`;
		if (frameIndex >= 60 || timestampMs < event.startMs || timestampMs >= event.endMs) return unavailable;
		const previous = frames.get(frameIndex);
		if (previous && (previous.timestampMs !== timestampMs || previous.sha256 !== sha256)) return unavailable;
		frames.set(frameIndex, { frameIndex, timestampMs, sha256 });
	}
	if (!frames.size) return unavailable;
	const orderedFrames = [...frames.values()].sort((a, b) => a.frameIndex - b.frameIndex);
	for (const [index, frame] of orderedFrames.entries()) {
		if (index > 0 && orderedFrames[index - 1].timestampMs > frame.timestampMs) return unavailable;
		const query = new URLSearchParams({ caseId, sourceRevision, analysisRevision: timeline.analysisRevision,
			artifactSha256: frame.sha256, timestampMs: String(frame.timestampMs) });
		const artifact = await get(`/video-frame/${frame.frameIndex}?${query}`);
		await artifact.body?.cancel();
		if (!artifact.ok || artifact.headers.get('X-Source-Revision') !== sourceRevision
			|| artifact.headers.get('X-Analysis-Revision') !== timeline.analysisRevision
			|| artifact.headers.get('X-Frame-Index') !== String(frame.frameIndex)
			|| artifact.headers.get('X-Frame-Timestamp-Ms') !== String(frame.timestampMs)) return unavailable;
	}
	const item = mediaReviewItemV1Schema.parse({
		caseId, evidenceId, sourceRevision, lane, producerRevision: timeline.analysisRevision,
		eventId: event.eventId, label: event.label, reviewStatus: event.reviewStatus,
		startMs: event.startMs, endMs: event.endMs, frames: orderedFrames,
	});
	return { status: 'VERIFIED', item, error: null } as const;
}
