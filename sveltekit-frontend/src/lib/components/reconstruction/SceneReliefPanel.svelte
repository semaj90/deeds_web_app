<script module lang="ts">
	export type SceneReliefVariantNameV1 = 'source' | 'near' | 'mid' | 'far';

	export type SceneReliefMetaV1 = {
		name: SceneReliefVariantNameV1;
		step: number;
		vertices: number;
		triangles: number;
		textureSize: [number, number];
		glbBytes: number;
		glbSha256: string;
		/** Digests of the exact uploaded bytes, verified by the server. */
		inputSha256: { rgb: string; mask: string; depth: string };
		sourceSize: [number, number];
		textureBbox: [number, number, number, number];
		depthScale: number;
		jumpThreshold: number;
		invertDepth: boolean;
		canonicalAuthority: false;
	};
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';

	type Field = 'image' | 'mask' | 'depth';
	type Variant = { meta: SceneReliefMetaV1; glb: Blob };

	let {
		onload,
		endpoint = '/demos/scene-encoder/relief'
	}: {
		/** Receives a fresh copy of the GLB bytes; the caller owns parsing, placement and disposal. */
		onload: (glb: ArrayBuffer, meta: SceneReliefMetaV1) => void;
		endpoint?: string;
	} = $props();

	const inputs: { field: Field; label: string; accept: string; hint: string }[] = [
		{ field: 'image', label: 'Image', accept: 'image/png,image/jpeg', hint: 'PNG or JPEG' },
		{ field: 'mask', label: 'Mask', accept: 'image/png,image/jpeg', hint: 'White selects; same size as the image' },
		{ field: 'depth', label: 'Depth', accept: 'image/png,image/jpeg,.npy', hint: 'PNG, JPEG or NPY; brighter is nearer' }
	];

	let files = $state.raw<Partial<Record<Field, File>>>({});
	let invertDepth = $state(false);
	let dragOver = $state<Field | null>(null);
	let busy = $state(false);
	let message = $state('');
	let variants = $state.raw<Variant[]>([]);
	let controller: AbortController | undefined;

	const ready = $derived(Boolean(files.image && files.mask && files.depth) && !busy);

	/** A changed input makes any result, finished or in flight, describe other bytes. */
	function reset() {
		controller?.abort();
		controller = undefined;
		busy = false;
		variants = [];
		message = '';
	}

	function choose(field: Field, file: File | undefined) {
		if (!file) return;
		reset();
		files = { ...files, [field]: file };
	}

	function onDrop(event: DragEvent, field: Field) {
		event.preventDefault();
		dragOver = null;
		choose(field, event.dataTransfer?.files[0]);
	}

	async function run() {
		const { image, mask, depth } = files;
		if (!image || !mask || !depth) return;
		reset();
		const mine = (controller = new AbortController());
		busy = true;
		message = 'Generating relief. Large images can take about a minute.';
		try {
			const body = new FormData();
			body.set('image', image);
			body.set('mask', mask);
			body.set('depth', depth);
			body.set('invertDepth', String(invertDepth));
			const response = await fetch(endpoint, { method: 'POST', body, signal: mine.signal });
			if (!response.ok) {
				const failure = await response.json().catch(() => null);
				throw new Error(failure?.message ?? `Relief generation failed (${response.status})`);
			}
			const reply = await response.formData();
			const { variants: entries, ...shared } = JSON.parse(String(reply.get('meta')));
			const next: Variant[] = entries.map((entry: Record<string, unknown>) => {
				const glb = reply.get(`glb.${entry.name}`);
				if (!(glb instanceof Blob)) throw new Error('The reply is missing a mesh');
				return { meta: { ...shared, ...entry } as SceneReliefMetaV1, glb };
			});
			if (mine !== controller) return;
			variants = next;
			message = `${next.length} variants ready.`;
		} catch (cause) {
			if (mine !== controller) return;
			message = cause instanceof Error ? cause.message : String(cause);
		} finally {
			if (mine === controller) busy = false;
		}
	}

	async function add(variant: Variant) {
		onload(await variant.glb.arrayBuffer(), variant.meta);
	}

	const kib = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString()} KiB`;

	onDestroy(() => controller?.abort());
</script>

<section class="relief" aria-label="Depth relief from image, mask and depth">
	<h3>Depth relief</h3>
	<p class="note">Demonstrative reconstruction — not original footage.</p>

	<div class="zones">
		{#each inputs as input (input.field)}
			<label
				class="zone"
				class:over={dragOver === input.field}
				ondragover={(event) => {
					event.preventDefault();
					dragOver = input.field;
				}}
				ondragleave={() => (dragOver = null)}
				ondrop={(event) => onDrop(event, input.field)}
			>
				<strong>{input.label}</strong>
				<span>{files[input.field]?.name ?? 'Drop a file or choose one'}</span>
				<small>{input.hint}</small>
				<input
					type="file"
					accept={input.accept}
					onchange={(event) => {
						const picker = event.currentTarget as HTMLInputElement;
						choose(input.field, picker.files?.[0]);
						picker.value = '';
					}}
				/>
			</label>
		{/each}
	</div>

	<div class="actions">
		<label><input type="checkbox" bind:checked={invertDepth} onchange={reset} /> Invert depth (brighter is farther)</label>
		<button type="button" disabled={!ready} onclick={run}>{busy ? 'Generating…' : 'Generate relief'}</button>
	</div>

	<p role="status">{message}</p>

	{#if variants.length}
		<ul>
			{#each variants as variant (variant.meta.name)}
				<li>
					<span>
						<strong>{variant.meta.name}</strong>
						{variant.meta.triangles.toLocaleString()} triangles · texture {variant.meta.textureSize.join('×')} ·
						{kib(variant.meta.glbBytes)}
						<small title={variant.meta.glbSha256}>{variant.meta.glbSha256.slice(0, 19)}…</small>
					</span>
					<button type="button" onclick={() => add(variant)}>Add to scene</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.relief {
		display: grid;
		gap: 0.6rem;
	}
	h3,
	p {
		margin: 0;
	}
	.note,
	small {
		font-size: 0.75rem;
		opacity: 0.75;
	}
	.zones {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.5rem;
	}
	.zone {
		position: relative;
		display: grid;
		gap: 0.25rem;
		padding: 0.75rem;
		border: 1px dashed currentColor;
		border-radius: 0.375rem;
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	.zone.over,
	.zone:focus-within {
		outline: 2px solid currentColor;
	}
	/* Visually hidden but still focusable, so the picker works from the keyboard. */
	.zone input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}
	.actions,
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	ul {
		display: grid;
		gap: 0.35rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button:disabled {
		opacity: 0.5;
	}
</style>
