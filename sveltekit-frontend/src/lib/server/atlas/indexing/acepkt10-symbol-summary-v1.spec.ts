import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	ACEPKT10_MAX_SUMMARY_CHARS,
	ACEPKT10_PROMPT_REVISION_V1,
	redactAndBoundSummaryV1,
	summarizeAcePkt10SymbolsV1,
} from '../../../../../../scripts/atlas/summarize-acepkt10-symbols-v1.mts';

const REPO_ROOT = path.resolve(process.cwd(), '..');

describe('ACEPKT-10 bounded per-symbol summary helper', () => {
	it('produces deterministic, bounded, revision-stamped derived-only symbol summaries', async () => {
		const r1 = await summarizeAcePkt10SymbolsV1(
			{ file: 'scripts/atlas/lib/kanban-params-v1.mjs', skipSidecar: true },
			{ root: REPO_ROOT },
		);
		const r2 = await summarizeAcePkt10SymbolsV1(
			{ file: 'scripts/atlas/lib/kanban-params-v1.mjs', skipSidecar: true },
			{ root: REPO_ROOT },
		);

		expect(r1.schema).toBe('atlas.acepkt10-symbol-summaries.v1');
		expect(r1.derivedOnly).toBe(true);
		expect(r1.isIdentity).toBe(false);
		expect(r1.canonicalAuthority).toBe(false);
		expect(r1.writesPerformed).toBe(false);
		expect(r1.prompt_revision).toBe(ACEPKT10_PROMPT_REVISION_V1);
		expect(r1.outputSha256).toBe(r2.outputSha256);
		expect(r1.symbolCount).toBeGreaterThan(0);

		for (const item of r1.summaries) {
			expect(item.derivedOnly).toBe(true);
			expect(item.isIdentity).toBe(false);
			expect(item.source_revision).toBe(r1.source_revision);
			expect(item.prompt_revision).toBe(ACEPKT10_PROMPT_REVISION_V1);
			expect(item.summary.length).toBeLessThanOrEqual(ACEPKT10_MAX_SUMMARY_CHARS);
			expect(item.utf8_byte_span.verified).toBe(true);
		}
	});

	it('stamps injected model provenance and redacts credential-shaped strings', async () => {
		expect(redactAndBoundSummaryV1('postgresql://admin:s3cr3tPass@127.0.0.1:5434/db')).toContain('[REDACTED]');
		const res = await summarizeAcePkt10SymbolsV1(
			{ file: 'scripts/atlas/lib/kanban-params-v1.mjs', maxSymbols: 2, skipSidecar: true },
			{
				root: REPO_ROOT,
				summarizer: async ({ symbolName }) => ({
					model: 'ornith-1.5-9b',
					summary: `Validates typed parameters for ${symbolName} `.repeat(20),
				}),
			},
		);
		expect(res.model).toBe('ornith-1.5-9b');
		expect(res.modelKind).toBe('injected_llm');
		expect(res.summaries[0]!.summary.length).toBeLessThanOrEqual(ACEPKT10_MAX_SUMMARY_CHARS);
	});
});
