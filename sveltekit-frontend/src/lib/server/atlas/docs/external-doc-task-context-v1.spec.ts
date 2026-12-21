import { describe, expect, it, vi } from 'vitest';
import {
	buildExternalDocTaskContextV1,
	type ExternalDocTaskContextDependenciesV1,
} from './external-doc-task-context-v1.js';
import {
	buildExternalDocContextManifestFromFeatureSnapshotV1,
	buildExternalDocContextManifestV1,
	buildExternalDocLexicalOrdinalMapV1,
	buildExternalDocCandidateOrdinalMapV1,
} from './external-doc-context-manifest-v1.js';
import { verifyExternalDocDenseFeatureSnapshotV1, buildExternalDocDenseFeatureSnapshotV1, buildExternalDocLexicalFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { recommendFromOfficialDocReadbackV1 } from './external-doc-dspy-v1.js';
import { ordinalUniverseMapV1Schema } from '../features/canonical-candidate-v1.js';

const taskKey = 'parent-atlas-versioned-doc-intelligence:DOC-15';
const taskRevision = `sha256:${'a'.repeat(64)}`;
const hit = {
	provider: 'svelte', title: 'Svelte $state', sourceId: 'svelte-docs', url: 'https://svelte.dev/docs/$state',
	product: 'svelte', productVersion: '5.0', authorityClass: 'OFFICIAL', revision: `sha256:${'b'.repeat(64)}`,
	excerpt: 'preview from search must not be returned', badge: 'CANONICAL_POSTGRES' as const,
	sourceClass: 'CANONICAL' as const, pageId: 'page-1', chunkId: 'chunk-1',
	chunkEvidenceRevision: `sha256:${'c'.repeat(64)}`, headingPath: ['Svelte', '$state'],
};

const verifiedReadback = {
	schema: 'atlas.external-doc-citation-readback.v1' as const,
	status: 'VERIFIED' as const,
	blockers: [],
	readOnly: true as const,
	writesPerformed: false as const,
	citations: [{
		schema: 'atlas.external-doc-verified-citation.v1' as const,
		chunkId: 'chunk-1', pageId: 'page-1', documentChunkOrdinal: 4, url: 'https://svelte.dev/docs/$state',
		provider: 'svelte', product: 'svelte', productVersion: '5.0',
		sourceRevision: `sha256:${'b'.repeat(64)}`, chunkEvidenceRevision: `sha256:${'c'.repeat(64)}`,
		startByte: 0, endByte: 40, chunkChecksum: 'd'.repeat(64),
		verifiedText: 'Use $state runes for reactive state in components.',
		sourceAuthority: 'OFFICIAL' as const, canonicalAuthority: false as const,
	}],
};

function dependencies(overrides: Partial<ExternalDocTaskContextDependenciesV1> = {}) {
	const readTask = vi.fn().mockResolvedValue({
		status: 'FOUND',
		task: { key: taskKey, revision: taskRevision, checkboxState: 'Open', sourceRef: 'openspec/tasks.md#L15' },
		identity: {
			logicalTaskKey: taskKey,
			sourceFileSha256: `sha256:${'e'.repeat(64)}`,
			workboardSnapshotSha256: `sha256:${'f'.repeat(64)}`,
		},
	});
	const searchDense = vi.fn().mockResolvedValue({
		query: '', mode: 'POSTGRES_DENSE', hits: [hit], postgresNote: null,
		representationCaveat: 'CORPUS_EXECUTOR_PARITY_UNPROVEN',
		representationAdmission: { status: 'PARITY_UNPROVEN', queryDimension: 768, corpusDimension: 768, queryRecipeRevision: null, corpusRecipeRevision: null, proofUsable: false },
		queryIdentity: { vectorChecksum: `sha256:${'1'.repeat(64)}`, queryRecipeRevision: null }, minSimilarity: 0.45,
	});
	const readback = vi.fn().mockResolvedValue(verifiedReadback);
	return {
		resolveWorkspace: vi.fn().mockResolvedValue({ status: 'TRUSTED', workspaceRevision: `sha256:${'a'.repeat(64)}` }),
		readTask, searchDense, readback,
		requestId: () => 'request-1',
		...overrides,
	} as unknown as ExternalDocTaskContextDependenciesV1 & { readTask: ReturnType<typeof vi.fn>; searchDense: ReturnType<typeof vi.fn>; readback: ReturnType<typeof vi.fn> };
}

describe('buildExternalDocTaskContextV1', () => {
  it('rejects incomplete version scope and mismatched canonical citations in both lanes', async () => {
    const searchLexical = vi.fn().mockResolvedValue({ query: '$state', mode: 'POSTGRES_FTS', postgresNote: null, hits: [hit] });
    const deps = dependencies({ searchLexical });
    const input = { pool: null, taskRef: { logicalTaskKey: taskKey, taskRevision } };
    expect(await buildExternalDocTaskContextV1({ ...input, product: 'svelte' }, deps))
      .toMatchObject({ status: 'BLOCKED_DOC_SCOPE', reason: 'PRODUCT_AND_VERSION_REQUIRED_TOGETHER' });
    expect(searchLexical).not.toHaveBeenCalled();
    const scope = { product: 'svelte', productVersion: '4.0' };
    expect(await buildExternalDocTaskContextV1({ ...input, ...scope, lexicalQuery: '$state' }, deps))
      .toMatchObject({ reason: 'DOC_CITATION_SCOPE_MISMATCH' });
    expect(await buildExternalDocTaskContextV1({ ...input, ...scope, queryVector: Array(768).fill(1) }, deps))
      .toMatchObject({ reason: 'DOC_CITATION_SCOPE_MISMATCH' });
  });

  it('rechecks workspace authority after dense readback', async () => {
    const deps = dependencies({ resolveWorkspace: vi.fn()
      .mockResolvedValueOnce({ status: 'TRUSTED', workspaceRevision: 'w1' })
      .mockResolvedValueOnce({ status: 'UNAVAILABLE', reason: 'NO_OPERATOR_PIN' }) });
    expect(await buildExternalDocTaskContextV1({ pool: null, taskRef: { logicalTaskKey: taskKey, taskRevision },
      queryVector: Array(768).fill(1) }, deps)).toMatchObject({ reason: 'WORKSPACE_AUTHORITY_CHANGED' });
  });
  it('binds official lexical readback to the current task and workspace manifest', async () => {
    const searchLexical = vi.fn().mockResolvedValue({ query: '$state runes', mode: 'POSTGRES_FTS', postgresNote: null, hits: [hit] });
    const deps = dependencies({ searchLexical });
    const result = await buildExternalDocTaskContextV1({ pool: null, taskRef: { logicalTaskKey: taskKey, taskRevision },
      lexicalQuery: '$state runes', product: 'svelte', productVersion: '5.0' }, deps);
    expect(result.status).toBe('VERIFIED_CONTEXT_MANIFEST');
    if (result.status !== 'VERIFIED_CONTEXT_MANIFEST') throw new Error('expected manifest');
    expect(result.contextManifest.schema).toBe('atlas.context-manifest.v2');
    expect(result.contextManifest.identityInput.taskBinding).toMatchObject({ logicalTaskKey: taskKey, taskRevision });
    expect(result.workspaceRevision).toBe(`sha256:${'a'.repeat(64)}`);
    expect(searchLexical).toHaveBeenCalledWith(expect.objectContaining({ canonicalOfficialOnly: true, limit: 4, productVersion: '5.0' }));
    expect(deps.searchDense).not.toHaveBeenCalled();
  });

  it('refuses lexical fallback and authority changes before exposing a manifest', async () => {
    const searchLexical = vi.fn().mockResolvedValue({ query: '$state', mode: 'LOCAL_LEXICAL', hits: [hit], postgresNote: 'down' });
    const deps = dependencies({ searchLexical });
    const input = { pool: null, taskRef: { logicalTaskKey: taskKey, taskRevision }, lexicalQuery: '$state' };
    expect(await buildExternalDocTaskContextV1(input, deps)).toMatchObject({ reason: 'CANONICAL_LEXICAL_SEARCH_UNAVAILABLE' });
    expect(deps.readback).not.toHaveBeenCalled();
    searchLexical.mockResolvedValue({ query: '$state', mode: 'POSTGRES_FTS', postgresNote: null, hits: [hit] });
    const changing = dependencies({ searchLexical, resolveWorkspace: vi.fn()
      .mockResolvedValueOnce({ status: 'TRUSTED', workspaceRevision: `sha256:${'a'.repeat(64)}` })
      .mockResolvedValueOnce({ status: 'UNAVAILABLE', reason: 'NO_OPERATOR_PIN' }) });
    expect(await buildExternalDocTaskContextV1(input, changing)).toMatchObject({ reason: 'WORKSPACE_AUTHORITY_CHANGED' });
  });
	it('refuses DSPy recommendations from unqualified dense ordering before launching a worker', async () => {
		const result = await buildExternalDocTaskContextV1(baseInput, dependencies());
		if (!result.candidateOrdinalMap) throw new Error('expected candidate map');
		const recommendation = await recommendFromOfficialDocReadbackV1({
			requestId: 'dense-refusal', query: '$state runes', readback: verifiedReadback,
			candidateOrdinalMap: result.candidateOrdinalMap, python: 'unreachable-python',
			llamaUrl: 'unreachable-model', repoRoot: '.',
		});
		expect(recommendation).toMatchObject({ status: 'BLOCKED', reason: 'DOC14_DENSE_REPRESENTATION_UNPROVEN' });
	});
	const pool = { query: vi.fn() } as never;
	const baseInput = {
		pool,
		taskRef: { logicalTaskKey: taskKey, taskRevision },
		queryVector: Array.from({ length: 768 }, (_, index) => index === 0 ? 1 : 0),
		queryLabel: '$state runes',
		product: 'svelte',
		productVersion: '5.0',
	};

	it('checks the open task, restricts dense search to official docs, and returns only verified bounded previews', async () => {
		const deps = dependencies();
		const result = await buildExternalDocTaskContextV1({ ...baseInput, limit: 25 }, deps);

		expect(result.status).toBe('VERIFIED_CITATIONS_ONLY');
		expect(result.contextManifest).toBeNull();
		expect(result.contextBlocker).toBe('DENSE_REPRESENTATION_UNPROVEN');
		expect(deps.searchDense).toHaveBeenCalledWith(expect.objectContaining({
			pool, product: 'svelte', productVersion: '5.0', limit: 10, canonicalOfficialOnly: true,
		}));
		expect(deps.readback).toHaveBeenCalledWith(expect.objectContaining({ hits: [hit] }));
		expect(result.candidateSelection[0]).toMatchObject({ selectionStatus: 'PROPOSAL_ONLY', sourceTextIncluded: false });
		expect(result.candidateOrdinalMap).toMatchObject({
			schema: 'atlas.external-doc-candidate-ordinal-map.v1',
			universeKind: 'EXTERNAL_DOC_CHUNK',
			representationAdmission: 'PARITY_UNPROVEN',
			rankingOwner: 'POSTGRES_DENSE_ORDER_ONLY',
			rowCount: 1,
			candidates: [{ candidateOrdinal: 0, retrievalRank: 1, documentChunkOrdinal: 4, chunkId: 'chunk-1', pageId: 'page-1' }],
		});
		expect(result.citations[0]).toMatchObject({ verifiedPreview: expect.any(String), chunkChecksum: 'd'.repeat(64) });
		expect(result.citations[0]).not.toHaveProperty('verifiedText');
		expect(result).toMatchObject({ canonicalAuthority: false, writesPerformed: false, tokenizerAccounting: 'NOT_PERFORMED' });
	});

	it('blocks task context before retrieval when workspace authority is unavailable', async () => {
		const deps = dependencies({ resolveWorkspace: vi.fn().mockResolvedValue({
			status: 'UNAVAILABLE', workspaceRevision: null, reason: 'NO_OPERATOR_PIN',
		}) });
		const result = await buildExternalDocTaskContextV1(baseInput, deps);
		expect(result).toMatchObject({ status: 'BLOCKED_WORKSPACE_AUTHORITY', reason: 'NO_OPERATOR_PIN' });
		expect(deps.searchDense).not.toHaveBeenCalled();
	});

	it('refuses stale task bindings before dense search', async () => {
		const deps = dependencies({
			readTask: vi.fn().mockResolvedValue({ status: 'FOUND', task: { key: taskKey, revision: `sha256:${'9'.repeat(64)}`, checkboxState: 'Open' }, identity: { logicalTaskKey: taskKey } }) as never,
		});
		const result = await buildExternalDocTaskContextV1(baseInput, deps);
		expect(result.status).toBe('TASK_REFERENCE_NOT_CURRENT_OR_OPEN');
		expect(deps.searchDense).not.toHaveBeenCalled();
	});

	it('rejects a candidate map whose row was altered while retaining the original checksum', async () => {
		const result = await buildExternalDocTaskContextV1(baseInput, dependencies());
		if (!result.candidateOrdinalMap) throw new Error('expected candidate map');
		const map = structuredClone(result.candidateOrdinalMap);
		map.candidates[0]!.chunkId = 'different-chunk';
		expect(buildExternalDocContextManifestV1({
			requestId: 'request-1', query: '$state runes', tokenBudget: 2048,
			readback: verifiedReadback, candidateOrdinalMap: map,
		})).toBeNull();
	});

	it('binds lexical selection to the query and independently verified citation identities', () => {
		const map = buildExternalDocLexicalOrdinalMapV1({ readback: verifiedReadback, query: '$state runes' });
		if (!map) throw new Error('expected lexical map');
		expect(buildExternalDocContextManifestV1({ requestId: 'r', query: '$state runes', tokenBudget: 512, readback: verifiedReadback, candidateOrdinalMap: map })).not.toBeNull();
		expect(buildExternalDocContextManifestV1({ requestId: 'r', query: 'different query', tokenBudget: 512, readback: verifiedReadback, candidateOrdinalMap: map })).toBeNull();
		map.candidates[0]!.chunkId = 'different-chunk';
		expect(buildExternalDocContextManifestV1({ requestId: 'r', query: '$state runes', tokenBudget: 512, readback: verifiedReadback, candidateOrdinalMap: map })).toBeNull();
	});

	it('materializes a shared corpus-discriminated feature snapshot from verified lexical ordinals only', () => {
		const ordinalMap = buildExternalDocLexicalOrdinalMapV1({ readback: verifiedReadback, query: '$state runes' });
		if (!ordinalMap) throw new Error('expected lexical map');
		const ordinalEnvelope = ordinalUniverseMapV1Schema.parse({ universeKind: 'EXTERNAL_DOC_CHUNK', ordinalMap });
		const envelope = buildExternalDocLexicalFeatureSnapshotV1({
			ordinalMap: ordinalEnvelope,
			producerRevision: 'external-doc-feature-fixture-v1',
		});
		expect(buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap, producerRevision: 'external-doc-feature-fixture-v1' }))
			.toEqual(envelope);
		expect(envelope).toMatchObject({
			universeKind: 'EXTERNAL_DOC_CHUNK',
			snapshot: {
				featureRevision: 'external-doc-fts-rank-only-v1',
				ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
				rows: [{
					candidateOrdinal: 0,
					retrievalRank: 1,
					identity: {
						corpusId: 'atlas_external_doc_chunks',
						chunkId: 'chunk-1',
						evidenceRevision: `sha256:${'c'.repeat(64)}`,
						startByte: 0,
						endByte: 40,
					},
					featureAvailability: {
						lexicalRank: true,
						lexicalScore: false,
						semanticScore: false,
						astEvidence: false,
						graphEvidence: false,
					},
				}],
			},
		});
		expect(ordinalEnvelope).toMatchObject({
			universeKind: 'EXTERNAL_DOC_CHUNK',
			ordinalMap: { schema: 'atlas.external-doc-lexical-ordinal-map.v1', ordinalMapChecksum: ordinalMap.ordinalMapChecksum },
		});
		if (!envelope || envelope.universeKind !== 'EXTERNAL_DOC_CHUNK') throw new Error('expected document snapshot envelope');
		expect(envelope.snapshot.snapshotChecksum).toMatch(/^[a-f0-9]{64}$/);

		const tampered = structuredClone(ordinalMap);
		tampered.candidates[0]!.chunkId = 'changed-chunk';
		expect(buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: tampered, producerRevision: 'external-doc-feature-fixture-v1' })).toBeNull();
	});

	it('binds the external-document feature snapshot to the existing ContextManifest V2 using fresh PG readback', () => {
		const ordinalMap = buildExternalDocLexicalOrdinalMapV1({ readback: verifiedReadback, query: '$state runes' });
		if (!ordinalMap) throw new Error('expected lexical map');
		const featureSnapshot = buildExternalDocLexicalFeatureSnapshotV1({
			ordinalMap,
			producerRevision: 'external-doc-feature-fixture-v1',
		});
		if (!featureSnapshot) throw new Error('expected feature snapshot');
		const manifest = buildExternalDocContextManifestFromFeatureSnapshotV1({
			requestId: 'request-doc-feature',
			query: '$state runes',
			tokenBudget: 512,
			readback: verifiedReadback,
			featureSnapshot,
		});
		expect(manifest).toMatchObject({
			schema: 'atlas.context-manifest.v2',
			identityInput: {
				ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
				evidenceRevisions: { featureRevision: 'external-doc-fts-rank-only-v1' },
			},
		});
		expect(manifest?.identityInput.queryChecksum).toMatch(/^[a-f0-9]{64}$/);

		const tampered = structuredClone(featureSnapshot);
		if (tampered.universeKind !== 'EXTERNAL_DOC_CHUNK') throw new Error('expected external-doc snapshot');
		tampered.snapshot.rows[0]!.identity.chunkId = 'unbound-chunk';
		expect(buildExternalDocContextManifestFromFeatureSnapshotV1({
			requestId: 'request-doc-feature',
			query: '$state runes',
			tokenBudget: 512,
			readback: verifiedReadback,
			featureSnapshot: tampered,
		})).toBeNull();
		expect(buildExternalDocContextManifestFromFeatureSnapshotV1({
			requestId: 'request-doc-feature',
			query: 'different query',
			tokenBudget: 512,
			readback: verifiedReadback,
			featureSnapshot,
		})).toBeNull();
	});

	it('withholds the ContextManifest and citation previews when PG18 readback blocks', async () => {
		const deps = dependencies({
			readback: vi.fn().mockResolvedValue({
				schema: 'atlas.external-doc-citation-readback.v1', status: 'BLOCKED',
				blockers: [{ chunkId: 'chunk-1', reason: 'SOURCE_REVISION_MISMATCH' }],
				citations: [], readOnly: true, writesPerformed: false,
			}) as never,
		});
		const result = await buildExternalDocTaskContextV1(baseInput, deps);
		expect(result.status).toBe('BLOCKED_READBACK');
		expect(result.contextManifest).toBeNull();
		expect(result.citations).toEqual([]);
		expect(result.candidateOrdinalMap).toBeNull();
		expect(result.candidateSelection).toEqual([]);
	});
});

describe('external document dense diagnostic feature binding', () => {
  it('binds scores by source identity and rejects substitutions', () => {
    const ordinalMap = buildExternalDocCandidateOrdinalMapV1({
      readback: verifiedReadback, queryVectorChecksum: 'sha256:' + '1'.repeat(64),
      queryRecipeRevision: 'stored-anchor-test-v1',
    });
    if (!ordinalMap) throw new Error('expected dense map');
    const score = { chunkId: 'chunk-1', sourceRevision: 'sha256:' + 'b'.repeat(64),
      chunkChecksum: 'd'.repeat(64), cosine: 0.75 };
    const input = { ordinalMap, scores: [score], representationRevision: 'fixture-eg1-v1', producerRevision: 'test-v1' };
    const snapshot = buildExternalDocDenseFeatureSnapshotV1(input);
    expect(snapshot?.snapshot).toMatchObject({ featureRevision: 'external-doc-dense-cosine-diagnostic-v1',
      representationAdmission: 'PARITY_UNPROVEN', rows: [{ cosine: 0.75 }] });
    const verification = { ordinalMap, featureSnapshot: snapshot, expectedRepresentationRevision: 'fixture-eg1-v1', expectedProducerRevision: 'test-v1' };
    expect(verifyExternalDocDenseFeatureSnapshotV1(verification)).toBe(true);
    const altered = structuredClone(snapshot);
    if (!altered || altered.snapshot.schema !== 'atlas.external-doc-dense-feature-snapshot.v1') throw new Error('expected dense snapshot');
    altered.snapshot.rows[0]!.cosine = 0.2;
    expect(verifyExternalDocDenseFeatureSnapshotV1({ ...verification, featureSnapshot: altered })).toBe(false);
    expect(verifyExternalDocDenseFeatureSnapshotV1({ ...verification, expectedRepresentationRevision: 'other' })).toBe(false);
    expect(buildExternalDocDenseFeatureSnapshotV1({ ...input, scores: [{ ...score, chunkId: 'other' }] })).toBeNull();
    expect(buildExternalDocDenseFeatureSnapshotV1({ ...input, scores: [{ ...score, sourceRevision: 'sha256:' + '2'.repeat(64) }] })).toBeNull();
    expect(buildExternalDocDenseFeatureSnapshotV1({ ...input, scores: [{ ...score, cosine: NaN }] })).toBeNull();
    const tampered = structuredClone(ordinalMap);
    tampered.candidates[0]!.chunkChecksum = '3'.repeat(64);
    expect(buildExternalDocDenseFeatureSnapshotV1({ ...input, ordinalMap: tampered })).toBeNull();
    expect(buildExternalDocContextManifestFromFeatureSnapshotV1({ requestId: 'r', query: 'test query',
      tokenBudget: 512, readback: verifiedReadback, featureSnapshot: snapshot })).toBeNull();
  });
});
