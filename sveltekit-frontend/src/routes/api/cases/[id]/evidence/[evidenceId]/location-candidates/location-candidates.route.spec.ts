// @vitest-environment node
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), rows: vi.fn(), read: vi.fn(), text: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.access }));
vi.mock('$lib/server/db/client', () => ({
	db: { select: () => ({ from: () => ({ where: () => ({ limit: mocks.rows }) }) }) },
}));
vi.mock('$lib/server/storage/seaweed.js', () => ({ getFileFromSeaweed: mocks.read }));
vi.mock('$lib/server/analysis/case-location-text-candidate-v1.js', () => ({ extractCaseLocationTextCandidatesV1: mocks.text }));

import { GET } from './+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const evidenceId = '22222222-2222-4222-8222-222222222222';
let image: Buffer;
let plain: Buffer;
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const row = (bytes: Buffer, patch: Record<string, unknown> = {}) => ({
	hash: `sha256:${sha(bytes)}`, fileUrl: `seaweed://legal-evidence/evidence/${caseId}/a.jpg`, fileName: 'a.jpg',
	mimeType: 'image/jpeg', fileType: 'image/jpeg', text: 'Seen near Fixture Street.', ...patch,
});
async function call(query = '', user: unknown = { id: '7' }) {
	const response = await GET({ params: { id: caseId, evidenceId }, locals: { user }, url: new URL(`http://x/${query}`) } as never);
	return { code: response.status, body: await response.json() };
}

describe('location-candidates route', () => {
	beforeAll(async () => {
		const base = () => sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } }).jpeg();
		plain = await base().toBuffer();
		image = await base().withExif({ IFD3: {
			GPSLatitudeRef: 'N', GPSLatitude: '10/1 30/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '20/1 15/1 0/1',
		} }).toBuffer();
	});
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.access.mockResolvedValue({ id: caseId });
		mocks.rows.mockResolvedValue([row(image)]);
		mocks.read.mockResolvedValue(new Uint8Array(image));
		mocks.text.mockResolvedValue({ ok: true, status: 'CANDIDATES', candidates: [{ mention: 'Fixture Street', startChar: 10, endChar: 24 }] });
	});

	it('reads GPS from the verified bytes as an unreviewed candidate only', async () => {
		const { code, body } = await call();
		expect(code).toBe(200);
		expect(body).toMatchObject({ status: 'CANDIDATES', confirmedCrimeLocation: null, confirmationRequired: true, writesPerformed: false });
		expect(body.captureLocationCandidate).toMatchObject({ status: 'UNREVIEWED_CANDIDATE', coordinates: { latitude: 10.5, longitude: -20.25 } });
		expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'legal-evidence', objectKey: `evidence/${caseId}/a.jpg` }));
	});

	it('sends stored text only on request, bound to the text hash', async () => {
		await call();
		expect(mocks.text).not.toHaveBeenCalled();
		const { body } = await call('?text=1');
		expect(body.textMentionCandidates).toHaveLength(1);
		expect(mocks.text.mock.calls[0][0]).toMatchObject({
			sourceSha256: sha(image), text: 'Seen near Fixture Street.',
			analysisRevision: `extracted-text:sha256:${sha(Buffer.from('Seen near Fixture Street.'))}`,
		});
	});

	it('returns no location when the stored object does not match the recorded hash', async () => {
		mocks.rows.mockResolvedValue([row(plain)]);
		expect(await call('?text=1')).toMatchObject({ code: 200, body: { status: 'SOURCE_HASH_MISMATCH', captureLocationCandidate: null, textMentionCandidates: [] } });
	});

	it('reports images without GPS, other media and storage failure without guessing', async () => {
		mocks.rows.mockResolvedValue([row(plain)]);
		mocks.read.mockResolvedValue(new Uint8Array(plain));
		expect((await call()).body.status).toBe('NO_CANDIDATES');
		mocks.rows.mockResolvedValue([row(plain, { mimeType: 'video/mp4' })]);
		expect((await call()).body.status).toBe('UNSUPPORTED_MEDIA');
		mocks.rows.mockResolvedValue([row(plain)]);
		mocks.read.mockRejectedValue(new Error('down'));
		expect(await call()).toMatchObject({ code: 503, body: { status: 'UNAVAILABLE', textMentionCandidates: [] } });
	});

	it('denies other users before reading storage', async () => {
		mocks.access.mockResolvedValue(null);
		expect((await call()).code).toBe(404);
		expect((await call('', null)).code).toBe(401);
		expect(mocks.read).not.toHaveBeenCalled();
	});
});
