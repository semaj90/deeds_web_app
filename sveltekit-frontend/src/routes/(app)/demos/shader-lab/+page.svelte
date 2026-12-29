<script lang="ts">
	import { BACKENDS, BACKEND_IDS, sourceFor, type BackendId } from '$lib/shader-lab/backends.js';
	import { SHADERS, SHADER_IDS, type ShaderId } from '$lib/shader-lab/shaders.js';
	import { createRendererSlot } from '$lib/shader-lab/slot.js';

	let dialog = $state<HTMLDialogElement | null>(null);
	let backend = $state<BackendId>('three');
	let shader = $state<ShaderId>('dither');
	let status = $state('');
	let live = $state('');
	const slot = createRendererSlot();

	// Only one renderer is live at a time. Each backend/shader pair gets its own canvas,
	// so a start that finishes late can never touch the canvas now on screen.
	function mount(b: BackendId, s: ShaderId) {
		return (canvas: HTMLCanvasElement) => {
			status = '';
			live = '';
			const { available, unavailable, start } = BACKENDS[b];
			if (!available()) {
				status = unavailable;
				return;
			}
			let cancelled = false;
			const onError = (message: string) => {
				if (!cancelled) status = message;
			};
			slot
				.run((signal) => start(canvas, s, { signal, onError }))
				.then((result) => {
					if (result === 'live' && !cancelled) live = `${b}:${s}`;
				})
				.catch((e) => onError(e instanceof Error ? e.message : String(e)));
			return () => {
				cancelled = true;
				slot.stop();
			};
		};
	}
</script>

<svelte:head><title>Shader lab</title></svelte:head>

<main class="shader-lab" data-live={live}>
	<div class="toolbar">
		<label>
			Backend
			<select bind:value={backend}>
				{#each BACKEND_IDS as id (id)}
					<option value={id}>{BACKENDS[id].label}</option>
				{/each}
			</select>
		</label>
		<label>
			Shader
			<select bind:value={shader}>
				{#each SHADER_IDS as id (id)}
					<option value={id}>{SHADERS[id].label}</option>
				{/each}
			</select>
		</label>
		<button type="button" onclick={() => dialog?.showModal()}>Source</button>
		<a class="toolbar-link" href="/demos/catalog-search">Catalog Search</a>
	</div>

	{#key `${backend}:${shader}`}
		<canvas width="512" height="512" {@attach mount(backend, shader)}></canvas>
	{/key}

	{#if status}
		<p role="status">{status}</p>
	{/if}

	<dialog bind:this={dialog}>
		<h2>Shader source: {BACKENDS[backend].label}</h2>
		<pre>{sourceFor(backend)}</pre>
		<button type="button" onclick={() => dialog?.close()}>Close</button>
	</dialog>
</main>

<style>
	.shader-lab {
		display: grid;
		gap: 0.75rem;
		padding: 1rem;
		/* This route's light background otherwise gets the theme's near-white text. */
		color: #2b2620;
	}
	dialog {
		color: #2b2620;
		background: #f7f3ea;
	}
	.toolbar {
		display: flex;
		gap: 1rem;
		align-items: end;
		flex-wrap: wrap;
	}
	.toolbar-link {
		padding: 0.35rem 0.65rem;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #faf8f3;
		color: #141312;
		font-size: 0.85rem;
		text-decoration: none;
	}
	.toolbar-link:hover {
		border-color: #67140f;
		color: #67140f;
	}
	canvas {
		width: 512px;
		height: 512px;
		max-width: 100%;
		image-rendering: pixelated;
		background: #1a1e28;
	}
	pre {
		max-width: 70ch;
		overflow: auto;
		font-size: 0.8rem;
	}
</style>
