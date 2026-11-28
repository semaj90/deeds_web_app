/**
 * End-to-End Scene Layout Persistence & Gemma 4 Prefill Bridge (v1).
 *
 * Connects:
 *   SceneLayoutManifestV1 -> SeaweedFS S3 (atlas-artifacts)
 *   -> PG18 scene_document_revisions (via appendSceneDocumentRevisionV1, fail-closed on SCENE_PERSISTENCE_ENABLED)
 *   -> Deterministic spatial context fragment for Gemma 4 (:8090) Prefill Middleware.
 */
import type { ColdObjectStorePort } from '@deeds/parent-atlas';
import {
	evaluateDestructiblesAtTimeV1,
	evaluateVideoTracksAtTimeV1,
} from '../../../client/scenes/scene-timeline-evaluator-v1.js';
import {
	buildPs1OrderingTablePacketsV1,
	saveSceneLayoutToSeaweedV1,
	type SceneLayoutManifestV1,
} from './scene-layout-seaweedfs-v1.js';

export interface SpatialPrefillContextV1 {
	schema: 'atlas.scene-spatial-prefill.v1';
	caseId: string;
	revisionSha256: string;
	renderPolicy: SceneLayoutManifestV1['render_policy'];
	tMs: number;
	orderedPacketCount: number;
	promptFragment: string;
	canonicalAuthority: false;
}

export function buildSpatialContextPromptFragmentV1(
	layout: SceneLayoutManifestV1 & { revision_sha256: string },
	tMs = 0,
): SpatialPrefillContextV1 {
	const packets = buildPs1OrderingTablePacketsV1(layout);
	const actors = evaluateVideoTracksAtTimeV1(layout.video_tracks, tMs);
	const destructibles = evaluateDestructiblesAtTimeV1(layout.destructibles ?? [], tMs);
	const lines = [
		`[SCENE case=${layout.case_id} rev=${layout.revision_sha256} policy=${layout.render_policy} t_ms=${tMs}]`,
		`camera: pos=[${layout.camera.pos.join(',')}] target=[${layout.camera.target.join(',')}] fov=${layout.camera.fov}`,
		...layout.static_evidence.map(
			(ev) => `evidence ${ev.id}: asset=${ev.asset_key} pos=[${ev.pos.join(',')}] lut=${ev.lut_byte}`,
		),
		...actors.map(
			(ac) => `actor ${ac.id}: pos=[${ac.position.map((n) => n.toFixed(2)).join(',')}] yaw=${ac.yawRad.toFixed(2)}`,
		),
		...destructibles.map((d) => `destructible ${d.id}: state=${d.state} asset=${d.assetKey}`),
	];
	return {
		schema: 'atlas.scene-spatial-prefill.v1',
		caseId: layout.case_id,
		revisionSha256: layout.revision_sha256,
		renderPolicy: layout.render_policy,
		tMs,
		orderedPacketCount: packets.length,
		promptFragment: lines.join('\n'),
		canonicalAuthority: false,
	};
}

export async function persistSceneLayoutEndToEndV1(args: {
	store: ColdObjectStorePort;
	bucket?: string;
	layout: SceneLayoutManifestV1;
	scenePersistenceEnabled: boolean;
	persistPg18Revision?: (saved: {
		objectKey: string;
		revisionSha256: string;
		bytesWritten: number;
	}) => Promise<{ revision: number }>;
}) {
	if (!args.scenePersistenceEnabled) {
		throw new Error('SCENE_PERSISTENCE_DISABLED');
	}
	const saved = await saveSceneLayoutToSeaweedV1({
		store: args.store,
		bucket: args.bucket,
		layout: args.layout,
	});
	const pg = args.persistPg18Revision ? await args.persistPg18Revision(saved) : { revision: 1 };
	return {
		...saved,
		pgRevision: pg.revision,
	};
}
