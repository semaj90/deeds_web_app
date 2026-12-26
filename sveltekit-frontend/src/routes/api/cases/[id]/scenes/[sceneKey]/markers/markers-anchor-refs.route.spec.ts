// Route pass-through of mesh/video anchor references. Writer and database are mocked; request schemas are real.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createMarker: vi.fn(), moveMarker: vi.fn(), getAuthorizedCase: vi.fn() }));

vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.getAuthorizedCase }));
vi.mock('$lib/server/scene-markers/move-marker.js', () => ({
	CommandReuseError: class extends Error {}, EvidenceMismatchError: class extends Error {},
	EvidenceNotInCaseError: class extends Error {}, MarkerConflictError: class extends Error {},
	MarkerNotFoundError: class extends Error {}, MarkerSourceMismatchError: class extends Error {},
	MeshAssetMismatchError: class extends Error {},
	createMarker: mocks.createMarker, moveMarker: mocks.moveMarker,
	deleteMarker: vi.fn(), listSceneMarkers: vi.fn()
}));

const caseId = 'fc0277ba-9d09-4d52-8d74-f16db1a678ce';
const markerId = 'e34b1acf-8f1c-41c2-94e4-a13bf0a2d7c6';
const evidenceId = '7da89ae6-f7d2-45e9-81ce-28854fe4ce6a';
const commandId = '8ca47457-8adc-4e5a-a6df-e9154c6c64c9';
const revision = `sha256:${'b'.repeat(64)}`;
const videoFrame = { sourceRevision: revision, frameIndex: 30, framePtsUs: 1_000_000 };
const meshAsset = { assetId: '11111111-1111-4111-8111-111111111111', assetSha256: 'a'.repeat(64) };
const position = { x: 0.25, y: 0.75, z: 0 };

const create = { markerId, commandId, evidenceId, position };
const move = { commandId, evidenceId, position, expectedRevision: 1 };

function event(body: unknown) {
	return {
		params: { id: caseId, sceneKey: `evidence:${evidenceId}`, markerId },
		locals: { user: { id: '7', role: 'user' } },
		request: new Request('http://atlas.test/marker', { method: 'POST', body: JSON.stringify(body) })
	} as any;
}

const routes = [
	{ name: 'POST', base: create, writer: mocks.createMarker, ok: 201, load: async () => (await import('./+server.js')).POST },
	{ name: 'PATCH', base: move, writer: mocks.moveMarker, ok: 200, load: async () => (await import('./[markerId]/+server.js')).PATCH }
];

describe.each(routes)('marker $name anchor references', ({ base, writer, ok, load }) => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAuthorizedCase.mockResolvedValue({ id: caseId });
		writer.mockResolvedValue({ markerId, revision: 1, position, replayed: false });
	});

	it('passes meshAsset and videoFrame to the writer unchanged', async () => {
		for (const extra of [{ meshAsset }, { videoFrame }]) {
			writer.mockClear();
			const response = await (await load())(event({ ...base, ...extra }));
			expect(response.status).toBe(ok);
			expect(writer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(extra));
		}
	});

	it.each([
		['a negative frame index', { videoFrame: { ...videoFrame, frameIndex: -1 } }],
		['a fractional timestamp', { videoFrame: { ...videoFrame, framePtsUs: 1.5 } }],
		['an unknown frame field', { videoFrame: { ...videoFrame, extra: 1 } }],
		['a prefixed asset hash', { meshAsset: { ...meshAsset, assetSha256: revision } }]
	])('rejects %s before writing', async (_label, extra) => {
		const response = await (await load())(event({ ...base, ...extra }));
		expect(response.status).toBe(400);
		expect(writer).not.toHaveBeenCalled();
	});
});
