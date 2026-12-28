#!/usr/bin/env node
/**
 * Split one saved W3C spec page into a section index (heading to heading).
 * Page text is data only and is never executed. No database. No network unless --check, which fetches each
 * linked public http(s) document once for its status, title, last-modified date and cited anchors.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPEC_URL = 'https://www.w3.org/TR/webgpu/';
/** Word-to-place tables: consulted for lookup, never ranked against prose sections. */
const LOOKUP_RE = /\b(terms defined|idl index)\b/i;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', sect: '§', times: '×', le: '≤', ge: '≥', ne: '≠', larr: '←', rarr: '→', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋' };

export const sha256 = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

const unescapeHtml = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, name) => {
	if (name[0] !== '#') return ENTITIES[name] ?? all;
	const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
	return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

export const stripHtml = (html) => unescapeHtml(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function parsePage(raw) {
	const text = raw.toString('utf8');
	const body = text.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ');
	return { text, body, heads: [...body.matchAll(/<h([2-6])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)] };
}

export function splitSections(raw, { sourceUrl = SPEC_URL, filePath, fetchedAt }) {
	const { text, body, heads } = parsePage(raw);
	const date = text.match(/<time[^>]*datetime="([^"]+)"/) ?? text.match(/datetime="?([\d-]{10})/);
	const sourceSha = sha256(raw);
	return heads.map((head, i) => {
		const anchor = head[2].match(/\bid="?([^"\s>]+)/)?.[1] ?? `h${i}`;
		const content = stripHtml(body.slice(head.index + head[0].length, heads[i + 1]?.index ?? body.length));
		const heading = stripHtml(head[3]);
		return {
			title_id: `title:w3c-webgpu:${sha256(anchor).slice(7, 19)}`,
			anchor,
			level: Number(head[1]),
			heading,
			role: LOOKUP_RE.test(heading) ? 'lookup' : 'ranked',
			chars: [...content].length,
			source_url: `${sourceUrl}#${anchor}`,
			file_path: filePath,
			document_date: date?.[1] ?? null,
			fetched_at: fetchedAt,
			source_sha256: sourceSha,
			text_sha256: sha256(content),
			text: content,
		};
	});
}

const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'gi');
const value = (match) => unescapeHtml(match[1] ?? match[2] ?? match[3]);
const decode = (fragment) => {
	try {
		return decodeURIComponent(fragment);
	} catch {
		return fragment;
	}
};

export function linkKind(url) {
	const { hostname } = new URL(url);
	if (hostname === 'github.com') return 'github';
	if (/(^|\.)(rfc-editor|ietf)\.org$/.test(hostname)) return 'rfc';
	return /(^|\.)(w3|whatwg|khronos|unicode|ecma-international)\.org$|\.github\.io$|^(tc39\.es|drafts\.)/.test(hostname) ? 'spec' : 'other';
}

/** Map every element id on the page to the section (heading to heading) that contains it. */
export function idSections(raw, sections) {
	const { body, heads } = parsePage(raw);
	const owner = new Map();
	let section = -1;
	for (const match of body.matchAll(attr('id'))) {
		while (section + 1 < heads.length && heads[section + 1].index <= match.index) section += 1;
		if (section >= 0) owner.set(value(match), sections[section]);
	}
	return owner;
}

/** Every <a href> on the page, grouped by target document, with the title_id of each section that cites it. */
export function extractLinks(raw, sections, sourceUrl = SPEC_URL) {
	const { body, heads } = parsePage(raw);
	const ids = new Set([...body.matchAll(attr('id'))].map(value));
	const internal = new Map();
	const documents = new Map();
	let total = 0;
	let section = -1;
	for (const tag of body.matchAll(/<a\b[^>]*>/gi)) {
		const href = [...tag[0].matchAll(attr('href'))][0];
		if (!href || /class\s*=\s*["']?[^"'>]*self-link/i.test(tag[0])) continue;
		while (section + 1 < heads.length && heads[section + 1].index <= tag.index) section += 1;
		const citedBy = sections[section]?.title_id ?? 'preamble';
		let url;
		try {
			url = new URL(value(href), sourceUrl);
		} catch {
			continue;
		}
		if (!/^https?:$/.test(url.protocol)) continue;
		total += 1;
		const fragment = decode(url.hash.slice(1));
		url.hash = '';
		const add = (map, key, make) => {
			if (!map.has(key)) map.set(key, { ...make, count: 0, cited_by: new Set() });
			const entry = map.get(key);
			entry.count += 1;
			entry.cited_by.add(citedBy);
			return entry;
		};
		if (url.href === sourceUrl) {
			add(internal, fragment, { anchor: fragment, resolves: !fragment || ids.has(fragment) });
			continue;
		}
		const doc = add(documents, url.href, { url: url.href, kind: linkKind(url.href), fragments: new Map() });
		if (fragment) doc.fragments.set(fragment, (doc.fragments.get(fragment) ?? 0) + 1);
	}
	const flat = (entry) => ({ ...entry, cited_by: [...entry.cited_by] });
	return {
		total,
		internal: [...internal.values()].map(flat),
		documents: [...documents.values()]
			.map((doc) => ({ ...flat(doc), fragments: [...doc.fragments].map(([fragment, count]) => ({ fragment, count })) }))
			.sort((a, b) => b.count - a.count || a.url.localeCompare(b.url)),
	};
}

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)|\.local$/i;

/** Adds status, title, last_modified and fragment presence. A missing anchor may be script-rendered. */
export async function checkDocument(doc, fetcher = fetch) {
	if (PRIVATE_HOST_RE.test(new URL(doc.url).hostname)) return { ...doc, status: null, error: 'PRIVATE_HOST' };
	try {
		const response = await fetcher(doc.url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'spec-link-check' } });
		const html = /html/i.test(response.headers.get('content-type') ?? '') ? await response.text() : '';
		const checkable = response.ok && html && doc.kind !== 'github';
		const ids = checkable ? new Set([...html.matchAll(attr('(?:id|name)'))].map(value)) : null;
		return {
			...doc,
			status: response.status,
			final_url: response.url || doc.url,
			title: stripHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || null,
			last_modified: response.headers.get('last-modified'),
			fragments: doc.fragments.map((item) => ({ ...item, found: ids ? ids.has(item.fragment) : null })),
		};
	} catch (error) {
		return { ...doc, status: null, error: error.cause?.code ?? error.name };
	}
}

/** Exact, case-sensitive, whole-identifier matches. Returns total hits per word (zero hits omitted). */
export function wordHits(text, words) {
	const hits = {};
	for (const word of words) {
		const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const count = text.match(new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g'))?.length ?? 0;
		if (count) hits[word] = count;
	}
	return hits;
}

/** Ranked sections by distinct words matched, then match density. Lookup tables are reported separately. */
export function searchSections(sections, words, { limit = 4 } = {}) {
	const scored = sections
		.map((section) => ({ section, hits: wordHits(`${section.heading} ${section.text}`, words) }))
		.filter((entry) => Object.keys(entry.hits).length);
	const weight = (entry) => Object.values(entry.hits).reduce((sum, n) => sum + n, 0) / Math.max(entry.section.chars, 500);
	const ranked = scored
		.filter((entry) => entry.section.role === 'ranked')
		.sort((a, b) => Object.keys(b.hits).length - Object.keys(a.hits).length || weight(b) - weight(a) || a.section.anchor.localeCompare(b.section.anchor))
		.slice(0, limit);
	const lookup = scored.filter((entry) => entry.section.role === 'lookup').map((entry) => ({ anchor: entry.section.anchor, hits: entry.hits }));
	return { ranked, lookup };
}

/** Index rows keep metadata only; section text is re-derived from the saved page. */
export const indexRows = (sections) => sections.map(({ text, ...row }) => row);

export function loadSpec(root, htmlPath) {
	const path = resolve(root, htmlPath);
	const raw = readFileSync(path);
	return splitSections(raw, {
		filePath: relative(root, path).replaceAll('\\', '/'),
		fetchedAt: statSync(path).mtime.toISOString(),
	});
}

async function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
	const html = arg('html', '.tmp/atlas/w3c-webgpu/webgpu.html');
	const sections = loadSpec(root, html);
	const out = resolve(root, arg('out', '.tmp/atlas/w3c-webgpu/sections-v1.jsonl'));
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(`${out}.partial`, `${indexRows(sections).map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
	renameSync(`${out}.partial`, out);
	console.log(JSON.stringify({
		out,
		sections: sections.length,
		lookup: sections.filter((s) => s.role === 'lookup').map((s) => s.heading),
		uniqueTitleIds: new Set(sections.map((s) => s.title_id)).size,
		documentDate: sections[0]?.document_date ?? null,
	}));
	const links = extractLinks(readFileSync(resolve(root, html)), sections);
	const check = process.argv.includes('--check');
	if (check) {
		const queue = links.documents.map((doc, i) => [i, doc]);
		const worker = async () => {
			for (let next = queue.shift(); next; next = queue.shift()) links.documents[next[0]] = await checkDocument(next[1]);
		};
		await Promise.all([worker(), worker(), worker(), worker()]);
	}
	const linksOut = resolve(dirname(out), 'links-v1.json');
	const report = { schema: 'atlas.spec-links.v1', canonicalAuthority: false, source_url: SPEC_URL, source_sha256: sections[0]?.source_sha256, checkedAt: check ? new Date().toISOString() : null, ...links };
	writeFileSync(`${linksOut}.partial`, `${JSON.stringify(report)}\n`, 'utf8');
	renameSync(`${linksOut}.partial`, linksOut);
	const count = (list, key) => list.reduce((acc, item) => ({ ...acc, [item[key]]: (acc[item[key]] ?? 0) + 1 }), {});
	const fragments = links.documents.flatMap((doc) => doc.fragments);
	console.log(JSON.stringify({
		out: linksOut,
		links: links.total,
		internalAnchors: links.internal.length,
		unresolvedInternal: links.internal.filter((item) => !item.resolves).map((item) => item.anchor),
		documents: links.documents.length,
		byKind: count(links.documents, 'kind'),
		byStatus: check ? count(links.documents, 'status') : 'not checked',
		externalAnchors: { cited: fragments.length, found: fragments.filter((f) => f.found === true).length, notFound: fragments.filter((f) => f.found === false).length, notCheckable: fragments.filter((f) => f.found == null).length },
	}));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
