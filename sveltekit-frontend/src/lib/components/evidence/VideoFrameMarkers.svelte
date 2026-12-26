<script lang="ts">
	import { buildVideoFrameMarkerBody, markersOnFrame, type FrameBinding, type SavedFrameMarker } from './video-frame-marker-v1.js';

	let { caseId, evidenceId, frameUrl, frame }: { caseId: string; evidenceId: string; frameUrl: string; frame: FrameBinding } = $props();

	const base = $derived(`/api/cases/${encodeURIComponent(caseId)}/scenes/${encodeURIComponent(`evidence:${evidenceId}`)}/markers`);
	let saved = $state<SavedFrameMarker[]>([]);
	let pending = $state<{ u: number; v: number; markerId: string; commandId: string } | null>(null);
	let label = $state('');
	let busy = $state(false);
	let message = $state('');
	const onFrame = $derived(markersOnFrame(saved, frame));

	async function load(url: string) {
		try {
			const body = await (await fetch(url)).json();
			if (!body.success) throw new Error(body.message);
			if (url === base) saved = body.data.markers;
		} catch {
			message = 'Saved markers could not be loaded.';
		}
	}
	$effect(() => { void load(base); });

	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	// A new point gets new ids; retrying the same point reuses them so it cannot be saved twice.
	function place(u: number, v: number) {
		pending = { u: clamp(u), v: clamp(v), markerId: crypto.randomUUID(), commandId: crypto.randomUUID() };
		message = '';
	}
	function onClick(event: MouseEvent) {
		if (event.detail === 0) return place(pending?.u ?? 0.5, pending?.v ?? 0.5); // keyboard
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		place((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
	}
	function onKeydown(event: KeyboardEvent) {
		const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key];
		if (!step) return;
		event.preventDefault();
		place((pending?.u ?? 0.5) + step[0], (pending?.v ?? 0.5) + step[1]);
	}

	async function send(url: string, method: 'POST' | 'DELETE', body: unknown) {
		busy = true;
		message = '';
		try {
			const response = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
			const result = await response.json();
			if (!result.success) throw new Error(result.message);
			await load(base);
			return true;
		} catch (error) {
			message = error instanceof Error && error.message ? error.message : 'Save failed';
			return false;
		} finally {
			busy = false;
		}
	}
	async function save() {
		if (!pending) return;
		const { u, v, markerId, commandId } = pending;
		if (await send(base, 'POST', buildVideoFrameMarkerBody(frame, { u, v }, { markerId, commandId, evidenceId }, label))) {
			pending = null;
			label = '';
		}
	}
	function remove(marker: SavedFrameMarker) {
		void send(`${base}/${marker.markerId}`, 'DELETE', { commandId: crypto.randomUUID(), evidenceId, expectedRevision: marker.revision });
	}
</script>

<section class="frame-markers" aria-label="Markers on this video frame">
	<p>Click the frame to place a marker, or focus it and use the arrow keys. Positions are image coordinates on this sampled frame.</p>
	<button type="button" class="surface" onclick={onClick} onkeydown={onKeydown} aria-label="Place a marker on this frame">
		<img src={frameUrl} alt="Sampled video frame" />
		{#each onFrame as marker, index (marker.markerId)}
			<span class="pin" style:left="{(marker.anchor?.u ?? 0) * 100}%" style:top="{(marker.anchor?.v ?? 0) * 100}%">{index + 1}</span>
		{/each}
		{#if pending}<span class="pin pending" style:left="{pending.u * 100}%" style:top="{pending.v * 100}%">+</span>{/if}
	</button>
	{#if pending}
		<label>Label <input bind:value={label} maxlength="500" /></label>
		<button type="button" onclick={save} disabled={busy}>{busy ? 'Saving…' : 'Save marker'}</button>
		<button type="button" onclick={() => pending = null} disabled={busy}>Cancel</button>
	{/if}
	{#if message}<p role="alert">{message}</p>{/if}
	{#if onFrame.length}
		<ol>
			{#each onFrame as marker (marker.markerId)}
				<li>{marker.label ?? 'Unlabelled'} <button type="button" onclick={() => remove(marker)} disabled={busy}>Remove</button></li>
			{/each}
		</ol>
	{/if}
</section>

<style>
	.surface { position: relative; display: block; width: 100%; padding: 0; border: 0; background: none; cursor: crosshair; }
	.surface img { display: block; width: 100%; height: auto; }
	.pin { position: absolute; transform: translate(-50%, -50%); min-width: 1.4rem; line-height: 1.4rem; border-radius: 50%; background: #b3261e; color: #fff; font-size: 0.75rem; pointer-events: none; }
	.pin.pending { background: #1f5f99; }
	ol { list-style: decimal; padding-left: 1.5rem; }
</style>
