import { z } from 'zod';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const revision = z.string().min(1).max(512);
const label = z.string().min(1).max(256);
const number = z.number().int().nonnegative();
const selection = { caseId: z.uuid(), evidenceId: z.uuid(), sourceRevision: digest };
export const mediaReviewRequestV1Schema = z.discriminatedUnion('lane', [
	z.object({ ...selection, lane: z.literal('image_observation') }).strict(),
	z.object({ ...selection, lane: z.literal('temporal_observation'), eventId: z.uuid() }).strict(),
]);
export type MediaReviewRequestV1 = z.infer<typeof mediaReviewRequestV1Schema>;

const provenance = { ...selection, producerRevision: revision, reviewStatus: label };
export const mediaReviewItemV1Schema = z.discriminatedUnion('lane', [
	z.object({
		...provenance, lane: z.literal('image_observation'), observationRevision: digest,
		width: number.positive(), height: number.positive(),
		detections: z.array(z.object({ id: digest, label, bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]) }).strict()).max(500),
		masks: z.array(z.object({ id: digest, label, sha256: digest }).strict()).max(8),
	}).strict(),
	z.object({
		...provenance, lane: z.literal('temporal_observation'), eventId: z.uuid(), label,
		startMs: number, endMs: number.positive(),
		frames: z.array(z.object({ frameIndex: number, timestampMs: number, sha256: digest }).strict()).min(1).max(60),
	}).strict(),
]);
export type MediaReviewItemV1 = z.infer<typeof mediaReviewItemV1Schema>;
