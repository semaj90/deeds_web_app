// Fake transaction: checks the writer's branching, not the SQL against PostgreSQL.
import { describe, expect, it, vi } from 'vitest';
import { CommandReuseError, MarkerMeshGeometryError, MarkerSourceMismatchError, MeshAssetMismatchError, createMarker, moveMarker } from './move-marker.js';

const meshAsset = { assetId: '11111111-1111-4111-8111-111111111111', assetSha256: 'a'.repeat(64) };
const anchor = { kind: 'MESH_SURFACE' as const, meshId: 'wall', triangleIndex: 3, barycentric: [0.2, 0.3, 0.5] as [number, number, number] };
const base = {
	caseId: 'fc0277ba-9d09-4d52-8d74-f16db1a678ce',
	sceneKey: 'scene',
	markerId: 'e34b1acf-8f1c-41c2-94e4-a13bf0a2d7c6',
	evidenceId: '7da89ae6-f7d2-45e9-81ce-28854fe4ce6a',
	commandId: '8ca47457-8adc-4e5a-a6df-e9154c6c64c9',
	position: { x: 1, y: 2, z: 3 },
	userId: 7
};

/** Stands in for the stored GLB: one mesh, `wall`, with four triangles (0 to 3). */
const deps = { meshTriangles: vi.fn(async () => new Map([['wall', 4]])) };

/** `selects` are returned in the order the writer runs its queries. */
function fakeDb(selects: unknown[][], assetRows: unknown[] = []) {
	const written: Record<string, any>[] = [];
	const chain = (rows: unknown[]) => {
		const query: any = { from: () => query, where: () => query, limit: () => query, for: () => query };
		query.then = (resolve: (value: unknown[]) => unknown) => resolve(rows);
		return query;
	};
	const tx = {
		select: vi.fn(() => chain(selects.shift() ?? [])),
		execute: vi.fn(async () => ({ rows: assetRows })),
		insert: vi.fn(() => ({
			values: (row: Record<string, unknown>) => {
				written.push(row);
				return { returning: async () => [{ id: 'event-1' }] };
			}
		})),
		update: vi.fn(() => ({
			set: (row: Record<string, unknown>) => {
				written.push(row);
				return { where: () => ({ returning: async () => [{ revision: 2 }] }) };
			}
		}))
	};
	return { tx, written, db: { transaction: <T>(fn: (t: any) => Promise<T>) => fn(tx) } };
}

const create = { ...base, label: null, anchor, meshAsset };
const evidenceRow = [{ hash: null, mimeType: 'model/gltf-binary', fileType: null }];

describe('marker mesh asset reference', () => {
	it('writes the reference to the row and the event when the asset matches', async () => {
		const fake = fakeDb([[], evidenceRow], [{}]);
		await createMarker(fake.db, create, deps);
		expect(fake.written[0]).toMatchObject({ meshAssetId: meshAsset.assetId, meshAssetSha256: meshAsset.assetSha256 });
		expect(fake.written[1].payload.meshAsset).toEqual(meshAsset);
	});

	it('writes nothing when the case has no such asset', async () => {
		const fake = fakeDb([[], evidenceRow], []);
		await expect(createMarker(fake.db, create, deps)).rejects.toBeInstanceOf(MeshAssetMismatchError);
		expect(fake.written).toEqual([]);
	});

	it('rejects a reference without a mesh surface anchor before querying assets', async () => {
		const fake = fakeDb([[], evidenceRow], [{}]);
		await expect(createMarker(fake.db, { ...create, anchor: null }, deps)).rejects.toBeInstanceOf(MeshAssetMismatchError);
		expect(fake.tx.execute).not.toHaveBeenCalled();
	});

	it('rejects a replayed create that names a different asset', async () => {
		const prior = {
			eventType: 'MARKER_CREATED', markerId: base.markerId, caseId: base.caseId, sceneKey: base.sceneKey,
			aggregateRevision: 1,
			payload: { position: base.position, evidenceId: base.evidenceId, label: null, anchor, meshAsset }
		};
		const other = { ...meshAsset, assetSha256: 'b'.repeat(64) };
		await expect(createMarker(fakeDb([[prior]]).db, { ...create, meshAsset: other }, deps)).rejects.toBeInstanceOf(CommandReuseError);
	});

	it('keeps the stored reference on a position-only move and clears it on a new anchor without one', async () => {
		const marker = { evidenceId: base.evidenceId, revision: 1, anchorKind: 'MESH_SURFACE', sourceRevision: null };
		const move = { ...base, expectedRevision: 1 };

		const kept = fakeDb([[], [marker]]);
		await moveMarker(kept.db, move);
		expect(kept.written[0]).not.toHaveProperty('meshAssetId');

		const replaced = fakeDb([[], [marker]]);
		await moveMarker(replaced.db, { ...move, anchor });
		expect(replaced.written[0]).toMatchObject({ meshAssetId: null, meshAssetSha256: null });
	});

	it.each([
		['a mesh id the file does not have', { meshId: 'floor' }, 'MARKER_MESH_ID_NOT_IN_ASSET'],
		['a triangle number past the end of the mesh', { triangleIndex: 4 }, 'MARKER_TRIANGLE_INDEX_OUT_OF_RANGE']
	])('writes nothing on create or move for %s', async (_name, change, code) => {
		const bad = { ...anchor, ...change };

		const created = fakeDb([[], evidenceRow], [{}]);
		await expect(createMarker(created.db, { ...create, anchor: bad }, deps)).rejects.toMatchObject({ code });
		expect(created.written).toEqual([]);

		const marker = { evidenceId: base.evidenceId, revision: 1, anchorKind: 'MESH_SURFACE', sourceRevision: null };
		const moved = fakeDb([[], [marker]], [{}]);
		await expect(moveMarker(moved.db, { ...base, expectedRevision: 1, anchor: bad, meshAsset }, deps))
			.rejects.toBeInstanceOf(MarkerMeshGeometryError);
		expect(moved.written).toEqual([]);
	});

	it('writes nothing when the stored model cannot be read, but still replays a committed create', async () => {
		const down = { meshTriangles: async () => { throw new Error('SCENE_ASSET_READBACK_MISMATCH'); } };
		const fresh = fakeDb([[], evidenceRow], [{}]);
		await expect(createMarker(fresh.db, create, down)).rejects.toThrow('SCENE_ASSET_READBACK_MISMATCH');
		expect(fresh.written).toEqual([]);

		const prior = {
			eventType: 'MARKER_CREATED', markerId: base.markerId, caseId: base.caseId, sceneKey: base.sceneKey,
			aggregateRevision: 1,
			payload: { position: base.position, evidenceId: base.evidenceId, label: null, anchor, meshAsset }
		};
		await expect(createMarker(fakeDb([[prior]]).db, create, down)).resolves.toMatchObject({ replayed: true });
	});
});

describe('marker video frame reference', () => {
	const revision = `sha256:${'c'.repeat(64)}`;
	const videoFrame = { sourceRevision: revision, frameIndex: 42, framePtsUs: 1_400_000 };
	const uv = { kind: 'IMAGE_UV' as const, u: 0.25, v: 0.75 };
	const onVideo = {
		...base, label: null, anchor: uv, position: { x: 0.25, y: 0.75, z: 0 },
		sourceRevision: revision, sourceSha256: revision, videoFrame
	};
	const sample = (frameIndex: number, timestampMs: number) => ({ frameIndex, timestampMs, sourceRevision: revision, analysisRevision: 'run-1' });
	const analysis = (overrides: Record<string, unknown> = {}) => ({ videoAnalysis: {
		schema: 'atlas.video-analysis.v1', sourceRevision: revision, analysisRevision: 'run-1',
		frames: [sample(42, 1400), sample(43, 1500)], ...overrides } });
	const source = (mimeType: string, aiAnalysis: unknown = analysis()) => [{ hash: revision, mimeType, fileType: null, aiAnalysis }];

	it('writes the frame to the row and the event for a video exhibit', async () => {
		const fake = fakeDb([[], source('video/mp4')]);
		await createMarker(fake.db, onVideo);
		expect(fake.written[0]).toMatchObject({ frameIndex: 42, framePtsUs: 1_400_000 });
		expect(fake.written[1].payload.videoFrame).toEqual(videoFrame);
	});

	it.each([
		['a video anchor without a frame', 'video/mp4', { videoFrame: undefined }],
		['a still image with a frame', 'image/png', {}],
		['a frame from another revision', 'video/mp4', { videoFrame: { ...videoFrame, sourceRevision: `sha256:${'d'.repeat(64)}` } }],
		['a frame on a non-image anchor', 'video/mp4', { anchor: null }]
	])('writes nothing for %s', async (_name, mimeType, change) => {
		const fake = fakeDb([[], source(mimeType)]);
		await expect(createMarker(fake.db, { ...onVideo, ...change })).rejects.toBeInstanceOf(MarkerSourceMismatchError);
		expect(fake.written).toEqual([]);
	});

	it.each([
		['a frame number that was not sampled', analysis(), { frameIndex: 41 }],
		['a time that does not belong to the frame', analysis(), { framePtsUs: 1_500_000 }],
		['a video with no analysis', null, {}],
		['an analysis of another file revision', analysis({ sourceRevision: `sha256:${'d'.repeat(64)}` }), {}],
		['frames left over from an earlier run', analysis({ analysisRevision: 'run-2' }), {}]
	])('writes nothing for %s', async (_name, aiAnalysis, change) => {
		const fake = fakeDb([[], source('video/mp4', aiAnalysis)]);
		await expect(createMarker(fake.db, { ...onVideo, videoFrame: { ...videoFrame, ...change } })).rejects.toBeInstanceOf(MarkerSourceMismatchError);
		expect(fake.written).toEqual([]);
	});

	it('moves a video marker to another frame', async () => {
		const marker = { evidenceId: base.evidenceId, revision: 1, anchorKind: 'IMAGE_UV', sourceRevision: revision };
		const fake = fakeDb([[], [marker], source('video/mp4')]);
		const { label: _label, ...move } = onVideo;
		await moveMarker(fake.db, { ...move, expectedRevision: 1, videoFrame: { ...videoFrame, frameIndex: 43, framePtsUs: 1_500_000 } });
		expect(fake.written[0]).toMatchObject({ frameIndex: 43, framePtsUs: 1_500_000 });
	});
});
