import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	legacy: vi.fn(),
	localVault: vi.fn(),
}));

vi.mock('$lib/server/features/evidence/index.js', () => ({ admitVideoEvidenceV1: mocks.legacy }));
vi.mock('$lib/server/features/evidence/video/video-ingest-service.js', () => ({ admitLocalVideoVaultStreamV1: mocks.localVault }));
vi.mock('$lib/server/evidence-case-admission-v1.js', () => ({ EvidenceCaseNotFoundError: class EvidenceCaseNotFoundError extends Error {} }));
vi.mock('$lib/server/features/evidence/video/video-upload-policy-v1.js', () => ({
	checkVideoUploadSizeV1: () => ({ ok: true }),
	isVideoUploadContentLengthAllowedV1: () => true,
	MAX_VIDEO_UPLOAD_BODY_BYTES_V1: 101,
	MAX_VIDEO_UPLOAD_BYTES_V1: 100,
}));

import { POST } from './+server.js';

describe('video ingest D-vault streaming route', () => {
	it('streams raw request bytes and returns a durable job plus existing SSE URL', async () => {
		mocks.localVault.mockResolvedValueOnce({
			ok: true, evidenceId: 'ev-1', jobId: 'job-1', status: 'queued',
			sourceRevision: `sha256:${'a'.repeat(64)}`, fileName: 'demo clip.mp4',
			storageUri: `atlas-video-vault://sha256/${'a'.repeat(64)}`,
		});
		const request = new Request('http://localhost/api/evidence/video/ingest', {
			method: 'POST',
			headers: {
				'content-type': 'application/octet-stream',
				'x-atlas-case-id': '0b52c31f-ff93-4c6e-823a-b4e95fb5a050',
				'x-atlas-file-name': 'demo%20clip.mp4',
				'x-atlas-file-content-type': 'video/mp4',
				'content-length': '13',
			},
			body: Buffer.from('video fixture'),
		});
		const response = await POST({ request, locals: { user: { id: '17' } } } as never);
		const payload = await response.json();
		expect(response.status).toBe(202);
		expect(payload).toMatchObject({ jobId: 'job-1', statusUrl: '/api/evidence/realtime?jobId=job-1' });
		const passed = mocks.localVault.mock.calls[0]?.[0];
		expect(passed).toMatchObject({ fileName: 'demo clip.mp4', contentType: 'video/mp4', contentLength: 13 });
		expect(passed.stream).toBeDefined();
		expect(mocks.legacy).not.toHaveBeenCalled();
	});

	it('refuses an unauthenticated stream', async () => {
		const previousBypass = process.env.DEV_BYPASS_AUTH;
		delete process.env.DEV_BYPASS_AUTH;
		const request = new Request('http://localhost/api/evidence/video/ingest', {
			method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'no',
		});
		try {
			const response = await POST({ request, locals: {} } as never);
			expect(response.status).toBe(401);
			expect(mocks.localVault).not.toHaveBeenCalled();
		} finally {
			if (previousBypass === undefined) delete process.env.DEV_BYPASS_AUTH;
			else process.env.DEV_BYPASS_AUTH = previousBypass;
		}
	});
});
