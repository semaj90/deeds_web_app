/** Read-only listing of local Firecrawl snapshots under .okf/docs. Reference only, never admitted evidence. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface FirecrawlSnapshotRow {
	corpusId: string;
	snapshotId: string;
	generatedAt: string | null;
	admissionState: string;
	fetched: number;
	failed: number;
	pages: { title: string; url: string }[];
}

/** Latest snapshot per corpusId. Unreadable manifests are skipped. */
export function readFirecrawlSnapshots(root: string): FirecrawlSnapshotRow[] {
	const base = join(root, '.okf', 'docs');
	if (!existsSync(base)) return [];
	const latest = new Map<string, FirecrawlSnapshotRow>();
	for (const product of readdirSync(base)) {
		const dir = join(base, product, 'snapshots');
		if (!existsSync(dir)) continue;
		for (const snapshotId of readdirSync(dir).sort()) {
			try {
				const m = JSON.parse(readFileSync(join(dir, snapshotId, 'manifest.json'), 'utf8'));
				const pages = (Array.isArray(m.pages) ? m.pages : [])
					.map((p: { title?: unknown; canonicalUrl?: unknown }) => ({ title: String(p.title ?? ''), url: String(p.canonicalUrl ?? '') }))
					.filter((p: { url: string }) => p.url.startsWith('https://'));
				latest.set(String(m.corpusId), {
					corpusId: String(m.corpusId),
					snapshotId,
					generatedAt: m.generatedAt ?? null,
					admissionState: String(m.admissionState ?? 'UNKNOWN'),
					fetched: Number(m.fetchedPageCount ?? pages.length),
					failed: Number(m.failedPageCount ?? 0),
					pages
				});
			} catch { /* skip partial or unreadable snapshot */ }
		}
	}
	return [...latest.values()].sort((a, b) => a.corpusId.localeCompare(b.corpusId));
}
