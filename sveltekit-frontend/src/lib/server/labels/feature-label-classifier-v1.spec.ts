// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { classifyFeatureLabelV1, sampleForFeatureLabelReviewV1, scopeSourceRefV1 } from './feature-label-classifier-v1.js';
import { evaluateFeatureLabelReviewV1, type FeatureLabelReviewRowV1 } from './feature-label-review-eval-v1.js';

const classify = (sourceRef: string, featureLabel?: string) => classifyFeatureLabelV1({ sourceRef, featureLabel });

describe('feature label scope filter', () => {
	it('excludes build output, third-party trees, backups and non-source files', () => {
		expect(scopeSourceRefV1('simd-bridge/rust/target/release/.fingerprint/serde/run.json')).toBe('BUILD_OR_VENDOR');
		expect(scopeSourceRefV1('llama-cpp-turboquant-gemma4/tools/server/webui/src/lib/a.ts')).toBe('THIRD_PARTY_TREE');
		expect(scopeSourceRefV1('backups/atlas-2026/qdrant/kb_notecards.snapshot')).toBe('BACKUP_LOG_OR_SCRATCH');
		expect(scopeSourceRefV1('sveltekit-frontend/src/routes/api/x/+server.ts.any-backup')).toBe('BACKUP_LOG_OR_SCRATCH');
		expect(scopeSourceRefV1('scripts/api-cleanup/reports/backup-2025-12-14T20-51-26-276Z/chat/+server.ts')).toBe('BACKUP_LOG_OR_SCRATCH');
		expect(scopeSourceRefV1('sveltekit-frontend/docs/obsidian-vault/Files/src__routes__api___server.md')).toBe('GENERATED_MIRROR');
		expect(scopeSourceRefV1('sveltekit-frontend/tests/routes/auto/api/codebase/wiki.test.ts')).toBe('GENERATED_MIRROR');
		expect(scopeSourceRefV1('docs/atlas/LLMS.md')).toBe('GENERATED_MIRROR');
		expect(scopeSourceRefV1('src/lib/server/backup-service.ts')).toBeNull();
		expect(scopeSourceRefV1('data/graph_nodes.json')).toBe('NOT_SOURCE_OR_DOC');
		expect(scopeSourceRefV1('')).toBe('MISSING_SOURCE_REF');
		expect(scopeSourceRefV1('src/lib/server/db/client.ts')).toBeNull();
	});
});

describe('feature label classifier', () => {
	it('uses specific role, then topic, then generic role, and keeps the alternates', () => {
		expect(classify('sveltekit-frontend/src/routes/api/search/+server.ts')).toMatchObject({ status: 'PROPOSED', key: 'retrieval', alternates: ['api-route'] });
		expect(classify('sveltekit-frontend/src/routes/api/glossary/+server.ts')).toMatchObject({ key: 'api-route', tier: 'GENERIC_ROLE' });
		expect(classify('src/routes/(app)/cases/+page.svelte', '+page.svelte')).toMatchObject({ key: 'ui-component' });
		expect(classify('src/routes/api/sse/[id]/+server.ts')).toMatchObject({ key: 'svelte-realtime', tier: 'SPECIFIC_ROLE' });
		expect(classify('src/lib/server/db/client.ts')).toMatchObject({ key: 'database' });
	});

	it('splits camelCase but never matches inside a longer word', () => {
		expect(classify('src/lib/GraphifyViewer.ts')).toMatchObject({ key: 'graph' });
		expect(classify('src/lib/utils/storage.ts', 'storage.ts')).toEqual({ status: 'UNRESOLVED' });
		expect(classify('src/lib/utils/something.ts', 'something.ts')).toEqual({ status: 'UNRESOLVED' });
	});

	it('reports two competing topics as ambiguous, and never proposes general', () => {
		expect(classify('src/lib/server/cache/graph-cache.ts')).toMatchObject({ status: 'AMBIGUOUS', candidates: ['cache', 'graph'] });
		expect(classify('src/lib/utils/date.ts', 'date.ts')).toEqual({ status: 'UNRESOLVED' });
	});

	it('samples each stratum deterministically, once per source', () => {
		const rows = Array.from({ length: 60 }, (_, i) => ({ sourceRef: `src/${i % 40}.ts`, stratum: i % 40 < 20 ? 'A' : 'B' }));
		const sample = sampleForFeatureLabelReviewV1(rows, 5, 'seed');
		expect(sample).toHaveLength(10);
		expect(new Set(sample.map((r) => r.sourceRef)).size).toBe(10);
		expect(sampleForFeatureLabelReviewV1([...rows].reverse(), 5, 'seed').map((r) => r.sourceRef)).toEqual(sample.map((r) => r.sourceRef));
	});
});

describe('feature label review eval', () => {
	const manifest = `sha256:${'a'.repeat(64)}`;
	const predictions = [
		{ sourceRef: 'a', predictedKey: 'cache', stratum: 'PROPOSED:cache' },
		{ sourceRef: 'b', predictedKey: 'graph', stratum: 'PROPOSED:graph' },
		{ sourceRef: 'c', predictedKey: null, stratum: 'UNRESOLVED' },
		{ sourceRef: 'd', predictedKey: 'cache', stratum: 'PROPOSED:cache' },
	];
	const row = (sourceRef: string, reviewedKey: string, minute: number, extra: Partial<FeatureLabelReviewRowV1> = {}): FeatureLabelReviewRowV1 => ({
		schema: 'atlas.feature-label-review.v1', sampleManifestSha256: manifest, sourceRef, reviewedKey, reviewer: 'r1',
		reviewedAt: `2026-11-28T10:0${minute}:00.000Z`, secondReviewedKey: null, secondReviewer: null, secondReviewedAt: null, ...extra,
	});
	const run = (rows: unknown[]) => evaluateFeatureLabelReviewV1({ rows, predictions, sampleManifestSha256: manifest, stratumPopulation: { 'PROPOSED:cache': 300, 'PROPOSED:graph': 100 } });

	it('scores answered rows, coverage and population-weighted accuracy, but stays below the floor', () => {
		const result = run([row('a', 'cache', 1), row('b', 'database', 2), row('c', 'agent', 3), row('d', 'SKIP', 4)]);
		expect(result).toMatchObject({ status: 'BELOW_TRUST_FLOOR', answeredAccuracy: 0.5, coverage: 0.6667, populationWeightedAccuracy: 0.75 });
		expect(result.counts).toMatchObject({ scored: 3, abstainedByReviewer: 1 });
	});

	it('removes a row from gold when the second reviewer disagrees', () => {
		const result = run([row('a', 'cache', 1, { secondReviewedKey: 'graph', secondReviewer: 'r2', secondReviewedAt: '2026-11-28T11:00:00.000Z' }), row('b', 'graph', 2)]);
		expect(result.counts).toMatchObject({ scored: 1, secondReviewDisagreements: 1 });
	});

	it('rejects bulk-stamped reviews and a second review with no label, and reports no metrics', () => {
		const bulk = run(['a', 'b', 'c', 'd'].map((ref) => row(ref, 'cache', 1)));
		expect(bulk.status).toBe('REVIEW_REJECTED');
		expect(bulk.integrityFailures.join()).toContain('BULK_TIMESTAMP:4_rows');
		expect([bulk.answeredAccuracy, bulk.perClass]).toEqual([null, {}]);
		const hollow = run([row('a', 'cache', 1, { secondReviewer: 'r2', secondReviewedAt: '2026-11-28T11:00:00.000Z' })]);
		expect(hollow.integrityFailures.join()).toContain('SECOND_REVIEW_INCOMPLETE');
	});

	it('rejects the legacy calibration row shape and rows outside the sample', () => {
		expect(run([{ packetKey: 'x', reviewStatus: 'REVIEWED' }]).status).toBe('REVIEW_REJECTED');
		expect(run([row('zzz', 'cache', 1)]).integrityFailures).toContain('NOT_IN_SAMPLE:zzz');
	});
});
