// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), rows: vi.fn(), model: vi.fn(), propose: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.access }));
vi.mock('$lib/server/db/client', () => ({
	db: { select: () => ({ from: () => ({ where: () => ({ limit: mocks.rows }) }) }) },
}));
vi.mock('$lib/server/ai/llama-server-model-resolver.js', () => ({ observeServedChatModelIdV1: mocks.model }));
vi.mock('$lib/server/reconstruction/propose-reconstruction-json-v1.js', () => ({ proposeReconstructionJsonV1: mocks.propose }));

import { POST } from './+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const evidenceId = '22222222-2222-4222-8222-222222222222';
const hash = 'a'.repeat(64);
const sourceRevision = `sha256:${hash}`;
const analysisRevision = 'video-analysis-v1:abc';

function row(overrides: Record<string, unknown> = {}) {
	return {
		hash,
		aiAnalysis: { videoAnalysis: {
			schema: 'atlas.video-analysis.v1', sourceRevision, analysisRevision,
			frames: [{
				sourceRevision, analysisRevision, timestampMs: 500, width: 1280, height: 720,
				modelRevision: `sha256:${'c'.repeat(64)}`, artifact: { sha256: `sha256:${'d'.repeat(64)}` },
				objects: [{ label: 'person', bbox: [361, 50, 807, 559], confidence: 0.85 }],
				...overrides,
			}],
		} },
	};
}
const answer = (patch: Record<string, unknown> = {}) => JSON.stringify({
	schema: 'atlas.scene-cell-response.v1', status: 'PROPOSED', abstainReasons: [],
	proposals: [{
		observationId: 'frame-0:detection-0', evidenceId, sourceRevision, analysisRevision, framePtsUs: 500_000,
		bboxXYXY: [361, 50, 807, 559], maskRef: null, primitiveId: 'box', uncertainty: 0.4,
		uncertaintyNote: 'Detector box only.', label: 'ILLUSTRATIVE_HYPOTHESIS', ...patch,
	}],
});
async function call(body: unknown = { frameIndex: 0 }, user: unknown = { id: '7' }) {
	const response = await POST({
		params: { id: caseId, evidenceId }, locals: { user },
		request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }),
	} as never);
	return { code: response.status, body: await response.json() };
}

describe('scene-cells route', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.access.mockResolvedValue({ id: caseId });
		mocks.rows.mockImplementation(async () => [row()]);
		mocks.model.mockResolvedValue('test-model');
		mocks.propose.mockResolvedValue(answer());
	});

	it('returns a cited image-space proposal and never admits it', async () => {
		const { code, body } = await call();
		expect(code).toBe(200);
		expect(body).toMatchObject({ status: 'PROPOSED', writesPerformed: false });
		expect(body.receipt).toMatchObject({ admission: 'PENDING_REVIEWER', canonicalAuthority: false, modelRevision: 'test-model' });
		expect(body.receipt.placements[0].coordinates).toMatchObject({ imageCell: { col: 9, row: 4 }, groundPlaneM: null });
	});

	it('gives validation errors one refinement pass, then rejects', async () => {
		mocks.propose.mockResolvedValue(answer({ observationId: 'invented' }));
		const { body } = await call();
		expect(body.status).toBe('REJECTED');
		expect(body.receipt.passes).toHaveLength(2);
		expect(mocks.propose.mock.calls[1][0].user).toContain('UNKNOWN_OBSERVATION');
	});

	it('hides the case from unauthorized and signed-out callers without a model call', async () => {
		mocks.access.mockResolvedValue(null);
		expect((await call()).code).toBe(404);
		expect((await call({ frameIndex: 0 }, null)).code).toBe(401);
		expect(mocks.propose).not.toHaveBeenCalled();
	});

	it.each([
		['missing model revision', row({ modelRevision: null }), 'OBSERVATION_NOT_QUALIFIED'],
		['no detections', row({ objects: [] }), 'NO_DETECTIONS'],
		['stale source hash', { ...row(), hash: 'b'.repeat(64) }, 'NO_CURRENT_ANALYSIS'],
	])('fails closed on %s', async (_name, value, status) => {
		mocks.rows.mockResolvedValue([value]);
		expect(await call()).toMatchObject({ code: 422, body: { status, receipt: null } });
		expect(mocks.propose).not.toHaveBeenCalled();
	});

	it('drops the proposal when the source changes during the model call', async () => {
		mocks.rows.mockResolvedValueOnce([row()]).mockResolvedValueOnce([row({ timestampMs: 900 })]);
		expect(await call()).toMatchObject({ code: 409, body: { status: 'SOURCE_CHANGED', receipt: null } });
	});

	it('reports an unreachable model and rejects extra body keys', async () => {
		mocks.model.mockResolvedValue(null);
		expect(await call()).toMatchObject({ code: 503, body: { status: 'MODEL_UNAVAILABLE' } });
		expect((await call({ frameIndex: 0, caseId })).code).toBe(400);
	});
});
