<!--
  PDFViewer.svelte: the shared PDF viewer.
  The browser owns PDF decoding, page navigation and zoom inside the iframe.
  An iframe does not report HTTP errors, so Open and Download always stay visible.
-->
<script lang="ts">
	import { onMount } from 'svelte';

	interface Props {
		/** Same-origin http(s) or blob URL of the PDF. */
		src: string;
		title: string;
		/** Same-origin download URL; `src` is used when omitted. */
		downloadHref?: string;
		/** 1-based start page, passed to the browser viewer as `#page=N`. */
		initialPage?: number;
	}

	let { src, title, downloadHref, initialPage }: Props = $props();

	let root = $state<HTMLElement>();
	// null until mounted: the server cannot know whether the browser displays PDFs.
	let inlineSupported = $state<boolean | null>(null);
	let fullscreenSupported = $state(false);
	let isFullscreen = $state(false);
	let fullscreenError = $state(false);
	let loadedSrc = $state<string | null>(null);

	function isSameOrigin(value: string): boolean {
		// During SSR the origin is unknown, so only relative URLs can be accepted there.
		const origin = typeof location === 'undefined' ? 'http://ssr.invalid' : location.origin;
		try {
			const url = new URL(value, origin);
			return ['http:', 'https:', 'blob:'].includes(url.protocol) && url.origin === origin;
		} catch {
			return false;
		}
	}

	const safeSrc = $derived(src && isSameOrigin(src) ? src : null);
	const safeDownload = $derived(downloadHref && isSameOrigin(downloadHref) ? downloadHref : safeSrc);
	const frameSrc = $derived.by(() => {
		if (!safeSrc || !initialPage || !Number.isInteger(initialPage) || initialPage < 1) return safeSrc;
		return `${safeSrc.split('#', 1)[0]}#page=${initialPage}`;
	});
	const loading = $derived(loadedSrc !== frameSrc);

	onMount(() => {
		// Older browsers leave this undefined; only an explicit false means "no viewer".
		inlineSupported = navigator.pdfViewerEnabled !== false;
		fullscreenSupported = document.fullscreenEnabled === true && typeof root?.requestFullscreen === 'function';
	});

	async function toggleFullscreen() {
		fullscreenError = false;
		try {
			if (isFullscreen) await document.exitFullscreen();
			else await root?.requestFullscreen();
		} catch {
			fullscreenError = true;
		}
	}

	const action =
		'inline-flex min-h-9 cursor-pointer items-center rounded border border-solid border-[var(--t-border)] bg-[var(--t-bg)] px-3 py-1 text-xs text-[var(--t-text)] no-underline hover:border-[var(--t-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--t-focus-ring)]';
</script>

<svelte:document
	onfullscreenchange={() => {
		isFullscreen = !!root && document.fullscreenElement === root;
	}}
/>

<section
	bind:this={root}
	aria-label={`PDF viewer: ${title}`}
	class="flex h-full min-h-[340px] w-full flex-col overflow-hidden bg-[var(--t-bg)] text-[var(--t-text)]"
>
	{#if safeSrc}
		<div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-b border-solid border-[var(--t-border)] px-3 py-2">
			{#if fullscreenError}
				<span role="status" class="mr-auto text-xs">Full screen is not available here.</span>
			{/if}
			{#if fullscreenSupported && inlineSupported}
				<button type="button" class={action} onclick={toggleFullscreen}>
					{isFullscreen ? 'Exit full screen' : 'Full screen'}
				</button>
			{/if}
			<a class={action} href={safeSrc} target="_blank" rel="noopener noreferrer">Open in new tab</a>
			<a class={action} href={safeDownload} download={safeDownload?.startsWith('blob:') ? title : ''}>Download</a>
		</div>

		<div class="relative min-h-0 flex-1">
			{#if inlineSupported === false}
				<p class="m-0 p-6 text-sm">
					This browser cannot show PDFs inside a page. Open the PDF in a new tab or download it.
				</p>
			{:else}
				{#if inlineSupported}
					{#key frameSrc}
						<iframe
							{title}
							src={frameSrc}
							class="block h-full w-full border-0"
							onload={() => {
								loadedSrc = frameSrc;
							}}
						></iframe>
					{/key}
				{/if}
				{#if loading}
					<p role="status" class="pointer-events-none absolute inset-0 m-0 grid place-items-center bg-[var(--t-bg)] text-sm">
						Loading PDF…
					</p>
				{/if}
			{/if}
		</div>
	{:else}
		<p role="alert" class="m-0 p-6 text-sm">This PDF address is not allowed, so it was not opened.</p>
	{/if}
</section>
