<script lang="ts">
	import { browser } from '$app/environment';

	let {
		open = $bindable(false),
		citation,
		relatedChunks = [],
	}: {
		open?: boolean;
		citation?: string | null;
		relatedChunks?: Array<{
			documentTitle: string;
			heading?: string | null;
			content: string;
			pageStart?: number | null;
			chunkId: string;
			documentId?: string;
			nodeId?: string;
		}>;
	} = $props();

	type LoadedChunk = {
		documentTitle: string;
		heading?: string | null;
		content: string;
		pageStart?: number | null;
		chunkId: string;
		documentId?: string;
		nodeId?: string;
	};

	let loadedChunks = $state<LoadedChunk[]>([]);
	let loading = $state(false);
	let loadError = $state<string | null>(null);

	const citationHref = $derived(citation ? `/citations/law/${encodeURIComponent(citation)}` : null);
	const displayChunks = $derived(relatedChunks.length > 0 ? relatedChunks : loadedChunks);

	$effect(() => {
		if (!browser || !open || !citation || relatedChunks.length > 0) return;

		let cancelled = false;
		loading = true;
		loadError = null;

		fetch(`/api/library/citations/${encodeURIComponent(citation)}?limit=8`)
			.then(async (response) => {
				if (!response.ok) {
					throw new Error('Failed to load citation sources');
				}
				return response.json();
			})
			.then((data) => {
				if (cancelled) return;
				loadedChunks = Array.isArray(data?.chunks)
					? data.chunks.map((chunk: Record<string, unknown>) => ({
						documentTitle: String(chunk.documentTitle ?? ''),
						heading: chunk.heading ? String(chunk.heading) : null,
						content: String(chunk.content ?? ''),
						pageStart: typeof chunk.pageStart === 'number' ? chunk.pageStart : null,
						chunkId: String(chunk.chunkId ?? ''),
						documentId: chunk.documentId ? String(chunk.documentId) : undefined,
						nodeId: chunk.nodeId ? String(chunk.nodeId) : undefined,
					}))
					: [];
			})
			.catch((error) => {
				if (cancelled) return;
				loadError = error instanceof Error ? error.message : 'Failed to load citation sources';
				loadedChunks = [];
			})
			.finally(() => {
				if (!cancelled) loading = false;
			});

		return () => {
			cancelled = true;
		};
	});
</script>

{#if open}
	<!-- Backdrop -->
	<button
		type="button"
		class="fixed inset-0 z-40 cursor-pointer border-0 bg-[#141312]/45"
		onclick={() => (open = false)}
		aria-label="Close citation drawer"
	></button>

	<!-- Drawer -->
	<aside class="fixed right-0 top-0 z-50 flex h-full w-[min(420px,100vw)] min-w-0 flex-col overflow-hidden border-0 border-l border-solid border-[#1A1917] bg-[#FAF8F3] text-[#141312]">
		<!-- Header -->
		<div class="flex shrink-0 items-center justify-between gap-2 border-0 border-b border-solid border-[#1A1917] bg-[#F4F1EA] px-5 py-3.5">
			<div class="min-w-0">
				<h2 class="m-0 font-serif text-base font-bold text-[#141312]" style="font-family: 'Century Schoolbook', Georgia, Cambria, serif;">Citation Source</h2>
				{#if citationHref}
					<a href={citationHref} class="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#67140F] underline hover:text-[#141312]">
						Open citation page
					</a>
				{/if}
			</div>
			<button
				type="button"
				onclick={() => (open = false)}
				aria-label="Close citation drawer"
				class="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] text-base leading-none text-[#141312] hover:bg-[#EBE6DA]"
			>
				×
			</button>
		</div>

		<!-- Citation label -->
		{#if citation}
			<div class="shrink-0 border-0 border-b border-solid border-[#1A1917]/25 bg-[#faeceb] px-5 py-2.5">
				<p class="m-0 break-words font-mono text-xs font-bold text-[#67140F]">{citation}</p>
			</div>
		{/if}

		<!-- Related chunks -->
		<div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-4">
			{#if loading}
				<div class="py-12 text-center text-[#483D36]">
					<p class="m-0 font-mono text-xs uppercase tracking-wider">Loading linked source text…</p>
				</div>
			{:else if loadError}
				<div class="rounded-[2px] border border-solid border-[#67140F] bg-[#faeceb] p-4 text-center">
					<p class="m-0 font-mono text-xs font-semibold text-[#67140F]">{loadError}</p>
				</div>
			{:else if displayChunks.length === 0}
				<div class="rounded-[2px] border border-dashed border-[#1A1917]/40 bg-[#F4F1EA] py-10 text-center text-[#483D36]">
					<p class="m-0 font-serif text-sm">No linked source text found in library.</p>
					<p class="m-0 mt-1 break-words font-mono text-[11px] text-[#6B6150]">{citation}</p>
				</div>
			{:else}
				{#each displayChunks as chunk}
					<div class="min-w-0 rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] p-4">
						{#if chunk.documentId && chunk.nodeId}
							<a href="/library/{chunk.documentId}/node/{chunk.nodeId}" class="mb-1 block break-words font-mono text-[11px] font-bold text-[#67140F] underline hover:text-[#141312]">
								{chunk.documentTitle}
							</a>
						{:else}
							<p class="m-0 mb-1 break-words font-mono text-[11px] font-bold text-[#67140F]">{chunk.documentTitle}</p>
						{/if}
						{#if chunk.heading}
							<p class="m-0 mb-2 break-words font-mono text-[11px] text-[#483D36]">{chunk.heading}</p>
						{/if}
						<p class="m-0 line-clamp-6 break-words text-[0.88rem] leading-[1.6] text-[#141312]" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif; overflow-wrap: anywhere;">{chunk.content}</p>
						{#if chunk.pageStart}
							<p class="m-0 mt-2 font-mono text-[10px] text-[#6B6150]">p. {chunk.pageStart}</p>
						{/if}
					</div>
				{/each}
			{/if}
		</div>
	</aside>
{/if}
