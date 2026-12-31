import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readCapturedDocPageV1 } from '../../../../../../scripts/atlas/lib/read-captured-doc-page-v1.mjs';
import { buildVerifiedCitationPreviewV1 } from './external-doc-citation-readback-v1.js';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const count = z.number().int().nonnegative();
const title = z.string().max(2048).nullable().optional();
const url = z.string().max(2048).url().refine((s) => {
	try {
		const u = new URL(s);
		return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash && !u.search;
	} catch { return false; }
});
const manifest = z.discriminatedUnion('schema', [
	z.object({
		schema: z.literal('atlas.doc-site-capture.v1'), site: z.literal('oaklib'),
		canonicalAuthority: z.literal(false), admission: z.literal('LOCAL_UNADMITTED'),
		capturedAt: z.string(), pageCount: count, failureCount: count, frontierExhausted: z.boolean(),
		pages: z.array(z.object({ title, url })).max(1000)
	}),
	z.object({
		schema: z.literal('atlas.local-doc-snapshot-manifest.v1'), corpusId: z.string().min(1).max(128),
		canonicalAuthority: z.literal(false), admissionState: z.literal('LOCAL_UNADMITTED'),
		generatedAt: z.string(), fetchedPageCount: count, failedPageCount: count,
		versionChannel: z.string().max(32), captureMethod: z.string().max(128),
		pages: z.array(z.object({ title, canonicalUrl: url, status: z.string() })).max(1000)
	})
]);

export interface FirecrawlSnapshotRow {
	site: string;
	corpusId: string;
	snapshotId: string;
	versionChannel?: string | null;
	manifestSha256: string;
	generatedAt: string;
	admissionState: 'LOCAL_UNADMITTED';
	method: string;
	frontierExhausted: boolean | null;
	fetched: number;
	failed: number;
	pages: { title: string; url: string; extractId: string | null }[];
}

/** Keep every capture selectable. Directory names describe start time, not completion. */
export function readFirecrawlSnapshots(root: string): FirecrawlSnapshotRow[] {
	const base = join(root, '.okf', 'docs');
	const rows: FirecrawlSnapshotRow[] = [];
	for (const site of ['oaklib', 'dspy']) {
		const dir = join(base, site, 'snapshots');
		let ids: string[];
		try {
			ids = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
		} catch { continue; }
		for (const snapshotId of ids.sort().reverse().slice(0, 20)) {
			if (!(site === 'oaklib' ? /^\d{8}T\d{6}Z$/ : /^\d{8}T\d{6}Z-[a-f0-9]{12}$/).test(snapshotId)) continue;
			try {
				const path = join(dir, snapshotId, 'manifest.json');
				if (statSync(path).size > 5_000_000) continue;
				const bytes = readFileSync(path);
				const m = manifest.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
				const oak = m.schema === 'atlas.doc-site-capture.v1';
				if (oak !== (site === 'oaklib')) continue;
				const generatedAt = oak ? m.capturedAt : m.generatedAt;
				const fetched = oak ? m.pageCount : m.fetchedPageCount;
				const prefix = oak ? 'https://incatools.github.io/ontology-access-kit/' : 'https://dspy.ai/';
				const manifestSha256 = 'sha256:' + digest(bytes);
				const entries = oak ? m.pages : m.pages.filter(p => p.status === 'FETCHED').map(p => ({ title: p.title, url: p.canonicalUrl }));
				if (!Number.isFinite(Date.parse(generatedAt)) || fetched !== entries.length ||
					new Set(entries.map(p => p.url)).size !== fetched || entries.some(p => !new URL(p.url).href.startsWith(prefix))) continue;
				const supportedDspyChannels = new Set(['3.5.0', '3.4.0', 'current']);
				const versionChannel = oak ? null : m.versionChannel;
				rows.push({
					site, snapshotId, versionChannel, manifestSha256, generatedAt, fetched,
					corpusId: oak ? m.site : m.corpusId, admissionState: 'LOCAL_UNADMITTED',
					method: oak ? 'Site capture' : m.captureMethod,
					frontierExhausted: oak ? m.frontierExhausted : null,
					failed: oak ? m.failureCount : m.failedPageCount,
					pages: entries.map(({ title, url }) => ({
						title: title ?? '', url,
						extractId: oak || (versionChannel !== null && supportedDspyChannels.has(versionChannel) && url.startsWith(prefix + versionChannel + '/'))
							? digest(JSON.stringify([site, snapshotId, manifestSha256, url])) : null
					}))
				});
			} catch { /* Skip incomplete or malformed captures. */ }
		}
	}
	return rows.sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
}

/** User input selects an existing entry by digest. It cannot supply a path or network target. */
export function extractCapturedPage(root: string, rows: FirecrawlSnapshotRow[], id?: string | null) {
	if (id == null) return null;
	const blocked = { status: 'BLOCKED' as const };
	if (!/^[a-f0-9]{64}$/.test(id)) return blocked;
	for (const row of rows) {
		const page = row.pages.find(p => p.extractId === id);
		if (!page) continue;
		try {
			const capture = readCapturedDocPageV1({ root, site: row.site, snapshot: row.snapshotId, url: page.url, maxBytes: 100000 });
			if (capture.manifestSha256 !== row.manifestSha256 ||
				'sha256:' + digest(capture.markdown) !== capture.sourceRevision) return blocked;
			return {
				status: 'LOCAL_UNADMITTED' as const,
				site: row.site,
				corpusId: row.corpusId,
				title: page.title || capture.title || page.url,
				versionChannel: row.versionChannel ?? capture.productVersion ?? null,
				url: page.url,
				snapshotId: row.snapshotId,
				manifestSha256: row.manifestSha256,
				markdownSha256: capture.sourceRevision,
				htmlSha256: capture.htmlSha256,
				integrityVerified: true as const,
				canonicalAuthority: false as const,
				fullMarkdown: capture.markdown,
				...buildVerifiedCitationPreviewV1({ verifiedText: capture.markdown, sourceStartByte: 0, query: '' })
			};
		} catch { return blocked; }
	}
	return blocked;
}
