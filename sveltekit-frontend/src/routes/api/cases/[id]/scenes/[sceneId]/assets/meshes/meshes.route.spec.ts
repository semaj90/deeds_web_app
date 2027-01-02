// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorized: true, persistenceEnabled: true, find: vi.fn(), update: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: vi.fn(async () => (mocks.authorized ? { id: 'case' } : null)) }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: { get SCENE_PERSISTENCE_ENABLED() { return mocks.persistenceEnabled; } } }));
vi.mock('$lib/server/scene/mesh-asset-metadata-v1.js', () => ({ findSceneMeshAssetsV1: mocks.find, updateSceneMeshMetadataV1: mocks.update }));

import { GET, PATCH } from './+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const sceneId = '22222222-2222-4222-8222-222222222222';
const assetId = '33333333-3333-4333-8333-333333333333';
const metadata = { assetId, label: 'camera', taxonomyCode: 3, lod: 0, triangleCount: 4353 };

function event(input: { userId?: string; query?: string; body?: unknown } = {}) {
	const url = new URL(`http://local.invalid/api/cases/${caseId}/scenes/${sceneId}/assets/meshes${input.query ?? ''}`);
	const request = new Request(url, input.body === undefined ? undefined : { method: 'PATCH', body: JSON.stringify(input.body) });
	return { locals: { user: input.userId ? { id: input.userId } : null }, params: { id: caseId, sceneId }, url, request } as never;
}

describe('case scene mesh asset route', () => {
	beforeEach(() => {
		mocks.authorized = true;
		mocks.persistenceEnabled = true;
		mocks.find.mockReset();
		mocks.update.mockReset();
	});

	it('requires sign-in and case access before searching or updating', async () => {
		expect((await GET(event())).status).toBe(401);
		expect((await PATCH(event({ body: metadata }))).status).toBe(401);
		mocks.authorized = false;
		expect((await GET(event({ userId: '7' }))).status).toBe(404);
		expect((await PATCH(event({ userId: '7', body: metadata }))).status).toBe(404);
		expect(mocks.find).not.toHaveBeenCalled();
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it('passes the authorized scope and parsed filters to the search', async () => {
		mocks.find.mockResolvedValue([]);
		const response = await GET(event({ userId: '7', query: '?label=camera&taxonomyCode=3&taxonomyId=pa:object.vehicle.car&primitiveId=wheel_disc&shaderId=toon&paletteId=city-night&colorHex=%23AABBCC&maxTriangles=5000&feature=1&feature=2' }));
		expect(response.status).toBe(200);
		expect(mocks.find).toHaveBeenCalledWith({ caseId, sceneId, label: 'camera', taxonomyCode: 3, taxonomyId: 'pa:object.vehicle.car', primitiveId: 'wheel_disc', shaderId: 'toon', paletteId: 'city-night', colorHex: '#aabbcc', maxTriangles: 5000, featureCodes: [1, 2] });
	});

	it('rejects an out-of-range filter and keeps the response shape when search fails', async () => {
		expect((await GET(event({ userId: '7', query: '?feature=256' }))).status).toBe(400);
		mocks.find.mockRejectedValue(new Error('down'));
		const response = await GET(event({ userId: '7' }));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ success: false, data: [] });
	});

	it('gates writes, validates the body and reports a missing asset', async () => {
		mocks.persistenceEnabled = false;
		expect((await PATCH(event({ userId: '7', body: metadata }))).status).toBe(503);
		mocks.persistenceEnabled = true;
		expect((await PATCH(event({ userId: '7', body: { ...metadata, lod: 3 } }))).status).toBe(400);
		expect((await PATCH(event({ userId: '7', body: { ...metadata, extra: true } }))).status).toBe(400);
		expect(mocks.update).not.toHaveBeenCalled();
		mocks.update.mockResolvedValue(null);
		expect((await PATCH(event({ userId: '7', body: metadata }))).status).toBe(404);
		expect(mocks.update).toHaveBeenCalledWith({ caseId, sceneId, actorId: 7, ...metadata });
	});

	it('validates and normalizes canonical per-part authoring metadata', async () => {
		const authoring = {
			schema: 'atlas.scene-asset-authoring.v1', paletteId: 'city-night',
			parts: [{ partId: 'front-left-wheel', taxonomyId: 'pa:object.vehicle.car', primitiveId: 'wheel_disc', parameters: [0.2, 0.2, 0.14], colorHex: '#AABBCC', materialId: 'rubber', shaderId: 'toon', transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }]
		};
		mocks.update.mockResolvedValue({ assetId });
		const response = await PATCH(event({ userId: '7', body: { ...metadata, taxonomyIds: ['pa:object.vehicle.car'], authoring } }));
		expect(response.status).toBe(200);
		expect(mocks.update).toHaveBeenCalledWith({ caseId, sceneId, actorId: 7, ...metadata, taxonomyIds: ['pa:object.vehicle.car'], authoring: { ...authoring, parts: [{ ...authoring.parts[0], colorHex: '#aabbcc' }] } });
		expect((await PATCH(event({ userId: '7', body: { ...metadata, taxonomyIds: ['other:car'] } }))).status).toBe(400);
		expect((await PATCH(event({ userId: '7', body: { ...metadata, authoring: { ...authoring, parts: [authoring.parts[0], authoring.parts[0]] } } }))).status).toBe(400);
	});
});
