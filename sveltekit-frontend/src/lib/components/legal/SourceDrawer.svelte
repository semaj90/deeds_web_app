<script lang="ts">
	import { browser } from '$app/environment';
	import { Dialog } from 'bits-ui';
	import Icon from '$lib/components/ui/Icon.svelte';

	type SourceChunk = {
		documentTitle: string;
		heading?: string | null;
		content: string;
		pageStart?: number | null;
		chunkId: string;
		documentId?: string;
		nodeId?: string;
	};

	let {
		open = $bindable(false),
		title = 'Source material',
		citation = null,
		relatedChunks = [],
	}: {
		open?: boolean;
		title?: string;
		citation?: string | null;
		relatedChunks?: SourceChunk[];
	} = $props();

	let loadedChunks = $state<SourceChunk[]>([]);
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

{#if browser}
	<Dialog.Root open={open} onOpenChange={(nextOpen) => (open = nextOpen)}>
		<Dialog.Portal>
			<Dialog.Overlay class="fixed inset-0 z-40 bg-[#141312]/50 backdrop-blur-[2px]" />
			<Dialog.Content class="fixed right-4 top-4 z-50 flex h-[calc(100vh-2rem)] w-[min(640px,calc(100vw-2rem))] min-w-0 flex-col overflow-hidden rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] text-[#141312] shadow-[0_18px_44px_-12px_rgba(20,19,18,0.34)] outline-none">
				<div class="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[#1A1917] bg-[#F4F1EA] px-5 py-3.5">
					<div class="min-w-0">
						<Dialog.Title class="m-0 text-base font-bold text-[#141312]" style="font-family: 'Century Schoolbook', Georgia, Cambria, serif;">{title}</Dialog.Title>
						<Dialog.Description class="m-0 mt-1 text-xs text-[#483D36]">
							Trace the citation back to the indexed source text.
						</Dialog.Description>
					</div>

					<div class="flex shrink-0 items-center gap-2">
						{#if citationHref}
							<a href={citationHref} class="rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[#141312] no-underline hover:bg-[#EBE6DA]">Open Citation</a>
						{/if}
						<button type="button" class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] text-[#141312] hover:bg-[#EBE6DA]" onclick={() => (open = false)} aria-label="Close source drawer">
							<Icon name="x" class="h-4 w-4" />
						</button>
					</div>
				</div>

				{#if citation}
					<div class="shrink-0 border-0 border-b border-solid border-[#1A1917]/25 bg-[#faeceb] px-5 py-2.5 font-mono text-xs font-bold text-[#67140F] break-words">
						{citation}
					</div>
				{/if}

				<div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden space-y-3 p-4">
					{#if loading}
						<div class="flex h-full items-center justify-center font-mono text-xs uppercase tracking-wider text-[#483D36]">Loading linked source text…</div>
					{:else if loadError}
						<div class="rounded-[2px] border border-solid border-[#67140F] bg-[#faeceb] px-4 py-3 font-mono text-xs font-semibold text-[#67140F]">{loadError}</div>
					{:else if displayChunks.length === 0}
						<div class="rounded-[2px] border border-dashed border-[#1A1917]/40 bg-[#F4F1EA] px-4 py-6 font-serif text-sm text-[#483D36]">
							No linked source text is available for this citation yet.
						</div>
					{:else}
						{#each displayChunks as chunk}
							<article class="min-w-0 rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] p-4">
								<div class="flex flex-wrap items-center gap-2 border-0 border-b border-solid border-[#1A1917]/20 pb-2 font-mono text-[11px] text-[#483D36]">
									{#if chunk.documentId && chunk.nodeId}
										<a href={`/library/${chunk.documentId}/node/${chunk.nodeId}`} class="font-bold text-[#67140F] underline hover:text-[#141312] break-words">
											{chunk.documentTitle}
										</a>
									{:else}
										<span class="font-bold text-[#67140F] break-words">{chunk.documentTitle}</span>
									{/if}
									{#if chunk.heading}
										<span>•</span>
										<span class="break-words">{chunk.heading}</span>
									{/if}
									{#if chunk.pageStart}
										<span>•</span>
										<span>p. {chunk.pageStart}</span>
									{/if}
								</div>

								<p class="m-0 mt-3 whitespace-pre-wrap break-words text-[0.92rem] leading-[1.7] text-[#141312]" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif; overflow-wrap: anywhere;">{chunk.content}</p>
							</article>
						{/each}
					{/if}
				</div>
			</Dialog.Content>
		</Dialog.Portal>
	</Dialog.Root>
{/if}
