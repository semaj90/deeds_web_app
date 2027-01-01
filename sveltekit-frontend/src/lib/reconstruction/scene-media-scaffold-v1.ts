import type { CanonicalFeatureLabel } from '$lib/server/atlas/taxonomy/feature-taxonomy-v1.js';

export type SceneMediaScaffoldStatusV1 = 'WIRED' | 'PARTIAL';
export type SceneEditorSubtaskVerificationV1 = 'NOT_VERIFIED' | 'PROVEN';

export interface SceneEditorSubtaskV1 {
	readonly id: string;
	readonly label: string;
	/** Wiring and verification are separate; this remains NOT_VERIFIED until receipts are reviewed. */
	readonly verificationStatus: SceneEditorSubtaskVerificationV1;
	readonly receiptRefs: readonly string[];
}

export interface SceneMediaScaffoldFeatureV1 {
	readonly featureLabel: CanonicalFeatureLabel;
	readonly capability: string;
	readonly status: SceneMediaScaffoldStatusV1;
	readonly verificationStatus: 'NOT_VERIFIED';
	readonly owner: string;
	readonly nextStep: string;
	readonly subtasks: readonly SceneEditorSubtaskV1[];
}

const task = (id: string, label: string): SceneEditorSubtaskV1 => ({
	id, label, verificationStatus: 'NOT_VERIFIED', receiptRefs: []
});

/** Canonical editor ledger: 8 feature groups and 27 independently verifiable tasks. */
export const SCENE_MEDIA_SCAFFOLD_V1: readonly SceneMediaScaffoldFeatureV1[] = [
	{
		featureLabel: 'html5_visual_playground', capability: 'keyframe_video_editing', status: 'WIRED', verificationStatus: 'NOT_VERIFIED',
		owner: 'scene encoder + FreeCut headless reference',
		nextStep: 'Verify FreeCut manifest compatibility and round-trip against its actual schema.',
		subtasks: [
			task('KVE-01', 'Edit keyframe image annotations with Who / What / Why / How and source-time anchors'),
			task('KVE-02', 'Keep audio and video track records in the project timeline'),
			task('KVE-03', 'Round-trip through the verified FreeCut edit manifest')
		]
	},
	{
		featureLabel: 'evidence', capability: 'audio_timeline_editing', status: 'PARTIAL', verificationStatus: 'NOT_VERIFIED',
		owner: 'scene encoder export route + FFmpeg',
		nextStep: 'Register audio bytes through the existing authorized asset owner and verify readback.',
		subtasks: [
			task('AUD-01', 'Accept and checksum local audio'),
			task('AUD-02', 'Edit trim, timeline offset, gain, fade-in, and fade-out'),
			task('AUD-03', 'Mux audio through the existing FFmpeg export owner'),
			task('AUD-04', 'Read back a durable registered audio asset reference')
		]
	},
	{
		featureLabel: 'evidence', capability: 'image_to_2_5d_reconstruction', status: 'PARTIAL', verificationStatus: 'NOT_VERIFIED',
		owner: 'masked_relief_glb_v1.py + GLB loader',
		nextStep: 'Bind relief input and output digests to the revisioned project manifest.',
		subtasks: [
			task('REL-01', 'Accept image, mask, and float32 depth inputs'),
			task('REL-02', 'Run the existing depth-relief producer'),
			task('REL-03', 'Load source, near, mid, and far GLBs into the scene'),
			task('REL-04', 'Persist exact relief input and output digests')
		]
	},
	{
		featureLabel: 'canvas', capability: 'multi_bvh_picking', status: 'WIRED', verificationStatus: 'NOT_VERIFIED',
		owner: 'SpatialBvhManagerV1 + MBVH4',
		nextStep: 'Verify per-mesh ownership, scene refit, and stable identity through the editor lifecycle.',
		subtasks: [
			task('BVH-01', 'Maintain per-mesh BLAS ownership'),
			task('BVH-02', 'Refresh scene BVH after blockout and mesh changes'),
			task('BVH-03', 'Return stable picking identity')
		]
	},
	{
		featureLabel: 'canvas', capability: 'multi_spz_scene_streaming', status: 'PARTIAL', verificationStatus: 'NOT_VERIFIED',
		owner: 'SPZ loader + streamed SOG manifest',
		nextStep: 'Integrate multiple WebGPU splat assets into one revisioned editor timeline.',
		subtasks: [
			task('SPZ-01', 'Import multiple SPZ assets in the dedicated WebGPU viewer'),
			task('SPZ-02', 'Track per-asset hashes and transforms'),
			task('SPZ-03', 'Reject Gaussian splats in unsupported WebGL renderer paths')
		]
	},
	{
		featureLabel: 'html5_visual_playground', capability: 'mesh_lod_resizing', status: 'PARTIAL', verificationStatus: 'NOT_VERIFIED',
		owner: 'N64 texture LOD budget + Three.js scene assets',
		nextStep: 'Generate measured topology-aware geometry and indexed-texture LOD outputs.',
		subtasks: [
			task('LOD-01', 'Load local GLB, OBJ, and FBX under byte and resource limits'),
			task('LOD-02', 'Measure triangle counts and texture memory for near, mid, and far'),
			task('LOD-03', 'Assign catalog mesh and shader drops to scene objects'),
			task('LOD-04', 'Generate actual optimized mesh and texture LOD outputs')
		]
	},
	{
		featureLabel: 'evidence', capability: 'ffmpeg_keyframe_export', status: 'WIRED', verificationStatus: 'NOT_VERIFIED',
		owner: 'scene encoder server export route',
		nextStep: 'Verify exact 8-second and 20-second exports with FFmpeg identity and output digest receipts.',
		subtasks: [
			task('FFX-01', 'Render fixed-FPS frames with selected layer visibility and masks'),
			task('FFX-02', 'Mux selected audio tracks'),
			task('FFX-03', 'Verify 8–20 second duration, FFmpeg identity, and output SHA-256')
		]
	},
	{
		featureLabel: 'evidence', capability: 'scene_asset_revision_persistence', status: 'WIRED', verificationStatus: 'NOT_VERIFIED',
		owner: 'scene_document_revisions + scene_assets + Drizzle routes',
		nextStep: 'Bind the editor project to the canonical case-scoped revision and asset APIs.',
		subtasks: [
			task('REV-01', 'Reuse PostgreSQL 18 scene asset records'),
			task('REV-02', 'Save immutable project revisions through the authorized route'),
			task('REV-03', 'Read back asset and manifest checksums')
		]
	}
];

export const SCENE_EDITOR_LEDGER_SUMMARY_V1 = (() => {
	const subtasks = SCENE_MEDIA_SCAFFOLD_V1.flatMap((feature) => feature.subtasks);
	const wiredCount = SCENE_MEDIA_SCAFFOLD_V1.filter((feature) => feature.status === 'WIRED').length;
	return Object.freeze({
		featureCount: SCENE_MEDIA_SCAFFOLD_V1.length,
		wiredCount,
		partialCount: SCENE_MEDIA_SCAFFOLD_V1.length - wiredCount,
		subtaskCount: subtasks.length,
		verifiedCount: subtasks.filter((subtask) => subtask.verificationStatus === 'PROVEN' && subtask.receiptRefs.length > 0).length,
		traceReceiptCount: subtasks.reduce((count, subtask) => count + subtask.receiptRefs.filter((ref) => ref.startsWith('tracemcp:')).length, 0)
	});
})();
