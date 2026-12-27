/**
 * Readback state of MESH_SURFACE markers: does the marker still point at the same surface?
 * Read-only. The verdict itself is evaluateMarkerAnchorV1; this resolves what it compares against.
 *
 * "Current model" = the newest GLB registered for the same case and scene as the marker's asset.
 * No lineage between assets is recorded, so this assumes one model per scene.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { evidence } from '../db/schema-postgres.js';
import { sceneAssets } from '../db/schema/scene-assets.js';
import { normalizeSha256 } from '../features/evidence/evidence-revision-v1.js';
import type { MarkerAnchor } from '../scene-markers/marker-anchor-v1.js';
import { evaluateMarkerAnchorV1, type MarkerAnchorStateV1, type MeshAssetRefV1 } from './marker-anchor-binding-v1.js';

export type MeshMarkerReadingV1 = {
	markerId: string;
	evidenceId: string;
	anchor: Extract<MarkerAnchor, { kind: 'MESH_SURFACE' }>;
	meshAsset: MeshAssetRefV1 | null;
	sourceRevision: string | null;
};

export type MeshMarkerStateV1 = { state: MarkerAnchorStateV1; reasons: string[] };

export type MeshMarkerStateDeps = {
	/** Triangle count per mesh id of a stored GLB; null when the case has no such asset. */
	meshTriangles?: (ref: MeshAssetRefV1 & { caseId: string }) => Promise<ReadonlyMap<string, number> | null>;
};

// Structural type: the app client and a test stand-in both satisfy this.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reader = { select: (...args: any[]) => any };

const storedMeshTriangles: NonNullable<MeshMarkerStateDeps['meshTriangles']> = async (ref) =>
	(await import('./mesh-asset-triangles-v1.js')).loadMeshTriangleCountsV1(ref);

/** One state per reading, keyed by marker id. Anything that cannot be read is never CURRENT. */
export async function readMeshMarkerStatesV1(
	db: Reader,
	caseId: string,
	readings: readonly MeshMarkerReadingV1[],
	deps: MeshMarkerStateDeps = {}
): Promise<Map<string, MeshMarkerStateV1>> {
	const states = new Map<string, MeshMarkerStateV1>();
	if (!readings.length) return states;

	let assets: { assetId: string; sceneId: string; sha256: string }[] = [];
	const revisions = new Map<string, string | null>();
	try {
		assets = await db
			.select({ assetId: sceneAssets.assetId, sceneId: sceneAssets.sceneId, sha256: sceneAssets.sha256 })
			.from(sceneAssets)
			.where(and(eq(sceneAssets.caseId, caseId), eq(sceneAssets.format, 'GLB')))
			.orderBy(desc(sceneAssets.createdAt), desc(sceneAssets.assetId));
		const rows: { id: string; hash: string | null }[] = await db
			.select({ id: evidence.id, hash: evidence.hash })
			.from(evidence)
			.where(and(eq(evidence.caseId, caseId), inArray(evidence.id, [...new Set(readings.map((r) => r.evidenceId))]), isNull(evidence.deletedAt)));
		for (const row of rows) revisions.set(row.id, normalizeSha256(row.hash));
	} catch (cause) {
		console.error('[mesh-marker-state] read failed', cause instanceof Error ? cause.name : 'unknown');
	}

	// Each stored model is counted once, however many markers sit on it.
	const counted = new Map<string, Promise<ReadonlyMap<string, number> | null>>();
	const countsFor = (ref: MeshAssetRefV1) => {
		let pending = counted.get(ref.assetId);
		if (!pending) {
			pending = (deps.meshTriangles ?? storedMeshTriangles)({ caseId, ...ref }).catch(() => null);
			counted.set(ref.assetId, pending);
		}
		return pending;
	};

	for (const reading of readings) {
		const ref = reading.meshAsset;
		const own = ref && assets.find((a) => a.assetId === ref.assetId && a.sha256 === ref.assetSha256);
		const newest = own ? assets.find((a) => a.sceneId === own.sceneId) : undefined;
		const meshId = reading.anchor.meshId;
		let currentMesh: { assetId: string; assetSha256: string; meshId: string; triangleCount: number } | null = null;
		if (ref && own && newest) {
			if (newest.assetId !== own.assetId) {
				// Replaced: the verdict is STALE before any triangle is looked at, so storage is not read.
				currentMesh = { assetId: newest.assetId, assetSha256: newest.sha256, meshId, triangleCount: 0 };
			} else {
				const counts = await countsFor(ref);
				if (counts) {
					currentMesh = { ...ref, meshId: counts.has(meshId) ? meshId : '', triangleCount: counts.get(meshId) ?? 0 };
				}
			}
		}
		states.set(reading.markerId, evaluateMarkerAnchorV1(
			{
				anchor: reading.anchor,
				sourceRevision: normalizeSha256(reading.sourceRevision) ?? reading.sourceRevision,
				meshAsset: ref
			},
			{ mediaKind: 'MESH_ONLY', currentSourceRevision: revisions.get(reading.evidenceId) ?? null, currentMesh }
		));
	}
	return states;
}
