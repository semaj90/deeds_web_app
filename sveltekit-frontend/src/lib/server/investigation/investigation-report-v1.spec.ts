// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './investigation-manifest-v1.js';
import { buildSummaryReportMarkdown, summaryMatchesHash, type ReportInput } from './investigation-report-v1.js';

const summaryMarkdown = '## WHO\nThe clerk had access.';
const base: ReportInput = {
	caseId: 'case-1',
	exportId: 'export-1',
	revision: 3,
	createdBy: 1,
	createdAt: new Date('2026-01-02T03:04:05Z'),
	modelId: 'stub-model',
	inputManifestSha256: 'a'.repeat(64),
	facetSnapshotSha256: 'b'.repeat(64),
	summarySha256: sha256Hex(summaryMarkdown),
	summaryMarkdown,
	sources: [
		{ facetId: 'f1', facetKind: 'WHO', evidenceId: 'e1', relevance: 0.9, title: 'Badge | log\nrow', fileName: null, fileHash: 'abc' }
	],
	reviews: []
};

describe('investigation summary report', () => {
	it('carries the hashes, the summary text and one row per source', () => {
		const report = buildSummaryReportMarkdown(base);
		for (const value of [base.summarySha256, base.inputManifestSha256, base.facetSnapshotSha256, summaryMarkdown]) {
			expect(report).toContain(value);
		}
		expect(report).toContain('| WHO | f1 | e1 | 0.90 | Badge \\| log row | - | abc |');
		expect(report).toContain('Status: DRAFT');
		expect(report).toContain('No review recorded.');
	});

	it('takes the status from the newest review regardless of input order', () => {
		const report = buildSummaryReportMarkdown({
			...base,
			reviews: [
				{ decision: 'APPROVED', reviewedBy: 2, reviewedAt: new Date('2026-01-03T00:00:00Z'), note: null },
				{ decision: 'REJECTED', reviewedBy: 3, reviewedAt: new Date('2026-01-04T00:00:00Z'), note: 'wrong\ndate' }
			]
		});
		expect(report).toContain('Status: REJECTED');
		expect(report).toContain('REJECTED by user 3: wrong date');
	});

	it('detects stored text that no longer matches its hash', () => {
		expect(summaryMatchesHash(base)).toBe(true);
		expect(summaryMatchesHash({ ...base, summaryMarkdown: `${summaryMarkdown} ` })).toBe(false);
	});
});
