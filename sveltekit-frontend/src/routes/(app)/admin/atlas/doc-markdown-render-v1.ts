/**
 * Safe Markdown renderer for locally captured documentation in /admin/atlas.
 * Uses the already-installed `marked` parser with strict HTML escaping and
 * URL-scheme filtering (zero raw HTML execution, no javascript:/data: links).
 */
import { Marked } from 'marked';

export interface DocumentHeadingV1 {
	level: number;
	text: string;
	id: string;
}

export interface RenderedDocMarkdownV1 {
	html: string;
	headings: DocumentHeadingV1[];
}

function escapeHtml(raw: string): string {
	return raw
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
	const base = text
		.toLowerCase()
		.replace(/<[^>]*>/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '') || 'section';
	const count = seen.get(base) ?? 0;
	seen.set(base, count + 1);
	return count === 0 ? `doc-h-${base}` : `doc-h-${base}-${count}`;
}

export function sanitizeDocHref(href: string | null | undefined): string | null {
	if (!href) return null;
	const trimmed = href.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
			return parsed.href;
		}
		return null;
	} catch {
		return null;
	}
}

export function renderCapturedMarkdownSafeV1(markdown: string): RenderedDocMarkdownV1 {
	const headings: DocumentHeadingV1[] = [];
	const seenIds = new Map<string, number>();

	const instance = new Marked({
		gfm: true,
		breaks: false
	});

	instance.use({
		renderer: {
			// Escape all inline/block raw HTML so captured <script>/<iframe>/on* never execute.
			html({ text }) {
				return escapeHtml(text);
			},
			heading({ tokens, depth }) {
				const inner = this.parser.parseInline(tokens);
				const plain = inner.replace(/<[^>]*>/g, '').trim();
				const id = slugifyHeading(plain, seenIds);
				headings.push({ level: depth, text: plain, id });
				return `<h${depth} id="${escapeHtml(id)}">${inner}</h${depth}>\n`;
			},
			link({ href, title, tokens }) {
				const inner = this.parser.parseInline(tokens);
				const safeHref = sanitizeDocHref(href);
				if (!safeHref) return `<span>${inner}</span>`;
				const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
				const external = /^https?:\/\//i.test(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : '';
				return `<a href="${escapeHtml(safeHref)}"${titleAttr}${external}>${inner}</a>`;
			},
			image({ text, href }) {
				// Do not auto-fetch remote images inside local doc previews; preserve alt text.
				return `<span class="doc-img-ref">[image: ${escapeHtml(text || href || '')}]</span>`;
			}
		}
	});

	const html = instance.parse(markdown, { async: false }) as string;
	return { html, headings };
}
