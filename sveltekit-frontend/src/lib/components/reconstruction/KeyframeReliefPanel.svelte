<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { SceneReliefMetaV1 } from './SceneReliefPanel.svelte';

	type Detection = { classLabel: string; detectionConfidence: number; bboxXYXY: number[] };

	let { onload }: { onload: (glb: ArrayBuffer, meta: SceneReliefMetaV1) => void } = $props();

	let image = $state.raw<File | null>(null);
	let preview = $state('');
	let size = $state({ width: 1, height: 1 });
	let detections = $state.raw<Detection[]>([]);
	let busy = $state(false);
	let message = $state('');
	let controller: AbortController | undefined;

	async function post(url: string, body: FormData, signal: AbortSignal) {
		const response = await fetch(url, { method: 'POST', body, signal });
		if (response.ok) return response;
		const failure = await response.json().catch(() => null);
		throw new Error(failure?.message ?? `Request failed (${response.status})`);
	}

	/** One request chain at a time; a newer choice aborts and silences the older one. */
	async function step(label: string, work: (signal: AbortSignal) => Promise<string>) {
		controller?.abort();
		const mine = (controller = new AbortController());
		busy = true;
		message = label;
		try {
			const done = await work(mine.signal);
			if (mine === controller) message = done;
		} catch (cause) {
			if (mine === controller) message = cause instanceof Error ? cause.message : String(cause);
		} finally {
			if (mine === controller) busy = false;
		}
	}

	function choose(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		URL.revokeObjectURL(preview);
		image = file;
		preview = URL.createObjectURL(file);
		detections = [];
		void step('Finding objects…', async (signal) => {
			const body = new FormData();
			body.set('image', file);
			const reply = await (await post('/demos/scene-encoder/keyframe', body, signal)).json();
			signal.throwIfAborted();
			size = { width: reply.width, height: reply.height };
			// Largest first, so a small box inside a large one stays on top and clickable.
			const area = ({ bboxXYXY: [x0, y0, x1, y1] }: Detection) => (x1! - x0!) * (y1! - y0!);
			detections = (reply.detections as Detection[]).toSorted((a, b) => area(b) - area(a));
			return detections.length ? 'Pick a box to add it to the scene.' : 'No objects found.';
		});
	}

	function add(found: Detection) {
		const file = image;
		if (!file) return;
		void step(`Cutting out ${found.classLabel}…`, async (signal) => {
			const [x0, y0, x1, y1] = found.bboxXYXY;
			const body = new FormData();
			body.set('image', file);
			body.set('box', JSON.stringify([x0! / size.width, y0! / size.height, x1! / size.width, y1! / size.height]));
			const inputs = await (await post('/demos/scene-encoder/keyframe', body, signal)).formData();
			const relief = new FormData();
			relief.set('image', file);
			relief.set('mask', inputs.get('mask') as File);
			relief.set('depth', inputs.get('depth') as File);
			const reply = await (await post('/demos/scene-encoder/relief', relief, signal)).formData();
			const { variants, ...shared } = JSON.parse(String(reply.get('meta')));
			const near = variants.find((entry: { name: string }) => entry.name === 'near');
			const glb = reply.get('glb.near');
			if (!near || !(glb instanceof Blob)) throw new Error('The reply is missing a mesh');
			const bytes = await glb.arrayBuffer();
			signal.throwIfAborted();
			onload(bytes, { ...shared, ...near });
			return `${found.classLabel} added as a front-only relief.`;
		});
	}

	onDestroy(() => {
		controller?.abort();
		URL.revokeObjectURL(preview);
	});
</script>

<section class="keyframe" aria-label="Add an object from a keyframe">
	<h3>Object from keyframe</h3>
	<p class="note">Demonstrative reconstruction — not original footage. Detector weights are for evaluation only.</p>
	<input type="file" accept="image/png,image/jpeg" onchange={choose} data-testid="keyframe-file" />
	{#if preview}
		<div class="frame">
			<img src={preview} alt="Chosen keyframe" />
			{#each detections as found, index (index)}
				{@const [x0, y0, x1, y1] = found.bboxXYXY}
				<button
					type="button"
					data-unstyled
					disabled={busy}
					data-testid="keyframe-box"
					onclick={() => add(found)}
					style:left="{(x0! / size.width) * 100}%"
					style:top="{(y0! / size.height) * 100}%"
					style:width="{((x1! - x0!) / size.width) * 100}%"
					style:height="{((y1! - y0!) / size.height) * 100}%"
				>
					<span>{found.classLabel} {Math.round(found.detectionConfidence * 100)}%</span>
				</button>
			{/each}
		</div>
	{/if}
	<p role="status" data-testid="keyframe-status">{message}</p>
</section>

<style>
	.keyframe {
		display: grid;
		gap: 0.5rem;
	}
	h3,
	p {
		margin: 0;
	}
	.note {
		font-size: 0.75rem;
		opacity: 0.75;
	}
	.frame {
		position: relative;
	}
	img {
		display: block;
		width: 100%;
	}
	button {
		position: absolute;
		padding: 0;
		border: 2px solid #4fd1e0;
		background: transparent;
		cursor: pointer;
	}
	button:disabled {
		cursor: wait;
	}
	span {
		position: absolute;
		top: 0;
		left: 0;
		background: rgb(0 0 0 / 70%);
		color: #fff;
		font-size: 0.65rem;
	}
</style>
