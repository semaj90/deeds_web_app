import { z } from 'zod';

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const revision = z.string().trim().min(1).max(256);
const uuid = z.string().uuid();
const sourceSpan = z.object({
	sourceRef: z.string().trim().min(1).max(1024),
	sourceRevision: revision,
	sourceSha256: sha256,
	startByte: z.number().int().nonnegative(),
	endByte: z.number().int().positive(),
	spanSha256: sha256
}).strict().superRefine((span, ctx) => {
	if (span.endByte <= span.startByte) ctx.addIssue({ code: 'custom', path: ['endByte'], message: 'BYTE_SPAN_MUST_BE_NONEMPTY' });
});

const base = {
	schema: z.literal('atlas.multimodal-review-observation.v1'),
	reviewId: uuid,
	subject: z.object({ kind: z.enum(['task', 'case']), subjectId: z.string().trim().min(1).max(256) }).strict(),
	source: z.object({
		sourceRef: z.string().trim().min(1).max(1024),
		sourceRevision: revision,
		sourceSha256: sha256
	}).strict(),
	producer: z.object({ kind: z.string().trim().min(1).max(128), revision }).strict(),
	producerScore: z.number().finite().min(0).max(1).nullable(),
	reviewer: z.object({ reviewerId: z.string().trim().min(1).max(256), reviewedAt: z.string().datetime() }).strict(),
	authority: z.literal('OBSERVATION_ONLY'),
	trainingEligible: z.literal(false),
	taskCompletionChanged: z.literal(false)
};

const recommendation = z.object({
	...base,
	lane: z.literal('recommendation'),
	payload: z.object({
		recommendationId: z.string().trim().min(1).max(256),
		decision: z.enum(['useful', 'not_useful', 'unsupported', 'should_abstain']),
		citedSpans: z.array(sourceSpan).max(64)
	}).strict()
}).strict().superRefine((review, ctx) => {
	review.payload.citedSpans.forEach((span, index) => {
		if (span.sourceRef === review.source.sourceRef &&
			(span.sourceRevision !== review.source.sourceRevision || span.sourceSha256 !== review.source.sourceSha256)) {
			ctx.addIssue({ code: 'custom', path: ['payload', 'citedSpans', index], message: 'CITATION_SOURCE_BINDING_STALE' });
		}
	});
});

const image = z.object({
	...base,
	lane: z.literal('image_observation'),
	payload: z.object({
		mediaRef: z.string().trim().min(1).max(1024),
		mediaRevision: revision,
		mediaSha256: sha256,
		width: z.number().int().positive(),
		height: z.number().int().positive(),
		annotationId: z.string().trim().min(1).max(256),
		annotationKind: z.enum(['class', 'box', 'mask']),
		decision: z.enum(['confirm', 'correct', 'reject']),
		correctedLabel: z.string().trim().min(1).max(256).nullable(),
		box: z.object({ x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative(), width: z.number().finite().positive(), height: z.number().finite().positive() }).strict().nullable(),
		maskSha256: sha256.nullable()
	}).strict().superRefine((value, ctx) => {
		if (value.box && (value.box.x + value.box.width > value.width || value.box.y + value.box.height > value.height)) {
			ctx.addIssue({ code: 'custom', path: ['box'], message: 'BOX_OUTSIDE_IMAGE_BOUNDS' });
		}
		if (value.annotationKind === 'class' && !value.correctedLabel) ctx.addIssue({ code: 'custom', path: ['correctedLabel'], message: 'CLASS_LABEL_REQUIRED' });
		if (value.annotationKind === 'box' && !value.box) ctx.addIssue({ code: 'custom', path: ['box'], message: 'BOX_ANNOTATION_REQUIRED' });
		if (value.annotationKind === 'mask' && !value.maskSha256) ctx.addIssue({ code: 'custom', path: ['maskSha256'], message: 'MASK_DIGEST_REQUIRED' });
	})
}).strict().superRefine((review, ctx) => {
	if (review.source.sourceRef !== review.payload.mediaRef || review.source.sourceRevision !== review.payload.mediaRevision || review.source.sourceSha256 !== review.payload.mediaSha256) {
		ctx.addIssue({ code: 'custom', path: ['payload', 'mediaSha256'], message: 'MEDIA_BINDING_MUST_MATCH_REVIEWED_SOURCE' });
	}
});

const temporal = z.object({
	...base,
	lane: z.literal('temporal_observation'),
	payload: z.object({
		mediaRef: z.string().trim().min(1).max(1024),
		mediaRevision: revision,
		mediaSha256: sha256,
		eventId: z.string().trim().min(1).max(256),
		decision: z.enum(['confirm', 'correct', 'reject']),
		eventLabel: z.string().trim().min(1).max(256),
		startFrame: z.number().int().nonnegative(),
		endFrame: z.number().int().nonnegative(),
		startMs: z.number().int().nonnegative(),
		endMs: z.number().int().nonnegative()
	}).strict().superRefine((value, ctx) => {
		if (value.endFrame < value.startFrame) ctx.addIssue({ code: 'custom', path: ['endFrame'], message: 'FRAME_RANGE_REVERSED' });
		if (value.endMs <= value.startMs) ctx.addIssue({ code: 'custom', path: ['endMs'], message: 'TIME_RANGE_MUST_BE_NONEMPTY' });
	})
}).strict().superRefine((review, ctx) => {
	if (review.source.sourceRef !== review.payload.mediaRef || review.source.sourceRevision !== review.payload.mediaRevision || review.source.sourceSha256 !== review.payload.mediaSha256) {
		ctx.addIssue({ code: 'custom', path: ['payload', 'mediaSha256'], message: 'MEDIA_BINDING_MUST_MATCH_REVIEWED_SOURCE' });
	}
});

export const MultimodalReviewEnvelopeV1Schema = z.discriminatedUnion('lane', [recommendation, image, temporal]);
export type MultimodalReviewEnvelopeV1 = z.infer<typeof MultimodalReviewEnvelopeV1Schema>;

/** Parsing proves shape only; current source/media revisions must be checked by their existing owners. */
export function parseMultimodalReviewEnvelopeV1(input: unknown): MultimodalReviewEnvelopeV1 {
	return MultimodalReviewEnvelopeV1Schema.parse(input);
}
