// @vitest-environment node
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import DocCorpusPanel from './DocCorpusPanel.svelte';
import type { DocIntelligenceStudioSnapshotV1, DocSearchResult } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import type { LocalChunkSnapshotPageV1 } from '$lib/server/atlas/docs/local-chunk-snapshot-v1.js';

const snapshot: DocIntelligenceStudioSnapshotV1 = {
	schema: 'atlas.doc-intelligence-studio-snapshot.v1',
	generatedAt: '2026-09-23T00:00:00.000Z',
	runtimeVersions: { postgres: '18.4 (Debian)', pgvector: '0.8.3', drizzleOrm: '0.45.2', drizzleKit: '0.31.10', pg: '8.16.0', svelte: '5.46.0', svelteKit: '2.59.1', bitsUi: '2.16.2' },
	manifestSources: [{ sourceId: 'postgresql-18', provider: 'postgresql', product: 'postgresql', pagesDeclared: 6, pagesCaptured: 6, qualification: 'MAJOR_VERSION' }],
	localCorpus: { authority: 'REFERENCE_ONLY', sourceCount: 7, pageCount: 31, capturedAt: '2026-09-23T16:17:03Z', staleSources: [], missingSources: [] },
	canonicalCorpus: { authority: 'CANONICAL_POSTGRES', status: 'EMPTY', pageCount: 0, chunkCount: 0, constraints: [] },
	versionDrift: [{ sourceId: 'postgresql-18', provider: 'postgresql', product: 'postgresql', runtimeVersion: '18.4', capturedDocVersion: '18', qualification: 'MAJOR_VERSION', status: 'COMPATIBLE_SERIES', pages: 6, capturedAt: '2026-09-23T16:17:03Z', authorityClass: 'OFFICIAL_PRIMARY' }],
	ftsCapability: { available: true, ginIndexes: ['aedc_fts_gin'], searchVectorGenerated: true },
	vectorCapability: { columnType: 'vector(768)', dimensions: 768, hnswIndex: true, opclass: 'vector_cosine_ops', halfvecType: true },
	aioCapability: { level: 'CAPABILITY', ioMethod: 'worker', effectiveIoConcurrency: '16', maintenanceIoConcurrency: '16', pgAiosAvailable: true, productionObserved: 'NOT_OBSERVED' },
	bitmapCapability: { capability: true, plannerSelected: true, productionObserved: 'NOT_OBSERVED', aioRelevant: true, fixtures: [] },
	langExtractStatus: { result: 'LANGEXTRACT_DOC_EVIDENCE_JOIN_BLOCKED', authority: 'GENERATED_CORPUS', documents: 7, blockers: [{ code: 'LANGEXTRACT_ROWS_LACK_DOC_COORDINATE', count: 7 }] },
	symbolIndexStatus: { result: 'AST_GREP_DOC_SYMBOL_MAPPING_INCOMPLETE', authority: 'GENERATED_CORPUS', methods: ['ast-grep', 'ts-morph'], codeBlocks: 0, symbols: 0, blockers: [] },
	analysisStatus: { contract: 'ExternalDocAnalysisV1', result: 'EXTERNAL_DOC_ANALYSIS_CONTRACT_READY', authority: 'DERIVED_ANALYSIS', persistedRows: null, ornithSummary: 'NOT_RUN', existingOwnerReviewed: 'x' },
	admissionHandoff: { result: 'DOC_ADMISSION_HANDOFF_BLOCKED', blockers: [{ code: 'CHUNK_EVIDENCE_REVISION_NOT_UNIQUE', count: 500 }], source: 'docs/reports/external-doc-studio-readiness-v1.json' },
	sources: [],
	issues: [{ code: 'DOC_CANONICAL_CORPUS_EMPTY', detail: 'atlas_external_doc_* has 0 admitted rows' }],
	validation: { status: 'PARTIAL', issues: [{ code: 'DOC_CANONICAL_CORPUS_EMPTY', detail: 'atlas_external_doc_* has 0 admitted rows' }] },
	canonicalAuthority: 'POSTGRES',
	generatedCorpusAuthority: false
};

const search: DocSearchResult = {
	query: 'io_method', mode: 'LOCAL_LEXICAL', postgresNote: 'DOC_CORPUS_POSTGRES_EMPTY',
	hits: [{ provider: 'postgresql', title: 'Resource Consumption', sourceId: 'postgresql-18', url: 'https://www.postgresql.org/docs/18/runtime-config-resource.html', product: 'postgresql', productVersion: '18', authorityClass: 'OFFICIAL_PRIMARY', revision: 'sha256:0123456789abcdef', excerpt: 'io_method = worker', badge: 'REFERENCE_ONLY', sourceClass: 'REFERENCE_ONLY', pageId: null, chunkId: null, chunkEvidenceRevision: null, headingPath: null }]
};

describe('DocCorpusPanel SSR (no client hydration)', () => {
	const localSnapshot: LocalChunkSnapshotPageV1 = {
		schema: 'atlas.local-doc-snapshot-page.v1', status: 'LOCAL_UNADMITTED',
		corpusId: 'langchain-docs-python-core', runId: 'fixture-run', chunkCount: 1548, pageCount: 79,
		corpusRevision: 'sha256:chunkmanifest', manifestChecksum: 'sha256:pinnedmanifest',
		failedPageCount: 1, chunkManifestSha256: 'sha256:chunkmanifest', query: '', pagination: { offset: 0, limit: 10, total: 1 },
		chunks: [{ chunkId: 'doc:test:1', evidenceRevision: 'sha256:evidence', product: 'langgraph', canonicalUrl: 'https://docs.example/page', headingPath: ['Persistence'], ordinal: 4, excerpt: 'Checkpoint state' }],
		nextOffset: 1, canonicalAuthority: false, writesPerformed: false,
		note: 'Local checksum-verified artifact only; not admitted to PostgreSQL and not canonical evidence.'
	};

	it('renders the pinned local snapshot separately with its noncanonical badge and source coordinates', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, localSnapshot, localQuery: '' } });
		expect(body).toContain('Pinned local chunk snapshot · never canonical');
		expect(body).toContain('LOCAL_UNADMITTED');
		expect(body).toContain('not admitted to PostgreSQL');
		expect(body).toContain('name="localDocq"');
		expect(body).toContain('doc:test:1');
		expect(body).toContain('Checkpoint state');
		expect(body).toContain('Next page');
		expect(body).toContain('manifestChecksum=sha256%3Apinnedmanifest');
	});

	it('escapes verified local previews and distinguishes blocked reads from empty coverage', () => {
		const localExtract = {
			status: 'LOCAL_UNADMITTED' as const, url: 'https://dspy.ai/3.5.0/', snapshotId: 'snapshot',
			manifestSha256: 'manifest', markdownSha256: 'md', htmlSha256: 'html', canonicalAuthority: false as const,
			verifiedPreview: '<script>unsafe</script>', previewSourceByteStart: 0, previewSourceByteEnd: 23, highlightRanges: []
		};
		const { body } = render(DocCorpusPanel, { props: { snapshot: { ...snapshot, localExtract } } });
		expect(body).toContain('LOCAL_UNADMITTED');
		expect(body).toContain('&lt;script');
		expect(body).not.toContain('<script>unsafe');
		expect(body).toContain('Stored coverage unavailable');
		const blocked = render(DocCorpusPanel, { props: { snapshot: { ...snapshot, localExtract: { status: 'BLOCKED' } } } });
		expect(blocked.body).toContain('Preview blocked');
		expect(blocked.body).not.toContain('unsafe');
	});

	it('renders every server-loaded section as HTML', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: null, query: '' } });
		for (const marker of ['data-testid="docs-corpus-panel"', 'Documentation Intelligence', 'docs-overview', 'docs-versions', 'docs-database', 'docs-analysis']) expect(body).toContain(marker);
		expect(body).toContain('0.45.2');
		expect(body).toContain('2.59.1');
		expect(body).toContain('PARTIAL · PG EMPTY');
		expect(body).toContain('COMPATIBLE_SERIES');
		expect(body).toContain('CAPABILITY');
		expect(body).toContain('PRODUCTION_OBSERVED NOT_OBSERVED');
		expect(body).toContain('CHUNK_EVIDENCE_REVISION_NOT_UNIQUE');
	});

	it('never implies an empty canonical table holds admitted documents', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: null, query: '' } });
		expect(body).toContain('docs-canonical-note');
		expect(body).toContain('no page shown here has been admitted to PostgreSQL');
	});

	it('renders a plain GET search form and provenance-labelled noncanonical results without JS', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, search, query: 'io_method' } });
		expect(body).toMatch(/<form[^>]*method="GET"/i);
		expect(body).toContain('type="search"');
		expect(body).toContain('REFERENCE_ONLY');
		expect(body).toContain('NONCANONICAL');
		expect(body).toContain('postgresql / postgresql @ 18');
		expect(body).toContain('sha256:0123456789abcdef');
		expect(body).not.toMatch(/>CANONICAL_POSTGRES</);
	});

	const canonicalSearch: DocSearchResult = {
		query: 'hnsw.iterative_scan', mode: 'POSTGRES_FTS', postgresNote: null, filters: { product: 'pgvector', productVersion: 'CURRENT_UPSTREAM@2026-09-23' },
		hits: [{ provider: 'pgvector', title: 'GitHub - pgvector/pgvector', sourceId: 'pgvector', url: 'https://github.com/pgvector/pgvector', product: 'pgvector', productVersion: 'CURRENT_UPSTREAM@2026-09-23', authorityClass: 'OFFICIAL',
			revision: 'sha256:pagerevision0000000000', excerpt: 'SET «hnsw.iterative_scan» = strict_order;', badge: 'CANONICAL_POSTGRES', sourceClass: 'CANONICAL', pageId: 'aaaaaaaa-1111-2222-3333-444444444444',
			chunkId: 'doc:pgvector:f9a6c0eb36814b08:12', chunkEvidenceRevision: 'sha256:chunkevidence1234567890abcdef', headingPath: ['Iterative Index Scans', 'HNSW'], domainClass: 'retrieval', domainTags: ['vector-search', 'indexing'] }]
	};

	it('groups by page and revision while retaining each ranked excerpt', () => {
		const hit = canonicalSearch.hits[0]!;
		const hits = [hit, { ...hit, chunkId: 'second' }, { ...hit, revision: 'new-revision', chunkId: 'third' }];
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: { ...canonicalSearch, hits } } });
		expect(body).toContain('2 results · 3 matching excerpts');
		expect(body).toContain('chunk second');
		expect(body).toContain('chunk third');
	});

	it('renders canonical Postgres hits with provenance and keeps FTS excerpts as plain previews', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: canonicalSearch, query: 'hnsw.iterative_scan', product: 'pgvector', version: 'CURRENT_UPSTREAM@2026-09-23' } });
		expect(body).toContain('data-source-class="CANONICAL"');
		expect(body).toContain('SOURCE CANONICAL');
		expect(body).toContain('POSTGRES_FTS');
		expect(body).toContain('pgvector / pgvector @ CURRENT_UPSTREAM@2026-09-23');
		expect(body).toContain('docs-hit-provenance');
		expect(body).toContain('Advisory metadata only · topic: Iterative Index Scans › HNSW · domain: retrieval · tags: vector-search, indexing');
		expect(body).toContain('doc:pgvector:f9a6c0eb36814b08:12');
		expect(body).toContain('sha256:chunkevidenc…');
		expect(body).toContain('Iterative Index Scans › HNSW');
		expect(body).toContain('name="docprod"');
		expect(body).toContain('name="docver"');
		expect(body).toContain('filter pgvector @ CURRENT_UPSTREAM@2026-09-23');
		expect(body).toContain('Search excerpt preview');
		expect(body).toContain('SET hnsw.iterative_scan = strict_order;');
		expect(body).not.toContain('<mark');
		expect(body).not.toContain('«hnsw.iterative_scan»');
		expect(body).not.toContain('NONCANONICAL');
	});

	it('shows the repo-relative capture path only on local reference hits', () => {
		const local = { ...search, hits: [{ ...search.hits[0]!, filePath: 'docs/.okf/dev/corpus/example.md' }] };
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: local, query: 'io_method' } });
		expect(body).toContain('Local capture: docs/.okf/dev/corpus/example.md');
		expect(body).toContain('NONCANONICAL');
	});

	it('renders a canonical zero-hit result as canonical (not a reference fallback)', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: { ...canonicalSearch, hits: [] }, query: 'zzzz' } });
		expect(body).toContain('0 results');
		expect(body).toContain('SOURCE CANONICAL');
		expect(body).toContain('No matching documentation.');
		expect(body).not.toContain('NONCANONICAL');
	});

	it('shows verified citation byte coordinates without claiming an ACE packet', () => {
		const withCitation: DocSearchResult = { ...canonicalSearch, citationReadback: {
			status: 'VERIFIED', blockers: [], citations: [{
				chunkId: canonicalSearch.hits[0]!.chunkId!, sourceRevision: 'sha256:page', chunkEvidenceRevision: 'sha256:chunk',
				startByte: 12, endByte: 38, chunkChecksum: 'a'.repeat(64), verifiedPreview: 'before hnsw after',
				previewSourceByteStart: 12, previewSourceByteEnd: 29,
				highlightRanges: [{ startChar: 7, endChar: 11, startByte: 19, endByte: 23 }],
			}]
		} };
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: withCitation, query: 'hnsw' } });
		expect(body).toContain('Verified chunk span: bytes 12–38');
		expect(body).toContain('Verified source excerpt · bytes 12–29');
		expect(body).toContain('docs-verified-citation');
		expect(body).toContain('<mark class="bg-[#8a7135] text-[#fff4ca]" data-testid="docs-verified-highlight">hnsw</mark>');
		expect(body).not.toContain('ACE packet');
	});

	it('marks a database-failure fallback as noncanonical with the reason visible', () => {
		const fallback: DocSearchResult = { ...search, postgresNote: 'POSTGRES_UNAVAILABLE:connection refused' };
		const { body } = render(DocCorpusPanel, { props: { snapshot, search: fallback, query: 'io_method' } });
		expect(body).toContain('POSTGRES_UNAVAILABLE:connection refused');
		expect(body).toContain('NONCANONICAL (local reference fallback, not canonical Postgres results)');
		expect(body).not.toContain('data-source-class="CANONICAL"');
	});

	it('degrades to an explicit unavailable state', () => {
		const { body } = render(DocCorpusPanel, { props: { snapshot: null, search: null, query: '' } });
		expect(body).toContain('SNAPSHOT_UNAVAILABLE');
		expect(body).toContain('docs-corpus-unavailable');
	});
});
