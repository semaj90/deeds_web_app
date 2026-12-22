/**
 * Renders one stored AI summary export as a downloadable Markdown report with its hashes and
 * source lineage. Pure: no database access. Titles and file names are untrusted, so they are
 * flattened to one line; a table cell also escapes the column separator.
 */
import { sha256Hex } from './investigation-manifest-v1.js';

export interface ReportSource {
	facetId: string;
	facetKind: string;
	evidenceId: string;
	relevance: number;
	title: string;
	fileName: string | null;
	fileHash: string | null;
}

export interface ReportReview {
	decision: string;
	reviewedBy: number;
	reviewedAt: Date;
	note: string | null;
}

export interface ReportInput {
	caseId: string;
	exportId: string;
	revision: number;
	createdBy: number;
	createdAt: Date;
	modelId: string;
	inputManifestSha256: string;
	facetSnapshotSha256: string;
	summarySha256: string;
	summaryMarkdown: string;
	sources: ReportSource[];
	reviews: ReportReview[];
}

const oneLine = (value: string) => value.replace(/[\r\n\t]+/g, ' ').trim();
const cell = (value: string | null) => (value ? oneLine(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|') : '-');

/** True when the stored text still matches the hash recorded at export time. */
export function summaryMatchesHash(input: { summaryMarkdown: string; summarySha256: string }): boolean {
	return sha256Hex(input.summaryMarkdown) === input.summarySha256;
}

export function buildSummaryReportMarkdown(input: ReportInput): string {
	const latest = [...input.reviews].sort((a, b) => b.reviewedAt.getTime() - a.reviewedAt.getTime())[0];
	const lines = [
		`# Investigation summary, revision ${input.revision}`,
		'',
		'AI-generated draft. Not a finding of fact.',
		'',
		`- Case: ${input.caseId}`,
		`- Export: ${input.exportId}`,
		`- Status: ${latest ? latest.decision : 'DRAFT'}`,
		`- Created: ${input.createdAt.toISOString()} by user ${input.createdBy}`,
		`- Model: ${oneLine(input.modelId)}`,
		`- Summary SHA-256: ${input.summarySha256}`,
		`- Input manifest SHA-256: ${input.inputManifestSha256}`,
		`- Facet snapshot SHA-256: ${input.facetSnapshotSha256}`,
		'',
		'## Summary',
		'',
		input.summaryMarkdown,
		'',
		'## Source lineage',
		'',
		'Facet and evidence links are the ones recorded at export time. Titles, file names and file',
		'hashes are read from the evidence records at download time.',
		'',
		'| Facet | Facet id | Evidence id | Relevance | Title | File | File hash |',
		'|---|---|---|---|---|---|---|',
		...input.sources.map(
			(source) =>
				`| ${cell(source.facetKind)} | ${source.facetId} | ${source.evidenceId} | ${source.relevance.toFixed(2)} | ${cell(source.title)} | ${cell(source.fileName)} | ${cell(source.fileHash)} |`
		),
		'',
		'## Reviews',
		'',
		...(input.reviews.length === 0
			? ['No review recorded.']
			: input.reviews.map(
					(review) =>
						`- ${review.reviewedAt.toISOString()} ${review.decision} by user ${review.reviewedBy}${review.note ? `: ${oneLine(review.note)}` : ''}`
				)),
		''
	];
	return lines.join('\n');
}
