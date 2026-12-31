import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MultimodalReviewEnvelopeV1Schema } from './multimodal-review-envelope-v1.js';

const fixtures = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'python/tests/fixtures/multimodal_review_envelopes_v1.json'), 'utf8')) as unknown[];

describe('MultimodalReviewEnvelopeV1', () => {
	it('accepts the shared recommendation, image, and temporal fixtures', () => {
		const parsed = fixtures.map((fixture) => MultimodalReviewEnvelopeV1Schema.parse(fixture));
		expect(parsed.map((item) => item.lane)).toEqual(['recommendation', 'image_observation', 'temporal_observation']);
		expect(parsed.every((item) => item.trainingEligible === false && item.taskCompletionChanged === false)).toBe(true);
	});

	it('rejects missing digests, empty byte ranges, and a lane/payload mismatch', () => {
		const recommendation = structuredClone(fixtures[0]) as Record<string, any>;
		delete recommendation.source.sourceSha256;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(recommendation).success).toBe(false);

		const emptySpan = structuredClone(fixtures[0]) as Record<string, any>;
		emptySpan.payload.citedSpans[0].endByte = emptySpan.payload.citedSpans[0].startByte;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(emptySpan).success).toBe(false);

		const wrongLane = structuredClone(fixtures[0]) as Record<string, any>;
		wrongLane.lane = 'image_observation';
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(wrongLane).success).toBe(false);
	});

	it('rejects stale or non-finite producer scores and non-review telemetry', () => {
		const stale = structuredClone(fixtures[0]) as Record<string, any>;
		stale.source.sourceRevision = '';
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(stale).success).toBe(false);

		const nonFinite = structuredClone(fixtures[0]) as Record<string, any>;
		nonFinite.producerScore = Number.NaN;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(nonFinite).success).toBe(false);

		const telemetry = structuredClone(fixtures[0]) as Record<string, any>;
		telemetry.authority = 'INTERACTION_TELEMETRY';
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(telemetry).success).toBe(false);

		const staleCitation = structuredClone(fixtures[0]) as Record<string, any>;
		staleCitation.payload.citedSpans[0].sourceRevision = 'older-revision';
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(staleCitation).success).toBe(false);
	});

	it('rejects image boxes outside the image and reversed temporal intervals', () => {
		const outside = structuredClone(fixtures[1]) as Record<string, any>;
		outside.payload.box.x = 600;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(outside).success).toBe(false);
		const crossSource = structuredClone(fixtures[1]) as Record<string, any>;
		crossSource.payload.mediaSha256 = `sha256:${'e'.repeat(64)}`;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(crossSource).success).toBe(false);

		const reversed = structuredClone(fixtures[2]) as Record<string, any>;
		reversed.payload.endMs = reversed.payload.startMs;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(reversed).success).toBe(false);

		const reversedFrames = structuredClone(fixtures[2]) as Record<string, any>;
		reversedFrames.payload.endFrame = reversedFrames.payload.startFrame - 1;
		expect(MultimodalReviewEnvelopeV1Schema.safeParse(reversedFrames).success).toBe(false);
	});
});
