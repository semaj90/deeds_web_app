// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { extractCapturedPage, readFirecrawlSnapshots } from './firecrawl-snapshot-listing-v1.js';

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const root = mkdtempSync(join(tmpdir(), 'okf-capture-'));
const dir = join(root, '.okf/docs/oaklib/snapshots/20261223T173315Z');
const url = 'https://incatools.github.io/ontology-access-kit/introduction.html';
const text = 'é'.repeat(601);
const page = { url, title: 'OAK', file: 'intro', markdownSha256: sha(text), htmlSha256: sha('html') };
function fixture(pages = [page]) {
	mkdirSync(join(dir, 'pages'), { recursive: true });
	writeFileSync(join(dir, 'pages/intro.md'), text);
	writeFileSync(join(dir, 'pages/intro.html'), 'html');
	writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
		schema: 'atlas.doc-site-capture.v1', site: 'oaklib', canonicalAuthority: false,
		admission: 'LOCAL_UNADMITTED', capturedAt: '2026-12-23T17:35:01Z',
		pageCount: pages.length, failureCount: 2, frontierExhausted: false, pages
	}));
	return readFirecrawlSnapshots(root);
}
afterEach(() => rmSync(join(root, '.okf'), { recursive: true, force: true }));

it('selects only by manifest-bound digest and checks both files before extracting', () => {
	const rows = fixture();
	expect(rows[0]).toMatchObject({ corpusId: 'oaklib', fetched: 1, failed: 2 });
	const id = rows[0]!.pages[0]!.extractId!;
	const result = extractCapturedPage(root, rows, id);
	expect(result?.status).toBe('LOCAL_UNADMITTED');
	if (result?.status === 'LOCAL_UNADMITTED') {
		expect(Buffer.byteLength(result.verifiedPreview)).toBe(result.previewSourceByteEnd);
		expect(result.previewSourceByteEnd).toBeLessThanOrEqual(1024);
	}
	for (const file of ['intro.html', 'intro.md']) {
		fixture();
		writeFileSync(join(dir, 'pages', file), 'tampered');
		expect(extractCapturedPage(root, rows, id)).toEqual({ status: 'BLOCKED' });
	}
	const changed = fixture([{ ...page, title: 'changed' }]);
	expect(extractCapturedPage(root, rows, id)?.status).toBe('BLOCKED');
	expect(extractCapturedPage(root, changed, id)?.status).toBe('BLOCKED');
	expect(extractCapturedPage(root, changed, '../intro')?.status).toBe('BLOCKED');
});

it('refuses duplicate URLs and foreign origins', () => {
	expect(fixture([page, page])).toEqual([]);
	expect(fixture([{ ...page, url: 'https://example.org/intro' }])).toEqual([]);
});
