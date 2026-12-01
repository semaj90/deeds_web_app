// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ query: vi.fn(), evidence: vi.fn(), classify: vi.fn(), upsert: vi.fn(), embedding: vi.fn(), put: vi.fn(), get: vi.fn(), bucketExists: vi.fn() }));
vi.mock('$lib/server/minio-client.js', () => ({ getMinioClient: () => ({ bucketExists: mocks.bucketExists, putObject: mocks.put }), getFile: mocks.get }));
vi.mock('$lib/server/db/client', () => ({ pool: { query: mocks.query } }));
vi.mock('$lib/server/ldr/web-evidence-sidecar-client.js', () => ({
	fetchWebEvidenceFromSidecar: mocks.evidence,
	classifyWebEvidenceProposalV1: mocks.classify,
}));
vi.mock('$lib/server/grpc/embedding-client.js', () => ({ generateEmbeddings: mocks.embedding }));
vi.mock('$lib/server/vector/qdrant-manager.js', () => ({ qdrant: { batchUpsert: mocks.upsert } }));
vi.mock('$lib/server/security/url-validator.js', () => ({ validateExternalUrl: () => ({ valid: true }) }));

import { POST } from './+server.js';

const page = {
	url: 'https://example.com/page',
	title: 'Lease law',
	text: 'A tenant must give written notice before ending the lease. '.repeat(3),
	sourceRevision: `sha256:${'a'.repeat(64)}`,
	documentChecksum: 'a'.repeat(64),
	provider: 'beautifulsoup',
	truncated: false,
};
const taxonomy = {
	schema: 'atlas.nlp-classification-proposal.v1',
	sourceRef: page.url,
	sourceRevision: page.sourceRevision,
	domain: 'legal',
	ontologyLabels: ['notice'],
	ontologyAdmission: { status: 'BELOW_CONFIDENCE', classId: null },
	mappingRevision: 'sha256:map',
	canonicalAuthority: false,
	writesPerformed: false,
};
const call = async (corpusType = 'docs') => {
	const response = await POST({
		locals: { user: { id: '1' } },
		request: new Request('http://local/api/library/crawl', { method: 'POST', body: JSON.stringify({ urls: ['https://example.com/page'], corpusType }) }),
	} as never);
	return response.json();
};
const statement = (table: string) => mocks.query.mock.calls.find(([sql]) => new RegExp(`INSERT INTO ${table}\\b`).test(sql));

describe('POST /api/library/crawl', () => {
	beforeEach(() => {
		mocks.query.mockReset().mockResolvedValue({ rows: [] });
		mocks.evidence.mockReset().mockResolvedValue(page);
		mocks.classify.mockReset().mockResolvedValue(taxonomy);
		mocks.bucketExists.mockReset().mockResolvedValue(true);
		const objects = new Map<string, Buffer>();
		mocks.put.mockReset().mockImplementation(async (_bucket: string, key: string, body: Buffer) => void objects.set(key, body));
		mocks.get.mockReset().mockImplementation(async (_bucket: string, key: string) => objects.get(key));
		mocks.upsert.mockReset().mockImplementation(async ({ points }: { points: unknown[] }) => ({ totalUpserted: points.length }));
		mocks.embedding.mockReset().mockResolvedValue({ vectors: [Array.from({ length: 768 }, (_, i) => i === 0 ? 1 : 0)] });
	});

	it('never marks a crawled page official and stores its source revision', async () => {
		expect((await call()).created).toBe(1);
		expect(statement('library_documents')![0]).toMatch(/\$10, false, now\(\)/);
		expect(statement('library_document_versions')![1]).toContain(page.sourceRevision);
		expect(mocks.evidence).toHaveBeenCalledWith('https://example.com/page', {
			maximumChunks: 40,
			maximumChars: 20_000,
			overlapChars: 0,
			provider: 'beautifulsoup',
		});
		expect(mocks.classify).toHaveBeenCalledWith({
			url: page.url,
			title: 'Lease law — /page',
			text: page.text.trim(),
			sourceRevision: page.sourceRevision,
		});
		expect(statement('legal_nodes')![0]).toContain('tags_json');
		expect(mocks.upsert.mock.calls[0]?.[0].collection).toBe('parent_atlas_web_documents_768_v1');
		expect(mocks.upsert.mock.calls[0]?.[0].points[0].payload).not.toHaveProperty('case_id');
		expect(mocks.upsert.mock.calls[0]?.[0].points[0].payload).toMatchObject({
			access_scope: 'shared_public',
			source_revision: page.sourceRevision,
			document_checksum: page.documentChecksum,
			domain_proposal: 'legal',
			ontology_label_proposals: ['notice'],
			taxonomy_status: 'PROPOSAL_ONLY',
			canonical_authority: false,
		});
	});

	it.each([
		['the page was cut off', { ...page, truncated: true }],
		['the parser service gave nothing', null],
	])('writes no document when %s', async (_label, result) => {
		mocks.evidence.mockResolvedValue(result);
		mocks.classify.mockReset();
		expect(await call()).toMatchObject({ created: 0, failed: 1 });
		expect(statement('library_documents')).toBeUndefined();
	});

	const sqlRan = (pattern: RegExp) => mocks.query.mock.calls.some(([sql]) => pattern.test(sql));

	it('stores and reads back the page text before any row points at it', async () => {
		expect((await call()).created).toBe(1);
		const [bucket, key, body] = mocks.put.mock.calls[0]!;
		expect([bucket, body.toString('utf8')]).toEqual(['parent-atlas-corpus', page.text.trim()]);
		expect(statement('library_documents')![1]).toContain(key);
		const insertOrder = mocks.query.mock.invocationCallOrder[mocks.query.mock.calls.findIndex(([sql]) => /INSERT INTO library_documents\b/.test(sql))]!;
		expect(mocks.get.mock.invocationCallOrder[0]!).toBeLessThan(insertOrder);
		expect(sqlRan(/source_hash = \$1 AND processing_status = 'complete'/)).toBe(true);
	});

	it.each([
		['docs', 'parent-atlas-corpus', 'parent_atlas_web_documents_768_v1', 'parent_atlas_coding'],
		['statute', 'legal-corpus', 'legal_web_documents_768_v1', 'legal_public_law'],
	])('keeps %s pages in their own bucket and collection', async (corpusType, bucket, collection, domain) => {
		expect((await call(corpusType)).created).toBe(1);
		expect(mocks.put.mock.calls[0]![0]).toBe(bucket);
		expect(mocks.upsert.mock.calls[0]![0]).toMatchObject({ collection, points: [{ payload: { atlas_domain: domain } }] });
		expect(JSON.stringify([mocks.put.mock.calls, mocks.upsert.mock.calls])).not.toMatch(/legal-evidence|"legal_documents"/);
	});

	it('never creates a missing bucket and writes nothing', async () => {
		mocks.bucketExists.mockResolvedValue(false);
		expect(await call()).toMatchObject({ created: 0, failed: 1 });
		expect(mocks.put).not.toHaveBeenCalled();
		expect(sqlRan(/INSERT INTO|UPDATE /)).toBe(false);
	});

	it.each([
		['the upload fails', () => mocks.put.mockRejectedValue(new Error('storage down'))],
		['the stored bytes differ', () => mocks.get.mockResolvedValue(Buffer.from('other'))],
	])('writes no database row when %s', async (_label, arrange) => {
		arrange();
		expect(await call()).toMatchObject({ created: 0, failed: 1 });
		expect(sqlRan(/INSERT INTO|UPDATE /)).toBe(false);
	});

	it('marks a page failed when the search index accepts nothing without throwing', async () => {
		mocks.upsert.mockResolvedValue({ totalUpserted: 0 });
		expect(await call()).toMatchObject({ created: 0, failed: 1 });
		expect(sqlRan(/SET processing_status = 'complete'/)).toBe(false);
		expect(sqlRan(/SET processing_status = 'failed'/)).toBe(true);
		expect(sqlRan(/UPDATE legal_chunks SET embedding/)).toBe(false);
	});

	it('marks a page failed when embedding returns no complete 768D vector', async () => {
		mocks.embedding.mockResolvedValue({ vectors: [] });
		expect(await call()).toMatchObject({ created: 0, failed: 1 });
		expect(mocks.query.mock.calls.some(([sql]) => /UPDATE library_documents SET processing_status = 'complete'/.test(sql))).toBe(false);
		expect(mocks.query.mock.calls.some(([sql]) => /UPDATE library_documents SET processing_status = 'failed'/.test(sql))).toBe(true);
	});
});
