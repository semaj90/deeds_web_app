// @vitest-environment node
/** Routes the shared /api gate does not cover (or does not scope) must enforce access themselves. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	authorizedCase: vi.fn(), put: vi.fn(), exists: vi.fn(), make: vi.fn(), getFile: vi.fn(), startJob: vi.fn(), status: vi.fn(),
}));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.authorizedCase }));
vi.mock('$lib/server/seaweed-client.js', () => ({
	getSeaweedClient: () => ({ bucketExists: mocks.exists, makeBucket: mocks.make, putObject: mocks.put }),
	getSeaweedFile: mocks.getFile,
}));
vi.mock('$lib/server/ml/topic-clustering-worker.js', () => ({ startClusteringJob: mocks.startJob, getClusteringStatus: mocks.status }));
vi.mock('$lib/config/env.server.js', () => ({ getDatabaseUrl: () => { throw new Error('database must not be reached'); } }));

const CASE = '89317a13-5ec2-4919-8795-1128bb01fdce';
const admin = { id: '1', role: 'admin' };
const member = { id: '7', role: 'user' };
const thrown = async (run: () => unknown) => {
	try { await run(); return 'did not throw'; } catch (error) { return (error as { status?: number }).status; }
};
const call = (handler: unknown, event: unknown) => (handler as (e: unknown) => Promise<Response>)(event);

beforeEach(() => {
	vi.resetAllMocks();
	mocks.authorizedCase.mockResolvedValue({ id: CASE });
	mocks.exists.mockResolvedValue(true);
	mocks.put.mockResolvedValue(undefined);
	mocks.startJob.mockResolvedValue('job-1');
	mocks.status.mockReturnValue({ state: 'idle' });
});

describe('POST /evidence', () => {
	const upload = async ({ user = member as unknown, caseId = CASE as string | null, name = 'brief.pdf', type = 'application/pdf', extra = {} as Record<string, string> } = {}) => {
		const form = new FormData();
		if (caseId !== null) form.set('caseId', caseId);
		form.set('file', new File([new Uint8Array([1, 2, 3])], name, { type }));
		for (const [key, value] of Object.entries(extra)) form.set(key, value);
		const { POST } = await import('../../../routes/(app)/evidence/+server.js');
		return call(POST, { request: new Request('http://localhost/evidence', { method: 'POST', body: form }), locals: user ? { user } : {} });
	};

	it('refuses an anonymous upload before storing anything', async () => {
		expect(await thrown(() => upload({ user: null }))).toBe(401);
		expect(mocks.put).not.toHaveBeenCalled();
	});

	it('requires an RFC 9562 case UUID, no extra fields and no active content', async () => {
		const rejected = [
			{ caseId: null }, { caseId: 'unknown' }, { caseId: '89317a13-5ec2-0919-0795-1128bb01fdce' },
			{ extra: { role: 'admin' } }, { name: 'x.svg', type: 'image/png' }, { name: 'x.png', type: 'image/svg+xml' }, { name: 'page.html', type: '' },
		];
		for (const input of rejected) expect((await upload(input)).status, JSON.stringify(input)).toBe(400);
		expect(mocks.authorizedCase).not.toHaveBeenCalled();
		expect(mocks.put).not.toHaveBeenCalled();
	});

	it('hides a case the caller cannot access', async () => {
		mocks.authorizedCase.mockResolvedValue(null);
		expect((await upload()).status).toBe(404);
		expect(mocks.authorizedCase).toHaveBeenCalledWith(CASE, 7);
		expect(mocks.put).not.toHaveBeenCalled();
	});

	it('stores under a case-scoped, sanitized key', async () => {
		const response = await upload({ name: '../../etc/pa ss.pdf' });
		expect(response.status).toBe(200);
		const key = (await response.json()).objectName as string;
		expect(key.startsWith(`evidence/${CASE}/`)).toBe(true);
		expect(key.split('/')).toHaveLength(3);
		expect(key).not.toContain('..');
	});

	it('fails when storage fails instead of reporting success', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.put.mockRejectedValue(new Error('storage down'));
		const response = await upload();
		expect(response.status).toBe(502);
		expect(await response.json()).toEqual({ success: false, error: 'Upload failed' });
	});
});

describe('/admin/api-testing handlers', () => {
	const routes = [
		['agentic-loop', 'GET'], ['agentic-loop', 'POST'], ['agentic-events', 'GET'], ['ast-topology', 'GET'],
	] as const;

	it.each(routes)('%s %s refuses anonymous and non-admin callers', async (folder, method) => {
		const mod = (await import(`../../../routes/(app)/admin/api-testing/${folder}/+server.ts`)) as Record<string, unknown>;
		const event = (user: unknown) => ({ request: new Request('http://localhost/x', { method }), locals: user ? { user } : {} });
		expect(await thrown(() => call(mod[method], event(null)))).toBe(401);
		expect(await thrown(() => call(mod[method], event(member)))).toBe(403);
		expect(mocks.startJob).not.toHaveBeenCalled();
	});

	it('starts a job only for a valid admin request', async () => {
		const { POST } = await import('../../../routes/(app)/admin/api-testing/agentic-loop/+server.js');
		const post = (body: string) => call(POST, { request: new Request('http://localhost/x', { method: 'POST', body }), locals: { user: admin } });
		for (const body of ['{"iterations":0}', '{"iterations":1,"force":true}', 'not json']) expect((await post(body)).status, body).toBe(400);
		expect(mocks.startJob).not.toHaveBeenCalled();
		expect((await post('')).status).toBe(200);
		expect(mocks.startJob).toHaveBeenCalledOnce();
	});
});

describe('storage proxy', () => {
	const fetchFile = async (path: string, user: unknown = member) => {
		const { GET } = await import('$lib/server/storage/seaweed-proxy.js');
		return call(GET, { params: { path }, locals: user ? { user } : {} });
	};

	it('rejects anonymous callers and unsafe object references', async () => {
		expect(await thrown(() => fetchFile('evidence/a.pdf', null))).toBe(401);
		for (const path of ['evidence/../secrets', 'evidence/a//b', 'Evidence_/a', 'evidence/a\\b', 'evidence/./a']) {
			expect(await thrown(() => fetchFile(path)), path).toBe(400);
		}
		expect(mocks.getFile).not.toHaveBeenCalled();
	});

	it('never allows shared caching, and downloads SVG instead of rendering it', async () => {
		mocks.getFile.mockResolvedValue(Buffer.from('<svg/>'));
		const svg = await fetchFile('evidence/case/a.svg');
		expect(svg.headers.get('Content-Type')).toBe('application/octet-stream');
		expect(svg.headers.get('Content-Disposition')).toBe('attachment');
		expect(svg.headers.get('Content-Security-Policy')).toBe('sandbox');
		const png = await fetchFile('evidence/case/a.png');
		expect([png.headers.get('Content-Type'), png.headers.get('Content-Disposition')]).toEqual(['image/png', null]);
		for (const response of [svg, png]) {
			expect(response.headers.get('Cache-Control')).toBe('private, no-store');
			expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		}
	});
});
