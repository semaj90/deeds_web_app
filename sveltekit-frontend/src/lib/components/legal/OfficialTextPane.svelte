<script lang="ts">
	import { untrack } from 'svelte';

	interface Chunk {
		id: string;
		content: string;
		chunkIndex: number;
		pageStart?: number | null;
		pageEnd?: number | null;
		tokenCount?: number | null;
		citations?: string[];
		nodeHeading?: string | null;
		nodeCitation?: string | null;
		nodePath?: string | null;
	}

	type ChunkInput = Chunk | Record<string, unknown>;

	let {
		documentId,
		nodeId = null,
		initialChunks = [],
		onCitationClick,
	}: {
		documentId: string;
		nodeId?: string | null;
		initialChunks?: ChunkInput[];
		onCitationClick?: (citation: string) => void;
	} = $props();

	function optionalString(value: unknown) {
		return typeof value === 'string' && value.length > 0 ? value : null;
	}

	function normalizeCitations(value: unknown, fallback: string | null) {
		if (Array.isArray(value)) {
			return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
		}

		return fallback ? [fallback] : [];
	}

	function normalizeChunk(input: ChunkInput): Chunk {
		const record = input as Record<string, unknown>;
		const nodeCitation = optionalString(record.nodeCitation ?? record.node_citation ?? record.citation_label);

		return {
			id: String(record.id ?? ''),
			content: String(record.content ?? record.chunk_text ?? ''),
			chunkIndex: Number(record.chunkIndex ?? record.chunk_index ?? 0),
			pageStart: typeof (record.pageStart ?? record.page_start) === 'number'
				? (record.pageStart ?? record.page_start) as number
				: null,
			pageEnd: typeof (record.pageEnd ?? record.page_end) === 'number'
				? (record.pageEnd ?? record.page_end) as number
				: null,
			tokenCount: typeof (record.tokenCount ?? record.token_count) === 'number'
				? (record.tokenCount ?? record.token_count) as number
				: null,
			citations: normalizeCitations(record.citations, nodeCitation),
			nodeHeading: optionalString(record.nodeHeading ?? record.node_heading ?? record.heading),
			nodeCitation,
			nodePath: optionalString(record.nodePath ?? record.node_path),
		};
	}

	const initialNormalizedChunks = untrack(() => initialChunks.map(normalizeChunk));

	let chunks = $state<Chunk[]>(initialNormalizedChunks);
	let page = $state(1);
	let loading = $state(false);
	let hasMore = $state(initialNormalizedChunks.length === 20);
	let error = $state<string | null>(null);

	// Reload when nodeId changes. loadChunks() reads `loading` synchronously, so it must run untracked:
	// otherwise `loading` becomes an effect dependency and every completed fetch re-runs the effect,
	// clears the chunks and refetches forever (observed: ~60 requests/s, text never rendered).
	$effect(() => {
		if (nodeId !== undefined) {
			untrack(() => {
				chunks = [];
				page = 1;
				hasMore = true;
				loadChunks(1, true);
			});
		}
	});

	// A reset (new section) supersedes a fetch in flight, so text of the previous section is never shown under the new one.
	let latestRequest = 0;

	async function loadChunks(p: number, reset = false) {
		if (loading && !reset) return;
		const request = ++latestRequest;
		loading = true;
		error = null;
		try {
			const url = new URL(`/api/library/documents/${documentId}/chunks`, location.origin);
			url.searchParams.set('page', String(p));
			url.searchParams.set('limit', '20');
			if (nodeId) url.searchParams.set('nodeId', nodeId);
			const res = await fetch(url.toString());
			if (!res.ok) throw new Error('Failed to load chunks');
			const data = await res.json();
			if (request !== latestRequest) return;
			const newChunks: Chunk[] = Array.isArray(data.chunks)
				? data.chunks.map((c: Record<string, unknown>) => normalizeChunk(c))
				: [];
			if (reset) {
				chunks = newChunks;
			} else {
				chunks = [...chunks, ...newChunks];
			}
			hasMore = data.hasMore;
			page = p;
		} catch (e) {
			if (request === latestRequest) error = e instanceof Error ? e.message : 'Load error';
		} finally {
			if (request === latestRequest) loading = false;
		}
	}

	function highlightCitations(text: string): string {
		// Rendered with {@html}: escape first (uploaded documents are untrusted), then wrap § references
		const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
		return escaped.replace(/(§{1,2}\s*[\d.]+[a-z]?)/g, '<mark class="rounded-[2px] border border-[#67140F]/40 bg-[#faeceb] px-1 py-0 text-[0.9em] font-semibold text-[#67140F]">$1</mark>');
	}

	function stripLeadingCitation(content: string, nodeCitation?: string | null, nodeHeading?: string | null): string {
		const trimmed = content.trimStart();
		const firstNl = trimmed.indexOf('\n');
		if (firstNl === -1) return content;
		const firstLine = trimmed.slice(0, firstNl).trim();
		if (
			(nodeCitation && firstLine === nodeCitation.trim()) ||
			(nodeHeading && firstLine === nodeHeading.trim())
		) {
			return trimmed.slice(firstNl + 1).trimStart();
		}
		return content;
	}
</script>

<div class="flex flex-col gap-3 min-w-0 max-w-full">
	{#if chunks.length === 0 && !loading}
		<p class="py-8 text-center font-serif text-sm text-[#483D36]">No content found.</p>
	{/if}

	{#each chunks as chunk}
		<article class="group relative min-w-0 max-w-full rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] p-5 text-[#141312]">
			<!-- Section heading -->
			{#if chunk.nodeHeading}
				<div class="mb-3 flex flex-wrap items-center gap-2 border-0 border-b border-solid border-[#1A1917]/25 pb-2">
					<span class="font-mono text-xs font-bold uppercase tracking-[0.04em] text-[#141312]">{chunk.nodeHeading}</span>
					{#if chunk.nodeCitation}
						<button
							type="button"
							onclick={() => chunk.nodeCitation && onCitationClick?.(chunk.nodeCitation)}
							class="cursor-pointer rounded-[2px] border border-solid border-[#67140F] bg-[#faeceb] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#67140F] hover:bg-[#67140F] hover:text-[#FAF8F3]"
						>
							{chunk.nodeCitation}
						</button>
					{/if}
					{#if chunk.pageStart}
						<span class="ml-auto font-mono text-[10px] text-[#6B6150]">p. {chunk.pageStart}</span>
					{/if}
				</div>
			{/if}

			<!-- Content -->
			<div
				class="max-w-[74ch] whitespace-pre-wrap break-words text-[0.95rem] leading-[1.7] text-[#141312]"
				style="font-family: Georgia, 'Century Schoolbook', Cambria, serif; overflow-wrap: anywhere;"
			>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html highlightCitations(stripLeadingCitation(chunk.content, chunk.nodeCitation, chunk.nodeHeading))}
			</div>

			<!-- Citations (only render extra citations distinct from nodeCitation) -->
			{#if chunk.citations?.filter((c) => c !== chunk.nodeCitation).length}
				<div class="mt-3 flex flex-wrap gap-1.5 border-0 border-t border-solid border-[#1A1917]/20 pt-2.5">
					{#each chunk.citations.filter((c) => c !== chunk.nodeCitation) as cite}
						<button
							type="button"
							onclick={() => onCitationClick?.(cite)}
							class="cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#F4F1EA] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#141312] hover:bg-[#1A1917] hover:text-[#FAF8F3]"
						>
							{cite}
						</button>
					{/each}
				</div>
			{/if}

			<!-- Metadata -->
			<div class="absolute right-2.5 top-2 font-mono text-[9px] text-[#6B6150]">#{chunk.chunkIndex}</div>
		</article>
	{/each}

	{#if loading}
		<div class="flex items-center justify-center gap-2 py-6 text-[#483D36]">
			<span class="animate-spin text-sm">⟳</span>
			<span class="font-mono text-xs uppercase tracking-wider">Loading…</span>
		</div>
	{/if}

	{#if error}
		<p class="py-4 text-center font-mono text-xs font-semibold text-[#67140F]">{error}</p>
	{/if}

	{#if hasMore && !loading}
		<button
			type="button"
			onclick={() => loadChunks(page + 1)}
			class="w-full cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] py-2 font-mono text-xs font-semibold uppercase tracking-[0.05em] text-[#141312] hover:bg-[#F4F1EA]"
		>
			Load more
		</button>
	{/if}
</div>
