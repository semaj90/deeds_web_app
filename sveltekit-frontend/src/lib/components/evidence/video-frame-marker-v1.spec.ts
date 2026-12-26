// The built body must be accepted by the real POST route (writer and database mocked).
import { describe, expect, it, vi } from 'vitest';
import { buildVideoFrameMarkerBody, markersOnFrame } from './video-frame-marker-v1.js';

const mocks = vi.hoisted(() => ({ createMarker: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: vi.fn(async (id: string) => ({ id })) }));
vi.mock('$lib/server/scene-markers/move-marker.js', () => ({
	CommandReuseError: class extends Error {}, EvidenceNotInCaseError: class extends Error {},
	MarkerSourceMismatchError: class extends Error {}, MeshAssetMismatchError: class extends Error {},
	createMarker: mocks.createMarker, listSceneMarkers: vi.fn()
}));

const evidenceId = '7da89ae6-f7d2-45e9-81ce-28854fe4ce6a';
const caseId = 'fc0277ba-9d09-4d52-8d74-f16db1a678ce';
const frame = { sourceRevision: `sha256:${'b'.repeat(64)}`, frameIndex: 3, timestampMs: 1500.25 };
const ids = { markerId: 'e34b1acf-8f1c-41c2-94e4-a13bf0a2d7c6', commandId: '8ca47457-8adc-4e5a-a6df-e9154c6c64c9', evidenceId };

describe('video frame marker body', () => {
	it('is accepted by the create route and reaches the writer', async () => {
		mocks.createMarker.mockResolvedValue({ markerId: ids.markerId, revision: 1, position: { x: 0, y: 0, z: 0 }, replayed: false });
		const { POST } = await import('../../../routes/api/cases/[id]/scenes/[sceneKey]/markers/+server.js');
		const body = buildVideoFrameMarkerBody(frame, { u: 0.25, v: 0.75 }, ids, '  door ');
		const response = await POST({
			params: { id: caseId, sceneKey: `evidence:${evidenceId}` },
			locals: { user: { id: '7', role: 'user' } },
			request: new Request('http://atlas.test/marker', { method: 'POST', body: JSON.stringify(body) })
		} as any);
		expect(response.status).toBe(201);
		expect(mocks.createMarker).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			label: 'door',
			position: { x: 0.25, y: 0.75, z: 0 },
			videoFrame: { sourceRevision: frame.sourceRevision, frameIndex: 3, framePtsUs: 1_500_250 },
			sourceSha256: frame.sourceRevision
		}));
	});

	it('matches saved markers by revision and time, not sample index', () => {
		const marker = (framePtsUs: number, sourceRevision = frame.sourceRevision) => ({
			markerId: ids.markerId, evidenceId, label: null, revision: 1, anchor: { kind: 'IMAGE_UV', u: 0, v: 0 },
			videoFrame: { sourceRevision, frameIndex: 9, framePtsUs }
		});
		expect(markersOnFrame([marker(1_500_250)], frame)).toHaveLength(1);
		expect(markersOnFrame([marker(1_500_000), marker(1_500_250, `sha256:${'c'.repeat(64)}`)], frame)).toHaveLength(0);
	});
});
