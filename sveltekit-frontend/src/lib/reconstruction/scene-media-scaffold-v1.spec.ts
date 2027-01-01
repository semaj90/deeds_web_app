// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SCENE_EDITOR_LEDGER_SUMMARY_V1, SCENE_MEDIA_SCAFFOLD_V1 } from './scene-media-scaffold-v1.js';

describe('scene-media-scaffold-v1', () => {
	it('keeps the eight implementation groups and 27 independently tracked subtasks', () => {
		expect(SCENE_EDITOR_LEDGER_SUMMARY_V1).toMatchObject({
			featureCount: 8,
			wiredCount: 4,
			partialCount: 4,
			subtaskCount: 27
		});
		expect(SCENE_MEDIA_SCAFFOLD_V1.map((feature) => feature.capability)).toEqual([
			'keyframe_video_editing', 'audio_timeline_editing', 'image_to_2_5d_reconstruction',
			'multi_bvh_picking', 'multi_spz_scene_streaming', 'mesh_lod_resizing',
			'ffmpeg_keyframe_export', 'scene_asset_revision_persistence'
		]);
	});

	it('does not treat wired status as execution proof or fabricate receipt links', () => {
		const ids = SCENE_MEDIA_SCAFFOLD_V1.flatMap((feature) => feature.subtasks.map((subtask) => subtask.id));
		expect(new Set(ids).size).toBe(27);
		expect(SCENE_MEDIA_SCAFFOLD_V1.every((feature) => feature.verificationStatus === 'NOT_VERIFIED')).toBe(true);
		expect(SCENE_MEDIA_SCAFFOLD_V1.flatMap((feature) => feature.subtasks).every((subtask) =>
			subtask.verificationStatus === 'NOT_VERIFIED' && subtask.receiptRefs.length === 0
		)).toBe(true);
		expect(SCENE_EDITOR_LEDGER_SUMMARY_V1).toMatchObject({ verifiedCount: 0, traceReceiptCount: 0 });
	});
});
