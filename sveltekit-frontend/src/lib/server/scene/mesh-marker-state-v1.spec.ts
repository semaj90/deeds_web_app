/**
 * Readback state of mesh markers. The database is a stand-in: no real rows are read or written.
 */
import { describe, expect, it, vi } from 'vitest';
import { sceneAssets } from '../db/schema/scene-assets.js';
import { readMeshMarkerStatesV1, type MeshMarkerReadingV1 } from './mesh-marker-state-v1.js';

const CASE_ID = 'c1111111-1111-4111-8111-111111111111';
const EVIDENCE_ID = 'e1111111-1111-4111-8111-111111111111';
const OLD_ASSET = { assetId: 'a1111111-1111-4111-8111-111111111111', sceneId: 'room', sha256: 'a'.repeat(64) };
const NEW_ASSET = { assetId: 'a2222222-2222-4222-8222-222222222222', sceneId: 'room', sha256: 'b'.repeat(64) };
const EVIDENCE_HASH = 'e'.repeat(64);

/** `assets` is newest first, as the real query orders them. */
function fakeDb(assets: (typeof OLD_ASSET)[], hashes: { id: string; hash: string | null }[] = [{ id: EVIDENCE_ID, hash: EVIDENCE_HASH }]) {
	const select = vi.fn(() => ({
		from: (table: unknown) => ({
			where: () => (table === sceneAssets ? { orderBy: async () => assets } : Promise.resolve(hashes))
		})
	}));
	return { select };
}

function reading(markerId: string, patch: { meshId?: string; triangleIndex?: number } & Partial<Omit<MeshMarkerReadingV1, 'anchor'>> = {}): MeshMarkerReadingV1 {
	const { meshId = 'node:0:0', triangleIndex = 3, ...rest } = patch;
	return {
		markerId,
		evidenceId: EVIDENCE_ID,
		anchor: { kind: 'MESH_SURFACE', meshId, triangleIndex, barycentric: [0.2, 0.3, 0.5] },
		meshAsset: { assetId: OLD_ASSET.assetId, assetSha256: OLD_ASSET.sha256 },
		sourceRevision: `sha256:${EVIDENCE_HASH}`,
		...rest
	};
}

const twelveTriangles = () => vi.fn(async () => new Map([['node:0:0', 12]]) as ReadonlyMap<string, number>);

describe('readMeshMarkerStatesV1', () => {
	it('reads CURRENT when the model, triangle and evidence are unchanged, loading each model once', async () => {
		const meshTriangles = twelveTriangles();
		const states = await readMeshMarkerStatesV1(fakeDb([OLD_ASSET]), CASE_ID, [reading('m1'), reading('m2', { triangleIndex: 11 })], { meshTriangles });
		expect(states.get('m1')).toEqual({ state: 'CURRENT', reasons: [] });
		expect(states.get('m2')).toEqual({ state: 'CURRENT', reasons: [] });
		expect(meshTriangles).toHaveBeenCalledTimes(1);
		expect(meshTriangles).toHaveBeenCalledWith({ caseId: CASE_ID, assetId: OLD_ASSET.assetId, assetSha256: OLD_ASSET.sha256 });
	});

	it('reads STALE after a newer model for the same scene, without reading storage', async () => {
		const meshTriangles = twelveTriangles();
		const states = await readMeshMarkerStatesV1(fakeDb([NEW_ASSET, OLD_ASSET]), CASE_ID, [reading('m1')], { meshTriangles });
		expect(states.get('m1')).toEqual({ state: 'STALE', reasons: ['MESH_REVISION_CHANGED'] });
		expect(meshTriangles).not.toHaveBeenCalled();
	});

	it('ignores a newer model that belongs to another scene', async () => {
		const states = await readMeshMarkerStatesV1(fakeDb([{ ...NEW_ASSET, sceneId: 'hallway' }, OLD_ASSET]), CASE_ID, [reading('m1')], { meshTriangles: twelveTriangles() });
		expect(states.get('m1')?.state).toBe('CURRENT');
	});

	it('reads STALE when the evidence revision has changed', async () => {
		const db = fakeDb([OLD_ASSET], [{ id: EVIDENCE_ID, hash: 'f'.repeat(64) }]);
		const states = await readMeshMarkerStatesV1(db, CASE_ID, [reading('m1')], { meshTriangles: twelveTriangles() });
		expect(states.get('m1')).toEqual({ state: 'STALE', reasons: ['SOURCE_REVISION_CHANGED'] });
	});

	it('reads INVALID for a mesh or triangle the model does not have', async () => {
		const states = await readMeshMarkerStatesV1(
			fakeDb([OLD_ASSET]),
			CASE_ID,
			[reading('mesh', { meshId: 'node:9:0' }), reading('triangle', { triangleIndex: 12 })],
			{ meshTriangles: twelveTriangles() }
		);
		expect(states.get('mesh')).toEqual({ state: 'INVALID', reasons: ['MESH_ID_NOT_IN_ASSET'] });
		expect(states.get('triangle')).toEqual({ state: 'INVALID', reasons: ['TRIANGLE_INDEX_OUT_OF_RANGE'] });
	});

	it('never reads CURRENT when something is missing', async () => {
		const meshTriangles = twelveTriangles();
		const states = await readMeshMarkerStatesV1(
			fakeDb([OLD_ASSET]),
			CASE_ID,
			[
				reading('no-asset-ref', { meshAsset: null }),
				reading('unknown-asset', { meshAsset: { assetId: OLD_ASSET.assetId, assetSha256: NEW_ASSET.sha256 } }),
				reading('no-revision', { sourceRevision: null })
			],
			{ meshTriangles }
		);
		expect(states.get('no-asset-ref')).toEqual({ state: 'UNVERIFIABLE', reasons: ['MESH_ASSET_REF_MISSING'] });
		expect(states.get('unknown-asset')).toEqual({ state: 'UNVERIFIABLE', reasons: ['CURRENT_MESH_UNRESOLVED'] });
		expect(states.get('no-revision')).toEqual({ state: 'UNVERIFIABLE', reasons: ['ANCHOR_SOURCE_REVISION_MISSING'] });
	});

	it('reads UNVERIFIABLE when the evidence is gone, the model cannot be loaded or the query fails', async () => {
		const gone = await readMeshMarkerStatesV1(fakeDb([OLD_ASSET], []), CASE_ID, [reading('m1')], { meshTriangles: twelveTriangles() });
		expect(gone.get('m1')?.state).toBe('UNVERIFIABLE');

		const unreadable = await readMeshMarkerStatesV1(fakeDb([OLD_ASSET]), CASE_ID, [reading('m1')], {
			meshTriangles: async () => { throw new Error('storage down'); }
		});
		expect(unreadable.get('m1')).toEqual({ state: 'UNVERIFIABLE', reasons: ['CURRENT_MESH_UNRESOLVED'] });

		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const broken = { select: () => { throw new Error('database down'); } };
		const failed = await readMeshMarkerStatesV1(broken, CASE_ID, [reading('m1')], { meshTriangles: twelveTriangles() });
		expect(failed.get('m1')?.state).toBe('UNVERIFIABLE');
		logged.mockRestore();
	});

	it('asks nothing of the database when there are no mesh markers', async () => {
		const db = fakeDb([OLD_ASSET]);
		expect(await readMeshMarkerStatesV1(db, CASE_ID, [])).toEqual(new Map());
		expect(db.select).not.toHaveBeenCalled();
	});
});
