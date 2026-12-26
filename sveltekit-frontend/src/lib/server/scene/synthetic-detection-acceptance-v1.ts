/**
 * SYN-05: compare detector output and keyframe selection with a synthetic clip's ground truth,
 * and record matches, false positives and misses in a receipt.
 *
 * Masks are not scored: the ground-truth schema has boxes only. No pass threshold is defined here;
 * the receipt reports counts. Everything stays SYNTHETIC_FIXTURE and is never case evidence.
 *
 * Pure module: no files, models or database.
 */
import { z } from 'zod';
import { sha256Hex, stableStringify } from '$lib/server/analysis/stable-hash.js';
import {
	SYNTHETIC_FIXTURE_LABEL_V1,
	assertSyntheticSourceUnchangedV1,
	syntheticFixtureManifestV1Schema,
} from './synthetic-fixture-manifest-v1.js';

type Box = [number, number, number, number];

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const frameIndex = z.number().int().nonnegative();
// The native checker infers Zod tuple elements as optional, so the box type is stated here.
const box = z.tuple([z.number(), z.number(), z.number(), z.number()]) as unknown as z.ZodType<Box>;

export const syntheticObservationV1Schema = z.object({
	clipId: id,
	sourceVideoSha256: sha256,
	detector: z.object({ name: z.string().min(1).max(100), version: z.string().min(1).max(100), modelRevision: z.string().min(1).max(200) }).strict(),
	/** Minimum overlap for a match. The caller chooses it; there is no default. */
	iouThreshold: z.number().gt(0).max(1),
	/** Frames where the ground-truth boxes are complete. Detections elsewhere are not scored. */
	annotatedFrameIndexes: z.array(frameIndex).min(1).max(100_000),
	detections: z.array(z.object({ detectionId: id, frameIndex, classLabel: z.string().min(1).max(64), bboxXYXY: box, score: z.number().min(0).max(1) }).strict()).max(100_000),
	keyframeIndexes: z.array(frameIndex).max(10_000),
}).strict();
export type SyntheticObservationV1 = z.infer<typeof syntheticObservationV1Schema>;

function iou(a: Box, b: Box): number {
	const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
	const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
	if (width <= 0 || height <= 0) return 0;
	const overlap = width * height;
	return overlap / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - overlap);
}

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : part / whole);
const hashOf = (value: unknown): string => `sha256:${sha256Hex(stableStringify(value))}`;

export function scoreSyntheticObservationV1(manifestInput: unknown, observationInput: unknown) {
	const manifest = syntheticFixtureManifestV1Schema.parse(manifestInput);
	const observed = syntheticObservationV1Schema.parse(observationInput);
	if (observed.clipId !== manifest.clipId) throw new Error('SYNTHETIC_CLIP_ID_MISMATCH');
	assertSyntheticSourceUnchangedV1(manifest, observed.sourceVideoSha256);

	const framePts = new Map<number, number>(manifest.frames.map((frame) => [frame.frameIndex, frame.framePtsUs]));
	const annotated = new Set(observed.annotatedFrameIndexes);
	for (const index of [...annotated, ...observed.keyframeIndexes, ...observed.detections.map((d) => d.frameIndex)]) {
		if (!framePts.has(index)) throw new Error('SYNTHETIC_FRAME_UNKNOWN');
	}
	const truthBoxes = manifest.groundTruth.boxes;
	if (truthBoxes.some((truth) => !annotated.has(truth.frameIndex))) throw new Error('SYNTHETIC_ANNOTATED_FRAME_MISSING');
	if (new Set(observed.detections.map((d) => d.detectionId)).size !== observed.detections.length) {
		throw new Error('SYNTHETIC_DUPLICATE_DETECTION_ID');
	}

	// Greedy one-to-one matching, highest score first; the id breaks ties so reruns agree.
	const ranked = [...observed.detections].sort((a, b) => b.score - a.score || (a.detectionId < b.detectionId ? -1 : 1));
	const taken = new Set<number>();
	const matches: { detectionId: string; frameIndex: number; objectId: string; iou: number }[] = [];
	const falsePositives: string[] = [];
	const unscored: string[] = [];
	for (const detection of ranked) {
		if (!annotated.has(detection.frameIndex)) {
			unscored.push(detection.detectionId);
			continue;
		}
		let best = -1;
		let bestIou = 0;
		truthBoxes.forEach((truth, i) => {
			if (taken.has(i) || truth.frameIndex !== detection.frameIndex || truth.classLabel !== detection.classLabel) return;
			const overlap = iou(detection.bboxXYXY, truth.bboxXYXY);
			if (overlap >= observed.iouThreshold && overlap > bestIou) {
				best = i;
				bestIou = overlap;
			}
		});
		if (best < 0) {
			falsePositives.push(detection.detectionId);
			continue;
		}
		taken.add(best);
		matches.push({ detectionId: detection.detectionId, frameIndex: detection.frameIndex, objectId: truthBoxes[best]!.objectId, iou: bestIou });
	}
	const misses = truthBoxes
		.filter((_, i) => !taken.has(i))
		.map(({ frameIndex, objectId, classLabel }) => ({ frameIndex, objectId, classLabel }));

	// An event counts as covered when a selected keyframe falls inside its interval.
	const keyframes = [...new Set(observed.keyframeIndexes)].sort((a, b) => a - b);
	const inside = (index: number, event: { startPtsUs: number; endPtsUs: number }) => {
		const pts = framePts.get(index)!;
		return pts >= event.startPtsUs && pts <= event.endPtsUs;
	};
	const events = manifest.groundTruth.events;
	const onScreen = events.filter((event) => event.onScreen);
	const missedEventIds = onScreen.filter((event) => !keyframes.some((i) => inside(i, event))).map((event) => event.eventId);

	return {
		schema: 'atlas.synthetic-detection-acceptance.v1' as const,
		label: SYNTHETIC_FIXTURE_LABEL_V1,
		admissibleAsEvidence: false as const,
		writesPerformed: false as const,
		clipId: manifest.clipId,
		sourceVideoSha256: manifest.sourceVideoSha256,
		manifestSha256: hashOf(manifest),
		observationSha256: hashOf(observed),
		detector: observed.detector,
		iouThreshold: observed.iouThreshold,
		detections: {
			truePositives: matches.length,
			falsePositives,
			misses,
			unscoredDetectionIds: unscored,
			precision: ratio(matches.length, matches.length + falsePositives.length),
			recall: ratio(matches.length, matches.length + misses.length),
			matches,
		},
		keyframes: {
			selected: keyframes,
			onScreenEvents: onScreen.length,
			missedEventIds,
			offScreenEventIds: events.filter((event) => !event.onScreen).map((event) => event.eventId),
			// Context frames are legitimate, so these are listed rather than called errors.
			outsideAllEvents: keyframes.filter((i) => !events.some((event) => inside(i, event))),
		},
		masks: { status: 'NOT_EVALUATED' as const, reason: 'GROUND_TRUTH_HAS_NO_MASKS' as const },
	};
}
export type SyntheticDetectionAcceptanceV1 = ReturnType<typeof scoreSyntheticObservationV1>;
