import { describe, expect, it, vi, beforeEach } from 'vitest';
import { appendSceneDocumentRevisionV1, readSceneDocumentRevisionV1, sceneRevisionCommandV1Schema } from './scene-document-revisions-v1.js';
import { sceneAssets } from './db/schema/scene-assets.js';
import { evidence } from './db/schema-postgres.js';
import { sceneDocumentRevisions } from './db/schema/scene-document-revisions.js';
import { saveSceneManifestRevisionV1, fetchSceneRevisionV1 } from '$lib/splat/scene-persistence-client-v1.js';
import { createSceneCalibrationV1, createSceneQualityReceiptV1, sceneDocumentV1Schema, SPZ_DECODER_REVISION_V1, SPZ_GAUSSIAN_REPRESENTATION_REVISION_V1 } from '$lib/splat/scene-document-v1.js';
import { spzMarkerSizesForSourceV1, withSpzMarkerSizeV1 } from '$lib/splat/spz-marker-sizing-v1.js';
import type { CalibrationAnchor } from '$lib/splat/calibration.js';

// Fake database for the save path. No real connection: the case/scene writes go to an in-memory list.
// `select` is told apart by whether the query was ordered (head lookup) or not (command replay lookup).
type Row = Record<string, any>;
interface FakeState { revisions: Row[]; assets: Row[]; evidence: Row[] }

function selectChain(state: FakeState) {
	let table: unknown;
	let ordered = false;
	const chain: any = {
		from(t: unknown) { table = t; return chain; },
		where() { return chain; },
		orderBy() { ordered = true; return chain; },
		limit() { return chain; },
		for() { return chain; },
		then(resolve: (rows: unknown[]) => unknown, reject: (e: unknown) => unknown) {
			let rows: unknown[] = [];
			if (table === sceneAssets) rows = state.assets;
			else if (table === evidence) rows = state.evidence;
			else if (table === sceneDocumentRevisions && ordered) rows = state.revisions.slice(-1);
			return Promise.resolve(rows).then(resolve, reject);
		}
	};
	return chain;
}

function makeDatabase(state: FakeState) {
	return {
		select: () => selectChain(state),
		transaction: async (callback: (tx: any) => Promise<unknown>) => callback({
			execute: async () => undefined,
			select: () => selectChain(state),
			insert: (table: unknown) => ({
				values: (value: Row) => ({
					returning: async () => {
						if (table === sceneDocumentRevisions) state.revisions.push(value);
						return [value];
					}
				})
			})
		})
	};
}

const caseId = '11111111-1111-4111-8111-111111111111';
const sceneId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '55555555-5555-4555-8555-555555555555';
const assetId = '33333333-3333-4333-8333-333333333333';
const m1 = '66666666-6666-4666-8666-666666666661';
const m2 = '66666666-6666-4666-8666-666666666662';
const sourceSha = 'a'.repeat(64);
const sourceRevision = `sha256:${sourceSha}`;
const assetSha = '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a';

const at = (id: string, x: number, y: number, z: number): CalibrationAnchor => ({ id, splat: [x, y, z], worldM: [x, y, z] });
const anchors = [at('a', 0, 0, 0), at('b', 10, 0, 0), at('c', 0, 10, 0)];

function baseManifest(revision: number, parentManifestSha256: string | null, extra: Record<string, unknown> = {}) {
	return {
		schema: 'parent-atlas.scene-document.v1' as const,
		sceneId,
		caseId,
		status: 'HYPOTHESIS' as const,
		revision,
		parentManifestSha256,
		createdAt: '2026-12-30T12:00:00.000Z',
		coordinateFrame: 'GLTF_Y_UP_METERS' as const,
		objects: [],
		animations: [],
		evidenceSources: [{ evidenceId, sourceRevision, format: 'SPZ' as const, coordinateSystem: 'RUB' as const, decoderRevision: SPZ_DECODER_REVISION_V1, representationRevision: SPZ_GAUSSIAN_REPRESENTATION_REVISION_V1 }],
		assets: [{ assetId, format: 'GLB' as const, sha256: assetSha, bytes: 4, role: 'DERIVED' as const }],
		calibration: createSceneCalibrationV1({ sourceSha256: sourceSha, anchors, toleranceM: 0.02 }),
		quality: createSceneQualityReceiptV1({ derivedAssetBytes: 4, triangleCount: 0 }),
		...extra
	};
}

let state: FakeState;

/** Routes client fetches to the real server append/read owners over the fake database. */
function wireFetch() {
	const database = makeDatabase(state);
	return vi.fn(async (_url: string, init?: RequestInit) => {
		if (init?.method === 'POST') {
			const command = sceneRevisionCommandV1Schema.parse(JSON.parse(String(init.body)));
			const result = await appendSceneDocumentRevisionV1({ caseId, sceneId, actorId: 1, command }, database as any);
			return new Response(JSON.stringify({ success: true, data: result, message: 'Saved' }), { status: 201 });
		}
		const row = await readSceneDocumentRevisionV1({ caseId, sceneId }, database as any);
		const data = row ? { revision: row.revision, manifestSha256: row.manifestSha256, manifest: row.manifest } : null;
		return new Response(JSON.stringify({ success: true, data, message: 'OK' }), { status: 200 });
	});
}

beforeEach(() => {
	state = {
		revisions: [],
		assets: [{ assetId, sha256: assetSha, byteLength: 4, format: 'GLB' }],
		evidence: [{ id: evidenceId, caseId, hash: sourceSha, aiAnalysis: null }]
	};
});

describe('SPZ marker size save path', () => {
	it('keeps a per-marker size through save and reload, and keeps the other manifest fields', async () => {
		const fetcher = wireFetch();
		const first = baseManifest(1, null, {
			spzMarkerSizes: withSpzMarkerSizeV1(undefined, { markerId: m1, evidenceId, sourceRevision, sizeMeters: 0.5 })
		});
		await saveSceneManifestRevisionV1({ caseId, sceneId, expectedRevision: 0, commandId: '77777777-7777-4777-8777-777777777771', manifest: first, fetcher });

		// Same flow as EvidenceSpzViewer.saveMarkerSize: read head, add one marker, append next revision.
		const saved = await fetchSceneRevisionV1({ caseId, sceneId, fetcher });
		expect(saved).not.toBeNull();
		const sizes = withSpzMarkerSizeV1(saved!.manifest.spzMarkerSizes, { markerId: m2, evidenceId, sourceRevision, sizeMeters: 2 });
		const receipt = await saveSceneManifestRevisionV1({
			caseId, sceneId, expectedRevision: saved!.revision, commandId: '77777777-7777-4777-8777-777777777772',
			manifest: { ...saved!.manifest, revision: saved!.revision + 1, parentManifestSha256: saved!.manifestSha256, createdAt: '2026-12-30T12:05:00.000Z', spzMarkerSizes: sizes },
			fetcher
		});
		expect(receipt.revision).toBe(2);

		const reloaded = await fetchSceneRevisionV1({ caseId, sceneId, fetcher });
		expect(reloaded!.revision).toBe(2);
		expect(spzMarkerSizesForSourceV1(reloaded!.manifest.spzMarkerSizes, evidenceId, sourceRevision)).toEqual({ [m1]: 0.5, [m2]: 2 });

		// The save must not drop calibration, assets, quality or the parent chain.
		expect(reloaded!.manifest.calibration).toEqual(first.calibration);
		expect(reloaded!.manifest.assets).toEqual(first.assets);
		expect(reloaded!.manifest.quality).toEqual(first.quality);
		expect(reloaded!.manifest.parentManifestSha256).toBe(saved!.manifestSha256);
	});

	it.each([
		['negative', -1],
		['zero', 0],
		['NaN', Number.NaN],
		['Infinity', Number.POSITIVE_INFINITY],
		['above the 10 km cap', 10_001]
	])('rejects a %s marker size before any network call', async (_name, sizeMeters) => {
		const fetcher = wireFetch();
		const manifest = baseManifest(1, null, {
			spzMarkerSizes: [{ markerId: m1, evidenceId, sourceRevision, sizeMeters }]
		});
		expect(sceneDocumentV1Schema.safeParse(manifest).success).toBe(false);
		await expect(saveSceneManifestRevisionV1({ caseId, sceneId, expectedRevision: 0, commandId: '77777777-7777-4777-8777-777777777773', manifest, fetcher }))
			.rejects.toThrow();
		expect(fetcher).not.toHaveBeenCalled();
		expect(state.revisions).toHaveLength(0);
	});

	it('rejects invalid sizes at the server command boundary without writing a revision', async () => {
		for (const sizeMeters of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
			const manifest = baseManifest(1, null, { spzMarkerSizes: [{ markerId: m1, evidenceId, sourceRevision, sizeMeters }] });
			const body = JSON.parse(JSON.stringify({ commandId: '77777777-7777-4777-8777-777777777774', expectedRevision: 0, manifest }));
			expect(sceneRevisionCommandV1Schema.safeParse(body).success).toBe(false);
		}
		expect(state.revisions).toHaveLength(0);
	});

	it('rejects a duplicate marker ID in one revision', () => {
		const manifest = baseManifest(1, null, {
			spzMarkerSizes: [
				{ markerId: m1, evidenceId, sourceRevision, sizeMeters: 0.5 },
				{ markerId: m1, evidenceId, sourceRevision, sizeMeters: 0.7 }
			]
		});
		expect(sceneDocumentV1Schema.safeParse(manifest).success).toBe(false);
	});
});
