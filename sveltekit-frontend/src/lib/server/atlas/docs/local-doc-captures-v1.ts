import { parse } from 'yaml';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const boardSchema = z.object({
	schema: z.literal('atlas.okf-corpus-wiki-workboard.v1'),
	canonical_authority: z.literal(false),
	updated_at: z.string().max(40),
	entries: z.array(z.object({
		id: z.string().min(1).max(128), name: z.string().max(300),
		version: z.string().max(160), feature_namespace: z.string().max(160),
		completed_stage: z.number().int().min(0).max(7), status: z.string().max(100)
	})).min(1).max(500)
});

export type OkfWorkboardSummaryV1 = {
	totalSpecs: number;
	entries: z.infer<typeof boardSchema>['entries'];
	sourceSha256: string;
	stage4Count: number;
	stage1Count: number;
	sidecarCount: number;
	verifiedAt: string;
	canonicalAuthority: false;
};

/** Read-only summary of `.okf/corpora/corpus-wiki-workboard-v1.yaml` + `master-sidecar-toc-v1.yaml`. */
export async function loadOkfWorkboardSummaryV1(corporaRoot = resolve(process.cwd(), '../.okf/corpora')): Promise<OkfWorkboardSummaryV1 | null> {
	try {
		const [wbRaw, tocRaw] = await Promise.all([
			readFile(resolve(corporaRoot, 'corpus-wiki-workboard-v1.yaml'), 'utf8'),
			readFile(resolve(corporaRoot, 'master-sidecar-toc-v1.yaml'), 'utf8').catch(() => ''),
		]);
		const board = boardSchema.parse(parse(wbRaw, { maxAliasCount: 0 }));
		const entries = board.entries;
		if (new Set(entries.map(entry => entry.id)).size !== entries.length) return null;
		return {
			entries,
			sourceSha256: createHash('sha256').update(wbRaw).digest('hex'),
			totalSpecs: entries.length,
			stage4Count: entries.filter(e => e.completed_stage >= 4).length,
			stage1Count: entries.filter(e => e.completed_stage === 1).length,
			sidecarCount: [...tocRaw.matchAll(/^\s*-\s+id:\s+\S+/gm)].length,
			verifiedAt: board.updated_at,
			canonicalAuthority: false
		};
	} catch {
		return null;
	}
}
