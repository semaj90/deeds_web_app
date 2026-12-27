/**
 * Read-only scene snapshot for the Noir crime-scene view. Loaded fresh on every request (never
 * cached) so a saved marker move is visible on the next load. Fields the database does not
 * record are returned as null; nothing is invented.
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { cases, evidence } from '$lib/server/db/schema-postgres.js';
import { sceneMarkers } from '$lib/server/db/schema/scene-markers.js';
import { sceneAssets } from '$lib/server/db/schema/scene-assets.js';
import { normalizeSha256 } from '$lib/server/features/evidence/evidence-revision-v1.js';
import type { MarkerAnchorStateV1 } from '$lib/server/scene/marker-anchor-binding-v1.js';
import { readMeshMarkerStatesV1 } from '$lib/server/scene/mesh-marker-state-v1.js';

export interface SceneMarkerSnapshot {
	id: string;
	sceneKey: string;
	markerKey: string;
	label: string | null;
	posX: number;
	posY: number;
	posZ: number;
	revision: number;
	evidenceId: string;
	evidenceTitle: string;
	evidenceHash: string | null;
	evidenceAddedAt: string | null;
	evidenceVerified: boolean;
	/** Set only for markers placed on a model: whether they still point at the same surface. */
	anchorState?: MarkerAnchorStateV1;
}

export interface SceneSnapshot {
	caseNumber: string | null;
	markers: SceneMarkerSnapshot[];
	/** Newest stored model of the case, to show in the 3D view. */
	model: { sceneId: string; assetId: string; sha256: string } | null;
	/** Current `sha256:` revision per exhibit, recorded on a marker placed on the model. */
	evidenceRevisions: Record<string, string>;
}

export async function loadSceneSnapshot(caseId: string): Promise<SceneSnapshot | null> {
	try {
		const [caseRow] = await db
			.select({ caseNumber: cases.caseNumber })
			.from(cases)
			.where(eq(cases.id, caseId))
			.limit(1);
		if (!caseRow) return null;

		const rows = await db
			.select({
				id: sceneMarkers.id,
				sceneKey: sceneMarkers.sceneKey,
				markerKey: sceneMarkers.markerKey,
				label: sceneMarkers.label,
				posX: sceneMarkers.posX,
				posY: sceneMarkers.posY,
				posZ: sceneMarkers.posZ,
				revision: sceneMarkers.revision,
				evidenceId: evidence.id,
				evidenceTitle: evidence.title,
				evidenceHash: evidence.hash,
				evidenceUploadedAt: evidence.uploadedAt,
				evidenceVerified: evidence.verified,
				anchorKind: sceneMarkers.anchorKind,
				meshId: sceneMarkers.meshId,
				triangleIndex: sceneMarkers.triangleIndex,
				barycentric: sceneMarkers.barycentric,
				meshAssetId: sceneMarkers.meshAssetId,
				meshAssetSha256: sceneMarkers.meshAssetSha256,
				sourceRevision: sceneMarkers.sourceRevision
			})
			.from(sceneMarkers)
			.innerJoin(evidence, eq(evidence.id, sceneMarkers.evidenceId))
			.where(and(eq(sceneMarkers.caseId, caseId), isNull(sceneMarkers.deletedAt)))
			.orderBy(asc(sceneMarkers.sceneKey), asc(sceneMarkers.markerKey))
			.limit(200);

		const states = await readMeshMarkerStatesV1(db, caseId, rows.flatMap((row) =>
			row.anchorKind === 'MESH_SURFACE' && row.meshId !== null && row.triangleIndex !== null && row.barycentric !== null
				? [{
					markerId: row.id,
					evidenceId: row.evidenceId,
					anchor: { kind: 'MESH_SURFACE' as const, meshId: row.meshId, triangleIndex: row.triangleIndex, barycentric: row.barycentric },
					meshAsset: row.meshAssetId && row.meshAssetSha256 ? { assetId: row.meshAssetId, assetSha256: row.meshAssetSha256 } : null,
					sourceRevision: row.sourceRevision
				}]
				: []));

		const [model] = await db
			.select({ sceneId: sceneAssets.sceneId, assetId: sceneAssets.assetId, sha256: sceneAssets.sha256 })
			.from(sceneAssets)
			.where(and(eq(sceneAssets.caseId, caseId), eq(sceneAssets.format, 'GLB')))
			.orderBy(desc(sceneAssets.createdAt), desc(sceneAssets.assetId))
			.limit(1);
		const hashes = await db
			.select({ id: evidence.id, hash: evidence.hash })
			.from(evidence)
			.where(and(eq(evidence.caseId, caseId), isNull(evidence.deletedAt)));

		return {
			caseNumber: caseRow.caseNumber ?? null,
			model: model ?? null,
			evidenceRevisions: Object.fromEntries(hashes.flatMap((row) => {
				const revision = normalizeSha256(row.hash);
				return revision ? [[row.id, revision]] : [];
			})),
			markers: rows.map((row) => ({
				id: row.id,
				sceneKey: row.sceneKey,
				markerKey: row.markerKey,
				label: row.label ?? null,
				posX: row.posX,
				posY: row.posY,
				posZ: row.posZ,
				revision: row.revision,
				evidenceId: row.evidenceId,
				evidenceTitle: row.evidenceTitle,
				evidenceHash: row.evidenceHash ?? null,
				evidenceAddedAt: row.evidenceUploadedAt ? new Date(row.evidenceUploadedAt).toISOString() : null,
				evidenceVerified: row.evidenceVerified === true,
				...(states.has(row.id) ? { anchorState: states.get(row.id)?.state } : {})
			}))
		};
	} catch (cause) {
		console.error('[scene-snapshot] load failed', cause instanceof Error ? cause.name : 'unknown');
		return null;
	}
}
