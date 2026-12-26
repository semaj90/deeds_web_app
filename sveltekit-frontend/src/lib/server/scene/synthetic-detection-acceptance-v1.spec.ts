// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scoreSyntheticObservationV1 } from './synthetic-detection-acceptance-v1.js';
import { assertNotSyntheticFixtureV1 } from './synthetic-fixture-manifest-v1.js';

const hash = (c: string) => `sha256:${c.repeat(64)}`;

const manifest = {
	schema: 'atlas.synthetic-fixture-manifest.v1',
	label: 'SYNTHETIC_FIXTURE',
	admissibleAsEvidence: false,
	clipId: 'clip-1',
	frameWidth: 100,
	frameHeight: 100,
	scriptCsvSha256: hash('a'),
	sourceVideoSha256: hash('b'),
	generatedAudioSha256: [],
	tools: [{ name: 'renderer', version: '1' }],
	frames: [
		{ frameIndex: 0, framePtsUs: 0 },
		{ frameIndex: 1, framePtsUs: 1_000 },
		{ frameIndex: 2, framePtsUs: 2_000 },
		{ frameIndex: 3, framePtsUs: 3_000 },
	],
	groundTruth: {
		actors: [{ actorId: 'actor-a', scriptRole: 'walker', labelSource: 'SCRIPT_AUTHORED' }],
		boxes: [
			{ frameIndex: 0, objectId: 'person', classLabel: 'person', bboxXYXY: [0, 0, 10, 10] },
			{ frameIndex: 1, objectId: 'car', classLabel: 'car', bboxXYXY: [20, 20, 40, 40] },
		],
		events: [
			{ eventId: 'walk', startPtsUs: 0, endPtsUs: 1_000, description: 'walks', actorIds: ['actor-a'], onScreen: true },
			{ eventId: 'shout', startPtsUs: 2_000, endPtsUs: 2_000, description: 'shouts', actorIds: [], onScreen: false },
		],
	},
};

const observation = (patch: Record<string, unknown> = {}) => ({
	clipId: 'clip-1',
	sourceVideoSha256: hash('b'),
	detector: { name: 'yolox', version: '1', modelRevision: 'r1' },
	iouThreshold: 0.5,
	annotatedFrameIndexes: [0, 1],
	detections: [] as unknown[],
	keyframeIndexes: [] as number[],
	...patch,
});

const det = (detectionId: string, frameIndex: number, classLabel: string, bboxXYXY: number[], score = 0.9) =>
	({ detectionId, frameIndex, classLabel, bboxXYXY, score });

describe('scoreSyntheticObservationV1', () => {
	it('records matches, false positives, misses and unscored frames', () => {
		const receipt = scoreSyntheticObservationV1(manifest, observation({
			detections: [
				det('hit', 0, 'person', [0, 0, 10, 10], 0.9),
				det('duplicate', 0, 'person', [0, 0, 10, 10], 0.8),
				det('wrong-class', 1, 'person', [20, 20, 40, 40]),
				det('later', 3, 'person', [0, 0, 10, 10]),
			],
		}));
		expect(receipt.detections.matches.map((m) => m.detectionId)).toEqual(['hit']);
		expect(receipt.detections.falsePositives).toEqual(['wrong-class', 'duplicate']);
		expect(receipt.detections.misses).toEqual([{ frameIndex: 1, objectId: 'car', classLabel: 'car' }]);
		expect(receipt.detections.unscoredDetectionIds).toEqual(['later']);
		expect(receipt.detections.precision).toBeCloseTo(1 / 3);
		expect(receipt.detections.recall).toBeCloseTo(1 / 2);
	});

	it('does not match below the chosen overlap', () => {
		const half = det('half', 0, 'person', [0, 0, 10, 4]);
		expect(scoreSyntheticObservationV1(manifest, observation({ detections: [half] })).detections.truePositives).toBe(0);
		expect(scoreSyntheticObservationV1(manifest, observation({ detections: [half], iouThreshold: 0.4 })).detections.truePositives).toBe(1);
	});

	it('reports null precision when nothing was detected', () => {
		const { detections } = scoreSyntheticObservationV1(manifest, observation());
		expect(detections.precision).toBeNull();
		expect(detections.recall).toBe(0);
	});

	it('scores keyframes against on-screen events only', () => {
		const none = scoreSyntheticObservationV1(manifest, observation({ keyframeIndexes: [3] })).keyframes;
		expect(none).toMatchObject({ onScreenEvents: 1, missedEventIds: ['walk'], offScreenEventIds: ['shout'], outsideAllEvents: [3] });
		expect(scoreSyntheticObservationV1(manifest, observation({ keyframeIndexes: [1] })).keyframes.missedEventIds).toEqual([]);
	});

	it('is deterministic, marks masks unscored and stays inadmissible', () => {
		const a = det('a', 0, 'person', [0, 0, 10, 10]);
		const b = det('b', 0, 'person', [0, 0, 10, 10]);
		const first = scoreSyntheticObservationV1(manifest, observation({ detections: [b, a] }));
		expect(first.detections.matches[0]!.detectionId).toBe('a');
		expect(scoreSyntheticObservationV1(manifest, observation({ detections: [b, a] }))).toEqual(first);
		expect(first.masks.status).toBe('NOT_EVALUATED');
		expect(() => assertNotSyntheticFixtureV1(first)).toThrow('SYNTHETIC_FIXTURE_NOT_ADMISSIBLE');
	});

	it.each([
		['a changed source', { sourceVideoSha256: hash('c') }, 'SYNTHETIC_SOURCE_HASH_MISMATCH'],
		['another clip', { clipId: 'clip-2' }, 'SYNTHETIC_CLIP_ID_MISMATCH'],
		['an unknown frame', { keyframeIndexes: [9] }, 'SYNTHETIC_FRAME_UNKNOWN'],
		['unannotated ground truth', { annotatedFrameIndexes: [0] }, 'SYNTHETIC_ANNOTATED_FRAME_MISSING'],
		['repeated detection ids', { detections: [det('x', 0, 'person', [0, 0, 1, 1]), det('x', 0, 'person', [0, 0, 1, 1])] }, 'SYNTHETIC_DUPLICATE_DETECTION_ID'],
	])('refuses %s', (_name, patch, code) => {
		expect(() => scoreSyntheticObservationV1(manifest, observation(patch))).toThrow(code);
	});
});
