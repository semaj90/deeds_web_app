import { describe, expect, it } from 'vitest';
import {
	selectExtractedFramesForAdaptiveKeyframesV1,
	validateAdaptiveKeyframeSelectorOutputV1,
	type AdaptiveKeyframeSelectionV1,
} from '../adaptive-keyframe-selector-v1.js';

const selection: AdaptiveKeyframeSelectionV1 = {
	policy: 'pyav-adaptive-change-pts-ms-v1',
	receiptSha256: `sha256:${'a'.repeat(64)}`,
	sourceRevision: `sha256:${'b'.repeat(64)}`,
	sourceBytes: 12,
	sampleFps: 1,
	keyframes: [
		{ ptsMs: 1000, sampleIndex: 1, reason: 'visual_change' },
		{ ptsMs: 3000, sampleIndex: 3, reason: 'periodic_fallback' },
	],
};

describe('adaptive keyframe selector frame alignment', () => {
	it('accepts only a strict receipt bound to the requested source and sampling policy', () => {
		const digest = `sha256:${'b'.repeat(64)}`;
		const output = Buffer.from(JSON.stringify({
			schema: 'atlas-keyframe-select.v1',
			source: { sha256: digest, bytes: 12, timeBase: '1/1000', durationS: 4, codec: 'h264', width: 640, height: 360 },
			params: { sampleFps: 1, changeThreshold: 0.08, maxKeyframes: 2 },
			sampling: { sampledFrames: 4, firstPtsMs: 0, lastPtsMs: 3000 },
			keyframes: [
				{ pts_ms: 1000, sample_index: 1, reason: 'visual_change', change: 0.2, sharpness: 4, dhash_hex: '0123456789abcdef' },
				{ pts_ms: 3000, sample_index: 3, reason: 'periodic_fallback', change: 0.01, sharpness: 3, dhash_hex: 'fedcba9876543210' },
			],
			limits: ['derivative-only'],
		}));
		expect(validateAdaptiveKeyframeSelectorOutputV1(output, {
			sourceRevision: digest, sourceBytes: 12, sampleFps: 1, maxKeyframes: 2,
		})).toMatchObject({ sourceRevision: digest, sampleFps: 1, keyframes: [{ ptsMs: 1000 }, { ptsMs: 3000 }] });
		expect(() => validateAdaptiveKeyframeSelectorOutputV1(output, {
			sourceRevision: `sha256:${'c'.repeat(64)}`, sourceBytes: 12, sampleFps: 1, maxKeyframes: 2,
		})).toThrow('KEYFRAME_SELECTOR_SOURCE_OR_POLICY_MISMATCH');
	});

	it('selects distinct FFmpeg frames by their recorded timestamps and preserves PyAV PTS', () => {
		const frames = [
			{ timestampMs: 0, buffer: Buffer.from('0') },
			{ timestampMs: 1050, buffer: Buffer.from('1') },
			{ timestampMs: 2000, buffer: Buffer.from('2') },
			{ timestampMs: 2950, buffer: Buffer.from('3') },
		];
		expect(selectExtractedFramesForAdaptiveKeyframesV1(frames, selection, 1)).toEqual([
			{ timestampMs: 1050, buffer: Buffer.from('1'), selectedPtsMs: 1000 },
			{ timestampMs: 2950, buffer: Buffer.from('3'), selectedPtsMs: 3000 },
		]);
	});

	it('rejects a selector timestamp that cannot be reconciled to an extracted frame', () => {
		expect(() => selectExtractedFramesForAdaptiveKeyframesV1(
			[{ timestampMs: 10_000, buffer: Buffer.from('late') }], selection, 1,
		)).toThrow('KEYFRAME_SELECTOR_FRAME_PTS_MISMATCH');
	});
});
