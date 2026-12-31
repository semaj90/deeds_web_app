import type { CanonicalFeatureLabel } from '$lib/server/atlas/taxonomy/feature-taxonomy-v1.js';

export type SceneMediaScaffoldStatusV1 = 'WIRED' | 'PARTIAL' | 'PROPOSED';

export interface SceneMediaScaffoldFeatureV1 {
	readonly featureLabel: CanonicalFeatureLabel;
	readonly capability: string;
	readonly status: SceneMediaScaffoldStatusV1;
	readonly owner: string;
	readonly nextStep: string;
	readonly subtasks: readonly string[];
}

/** Product-area labels use the existing Atlas taxonomy. Capability names stay local to this scaffold. */
export const SCENE_MEDIA_SCAFFOLD_V1: readonly SceneMediaScaffoldFeatureV1[] = [
	{
		featureLabel: 'html5_visual_playground',
		capability: 'keyframe_video_editing',
		status: 'WIRED',
		owner: 'scene encoder + FreeCut headless reference',
		nextStep: 'Map audio and video edits into a revisioned project manifest.',
		subtasks: ['Keep Who / What / Why / How blockout', 'Add audio and video track records', 'Import and export a FreeCut-compatible edit manifest']
	},
	{
		featureLabel: 'evidence',
		capability: 'audio_timeline_editing',
		status: 'PARTIAL',
		owner: 'scene encoder export route + FFmpeg',
		nextStep: 'Add fade controls and bind audio references to the revisioned edit manifest.',
		subtasks: ['Accept and checksum local audio files', 'Edit source in/out, timeline start, and gain', 'Mux tracks through the existing FFmpeg owner', 'Add fade controls and persist track metadata']
	},
	{
		featureLabel: 'evidence',
		capability: 'image_to_2_5d_reconstruction',
		status: 'PARTIAL',
		owner: 'masked_relief_glb_v1.py + GLB loader',
		nextStep: 'Persist source image, mask, depth, and GLB digests with the project revision.',
		subtasks: ['Accept image, mask, and float32 depth inputs', 'Run the existing depth relief producer', 'Load verified source/near/mid/far GLBs into the scene', 'Save input and output digests in the edit manifest']
	},
	{
		featureLabel: 'canvas',
		capability: 'multi_bvh_picking',
		status: 'WIRED',
		owner: 'SpatialBvhManagerV1 + MBVH4',
		nextStep: 'Add selected-object controls and extend picking to WebGPU splat assets.',
		subtasks: ['Keep per-mesh BLAS ownership', 'Refresh scene BVH after blockout and mesh changes', 'Expose stable pick identity in the viewer']
	},
	{
		featureLabel: 'canvas',
		capability: 'multi_spz_scene_streaming',
		status: 'PARTIAL',
		owner: 'SPZ loader + streamed SOG manifest',
		nextStep: 'Bridge the existing WebGPU SPZ panel into the editor after renderer parity is available.',
		subtasks: ['Drop multiple SPZ files in the dedicated WebGPU viewer', 'Track hashes and transforms per asset', 'Keep WebGL scene encoder from accepting unsupported GaussianSplat objects']
	},
	{
		featureLabel: 'html5_visual_playground',
		capability: 'mesh_lod_resizing',
		status: 'PARTIAL',
		owner: 'N64 texture LOD budget + Three.js scene assets',
		nextStep: 'Connect catalog drags and implement actual topology-preserving resize/export.',
		subtasks: ['Load local GLB, OBJ, and FBX files with byte checks and bounded resources', 'Show measured triangles and texture memory with near/mid/far targets', 'Wire catalog mesh/shader drops into scene assignments', 'Generate actual mesh and texture LOD outputs']
	},
	{
		featureLabel: 'evidence',
		capability: 'ffmpeg_keyframe_export',
		status: 'WIRED',
		owner: 'scene encoder server export route',
		nextStep: 'Record keyframe timestamps, audio mux details, and output digest.',
		subtasks: ['Render a fixed-FPS frame sequence', 'Mux selected audio tracks', 'Record FFmpeg identity and output SHA-256']
	},
	{
		featureLabel: 'evidence',
		capability: 'scene_asset_revision_persistence',
		status: 'WIRED',
		owner: 'scene_document_revisions + scene_assets + Drizzle routes',
		nextStep: 'Bind editor draft tracks to the existing case and scene revision APIs.',
		subtasks: ['Reuse PostgreSQL 18 scene asset records', 'Save immutable manifest revisions through the current route', 'Read back asset and manifest checksums before marking saved']
	}
];
