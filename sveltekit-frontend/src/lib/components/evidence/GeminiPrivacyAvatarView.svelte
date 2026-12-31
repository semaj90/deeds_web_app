<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		createPrivacyAvatarThreeV1,
		readPrivacyAvatarFramesV1,
		PRIVACY_AVATAR_FPS as fps,
		PRIVACY_AVATAR_FRAMES as frameCount,
		PRIVACY_AVATAR_HEIGHT as height,
		PRIVACY_AVATAR_MEDIA as media,
		PRIVACY_AVATAR_WIDTH as width,
		type PrivacyAvatarFrameV1
	} from '$lib/reconstruction/privacy-avatar-three-v1.js';

	type AvatarView = Awaited<ReturnType<typeof createPrivacyAvatarThreeV1>>;
	let canvas = $state<HTMLCanvasElement>();
	let avatar = $state.raw<AvatarView | null>(null);
	let frames = $state.raw<PrivacyAvatarFrameV1[]>([]);
	let shown = $state<number | null>(null);
	let requested = $state(0);
	let selected = $state<string | null>(null);
	let issue = $state('');
	let occlusionCanvas: HTMLCanvasElement;

	onMount(() => {
		const lifetime = new AbortController();
		const { signal } = lifetime;
		occlusionCanvas = document.createElement('canvas');
		occlusionCanvas.width = width;
		occlusionCanvas.height = height;
		void (async () => {
			try {
				const response = await fetch(media + '/manifest.json', { signal });
				if (!response.ok) throw new Error('Local Gemini preview files are unavailable.');
				const loaded = readPrivacyAvatarFramesV1(await response.json());
				const view = await createPrivacyAvatarThreeV1(signal);
				if (signal.aborted) { view.dispose(); return; }
				frames = loaded;
				avatar = view;
			} catch (error) {
				if (!signal.aborted) issue = error instanceof Error ? error.message : 'Could not load the privacy preview.';
			}
		})();
		return () => {
			lifetime.abort();
			avatar?.dispose();
		};
	});

	async function image(path: string, signal: AbortSignal) {
		const response = await fetch(path, { signal });
		if (!response.ok) throw new Error('A scrub frame is unavailable.');
		const bitmap = await createImageBitmap(await response.blob());
		if (signal.aborted || bitmap.width !== width || bitmap.height !== height) {
			bitmap.close();
			signal.throwIfAborted();
			throw new Error('Unexpected preview frame size.');
		}
		return bitmap;
	}

	$effect(() => {
		const view = avatar;
		const row = frames[requested];
		const target = canvas;
		if (!view || !row || !target) return;
		const stop = new AbortController();
		void untrack(async () => {
			issue = '';
			selected = null;
			const suffix = String(row.frame).padStart(3, '0');
			const results = await Promise.allSettled([
				image(media + '/plate-' + suffix + '.jpg', stop.signal),
				image(media + '/depth-' + suffix + '.png', stop.signal)
			]);
			const [plate, depth] = results;
			try {
				if (stop.signal.aborted) return;
				if (plate.status === 'rejected') throw plate.reason;
				if (depth.status === 'rejected') throw depth.reason;
				const context = target.getContext('2d');
				const mask = occlusionCanvas.getContext('2d', { willReadFrequently: true });
				if (!context || !mask) throw new Error('Preview canvas unavailable.');
				view.render(row);
				mask.clearRect(0, 0, width, height);
				mask.drawImage(depth.value, 0, 0);
				// Depth removes only the avatar layer. The underlying plate is permanently covered.
				context.clearRect(0, 0, width, height);
				context.drawImage(view.canvas, 0, 0);
				context.save();
				context.globalCompositeOperation = 'destination-out';
				context.drawImage(occlusionCanvas, 0, 0);
				context.globalCompositeOperation = 'destination-over';
				context.drawImage(plate.value, 0, 0);
				context.restore();
				shown = row.frame;
			} catch (error) {
				if (!stop.signal.aborted) issue = error instanceof Error ? error.message : 'Could not render preview frame.';
			} finally {
				for (const result of results) if (result.status === 'fulfilled') result.value.close();
			}
		});
		return () => stop.abort();
	});

	function selectAt(x: number, y: number) {
		if (!avatar || shown === null || shown !== requested || issue) return;
		if (x < 0 || y < 0 || x >= width || y >= height) return;
		const alpha = occlusionCanvas.getContext('2d')?.getImageData(x, y, 1, 1).data[3];
		const part = alpha ? null : avatar.pick(x, y);
		selected = part ? 'Selected avatar part: ' + part : 'No avatar part at this point.';
	}

	function select(event: MouseEvent) {
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		selectAt(Math.floor((event.clientX - rect.left) * width / rect.width),
			Math.floor((event.clientY - rect.top) * height / rect.height));
	}

	function selectAtTrackCenter() {
		const row = frames[requested];
		if (row) selectAt(Math.round(row.x), Math.round(row.y));
	}
</script>

<div class="privacy-preview">
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
	<canvas bind:this={canvas} {width} {height} onclick={select}
		aria-label="Gemini privacy avatar preview" data-frame={shown ?? undefined}></canvas>
	<label>
		Preview frame
		<input type="range" min="0" max={frameCount - 1} step="1" bind:value={requested} disabled={!avatar}
			aria-valuetext={'Frame ' + (requested + 1) + ' of ' + frameCount + ', ' + (requested / fps).toFixed(3) + ' seconds'} />
	</label>
	<output aria-label="Displayed frame">
		{shown === null ? 'Preparing preview…' : 'Frame ' + (shown + 1) + ' / ' + frameCount + ' · ' + (shown / fps).toFixed(3) + ' s'}
	</output>
	<button type="button" onclick={selectAtTrackCenter} disabled={shown === null || shown !== requested}>
		Pick at track center
	</button>
	<div class="editor-handoff">
		<a href={media + '/gemini-privacy-avatar-preview.mp4'} download>Download flattened MP4</a>
		<a href="https://freecut.net/" target="_blank" rel="noopener noreferrer">Open FreeCut</a>
	</div>
	<p>Import the downloaded MP4 into a FreeCut project. The original figure is replaced in every frame with background borrowed from other frames or painted in.</p>
	{#if issue}<p role="alert">{issue}</p>{/if}
	{#if selected}<p role="status">{selected}</p>{/if}
</div>

<style>
	.privacy-preview { display: grid; gap: 0.5rem; color: #201713; }
	canvas { width: 100%; aspect-ratio: 16 / 9; display: block; background: #181d27; }
	label { display: grid; gap: 0.25rem; }
	input { width: 100%; }
	button {
		justify-self: start;
		padding: 0.4rem 0.75rem;
		background: #fffaf0;
		border: 1px solid #69574d;
		border-radius: 4px;
	}
	.editor-handoff { display: flex; gap: 1rem; flex-wrap: wrap; margin-top: 0.4rem; }
	.editor-handoff a { color: inherit; text-decoration: underline; }
	p { margin: 0; }
</style>
