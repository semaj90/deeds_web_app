<script lang="ts">
	/**
	 * Camera keyframe editor and pick readout for the scene encoder. Controlled: it never keeps
	 * its own copy of the track and never renders 3D. Every edit goes out through `onchange`.
	 */
	import { tick } from 'svelte';
	import type { SceneCameraTrackV1 } from '$lib/reconstruction/scene-camera-cue-v1.js';
	import type { EncoderPickV1 } from '$lib/reconstruction/scene-encoder-picking-v1.js';
	import {
		ENCODER_DURATION_MS_V1, ENCODER_EASING_V1, ENCODER_KEYFRAME_NAMES_V1, ENCODER_MAX_KEYS_V1,
		ENCODER_MIN_KEYS_V1, ENCODER_TRACK_V1, addKeyV1, encoderFrameCountV1, encoderPoseAtV1, formatTimecodeV1,
		frameKeyTimeV1, keyframeFrameV1, moveKeyV1, removeKeyV1, stepKeyframeFrameV1,
		type EncoderEasingV1
	} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

	type Keys = SceneCameraTrackV1['keyframes'];

	let {
		keys,
		frame,
		onchange,
		onseek,
		pick = null,
		easing = ENCODER_EASING_V1,
		durationMs = ENCODER_DURATION_MS_V1,
		getview,
		disabled = false
	}: {
		keys: Keys;
		frame: number;
		onchange: (keys: Keys) => void;
		onseek: (frame: number) => void;
		pick?: EncoderPickV1 | null;
		easing?: EncoderEasingV1;
		/** Clip length. Frames here are on the 30 fps timeline grid. */
		durationMs?: number;
		/** The page's camera as it is now. Without it, a new key takes the interpolated pose. */
		getview?: () => { position: [number, number, number]; lookAt: [number, number, number]; fov?: number } | null;
		disabled?: boolean;
	} = $props();

	const uid = $props.id();
	let list = $state<HTMLOListElement>();
	let error = $state('');
	let message = $state('');

	/** The 30 fps key grid runs from 0 to the duration inclusive. */
	const lastFrame = $derived(encoderFrameCountV1(durationMs));
	const onGrid = (value: number) => (Number.isFinite(value) ? Math.min(lastFrame, Math.max(0, Math.floor(value))) : 0);
	const current = $derived(onGrid(frame));
	const frames = $derived(keys.map((_, i) => keyframeFrameV1(i, keys)));
	const full = $derived(keys.length >= ENCODER_MAX_KEYS_V1);
	const occupied = $derived(frames.includes(current));
	const atMinimum = $derived(keys.length <= ENCODER_MIN_KEYS_V1);

	const keyId = (i: number) => `KF-${String(i + 1).padStart(2, '0')}`;
	const keyName = (t: number, i: number) =>
		ENCODER_KEYFRAME_NAMES_V1[ENCODER_TRACK_V1.keyframes.findIndex((k) => k.t === t)] ?? `Keyframe ${i + 1}`;
	const vec = (v: readonly number[]) => v.map((n) => n.toFixed(2)).join(', ');

	/** Runs a pure edit. A refused edit leaves the track untouched and is announced. */
	function attempt(edit: () => Keys): Keys | null {
		message = '';
		try {
			const next = edit();
			error = '';
			return next;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
			return null;
		}
	}

	/** Rows are positional, so focus has to follow a key that moved or replace a removed one. */
	async function focusRow(index: number, control: string) {
		await tick();
		const row = list?.children[index];
		const wanted = row?.querySelector<HTMLButtonElement | HTMLInputElement>(`[data-control="${control}"]`);
		(wanted && !wanted.disabled ? wanted : row?.querySelector<HTMLElement>('[data-control="seek"]'))?.focus();
	}

	function add() {
		if (disabled) return;
		const t = frameKeyTimeV1(current, durationMs);
		const next = attempt(() => {
			const pose = getview ? viewPose() : encoderPoseAtV1(frameKeyTimeV1(current, durationMs), keys, easing, durationMs);
			return addKeyV1(keys, { ...pose, t }, durationMs);
		});
		if (!next) return;
		onchange(next);
		message = `Key added at frame ${current}.`;
		void focusRow(next.findIndex((k) => k.t === t), 'seek');
	}

	function viewPose(): Omit<Keys[number], 't'> {
		const view = getview?.();
		if (!view) throw Error('The camera is not ready');
		if (view.fov === undefined) throw Error('This track holds perspective cameras only');
		if (view.position.every((v, axis) => v === view.lookAt[axis])) throw Error('The camera is on its own target');
		return { position: [...view.position], lookAt: [...view.lookAt], fov: view.fov };
	}

	/** Gives the key on the current frame the camera angle of the current view. */
	function update() {
		if (disabled) return;
		const index = frames.indexOf(current);
		if (index < 0) return;
		const next = attempt(() => keys.map((k, i) => (i === index ? { ...viewPose(), t: k.t } : k)));
		if (!next) return;
		onchange(next);
		message = `${keyId(index)} now uses the current view.`;
	}

	function move(index: number, to: number, control: string): boolean {
		if (disabled) return false;
		const target = onGrid(to);
		if (target === frames[index]) return false;
		const next = attempt(() => moveKeyV1(keys, index, frameKeyTimeV1(target, durationMs), durationMs));
		if (!next) return false;
		onchange(next);
		onseek(target);
		message = `Key moved to frame ${target}.`;
		void focusRow(next.findIndex((k) => k.t === frameKeyTimeV1(target, durationMs)), control);
		return true;
	}

	function remove(index: number) {
		if (disabled) return;
		const next = attempt(() => removeKeyV1(keys, index));
		if (!next) return;
		onchange(next);
		message = `${keyId(index)} removed.`;
		void focusRow(Math.min(index, next.length - 1), 'seek');
	}

	function commitFrame(index: number, input: HTMLInputElement) {
		const value = input.valueAsNumber;
		if (!Number.isFinite(value)) error = 'Enter a frame number';
		else if (move(index, value, 'frame')) return;
		input.value = String(frames[index]);
	}

	function rowKeydown(event: KeyboardEvent, index: number) {
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		if (event.key === 'Delete') {
			event.preventDefault();
			remove(index);
		} else if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
			event.preventDefault();
			move(index, frames[index]! + (event.key === 'ArrowLeft' ? -1 : 1), 'seek');
		}
	}
</script>

<section class="skp" aria-labelledby="{uid}-title">
	<h2 id="{uid}-title">Camera Keyframes <em>{keys.length} / {ENCODER_MAX_KEYS_V1}</em></h2>

	<div class="skp-bar">
		<button type="button" onclick={() => onseek(stepKeyframeFrameV1(current, -1, keys))} {disabled}>Previous key</button>
		<button type="button" onclick={() => onseek(stepKeyframeFrameV1(current, 1, keys))} {disabled}>Next key</button>
		<button type="button" class="skp-add" onclick={add} disabled={disabled || full || occupied}>
			Add key at frame {current}
		</button>
		{#if getview}
			<button type="button" onclick={update} disabled={disabled || !occupied}>Update key at frame {current} from view</button>
		{/if}
	</div>
	<p class="skp-hint" id="{uid}-hint">
		{#if full}The track is full.{:else if occupied}This frame already has a key.{/if}
		On a key: Enter seeks, Shift + Left or Right moves it one frame, Delete removes it.
	</p>

	<ol bind:this={list}>
		{#each keys as key, i}
			<li class:skp-current={frames[i] === current}>
				<button
					type="button"
					class="skp-seek"
					data-control="seek"
					aria-current={frames[i] === current ? 'true' : undefined}
					aria-describedby="{uid}-hint"
					onclick={() => onseek(frames[i]!)}
					onkeydown={(event) => rowKeydown(event, i)}
					{disabled}
				>
					<b>{keyId(i)}</b> <span>{keyName(key.t, i)}</span> <span class="skp-time">{formatTimecodeV1(key.t)}</span>
				</button>
				<div class="skp-bar">
					<button
						type="button"
						data-control="earlier"
						aria-label="Move {keyId(i)} one frame earlier"
						onclick={() => move(i, frames[i]! - 1, 'earlier')}
						disabled={disabled || frames[i] === 0}>−1</button
					>
					<input
						type="number"
						data-control="frame"
						aria-label="{keyId(i)} frame"
						min="0"
						max={lastFrame}
						step="1"
						value={frames[i]}
						onchange={(event) => commitFrame(i, event.currentTarget as HTMLInputElement)}
						{disabled}
					/>
					<button
						type="button"
						data-control="later"
						aria-label="Move {keyId(i)} one frame later"
						onclick={() => move(i, frames[i]! + 1, 'later')}
						disabled={disabled || frames[i] === lastFrame}>+1</button
					>
					<button
						type="button"
						data-control="remove"
						aria-label="Remove {keyId(i)}"
						onclick={() => remove(i)}
						disabled={disabled || atMinimum}>Remove</button
					>
				</div>
			</li>
		{/each}
	</ol>

	{#if error}<p class="skp-error" role="alert">{error}</p>{/if}
	<p class="skp-status" role="status">{message}</p>

	<div class="skp-pick" role="group" aria-label="Selected object" aria-live="polite">
		<h3>Selection</h3>
		{#if pick}
			<dl>
				<dt>Object</dt>
				<dd>{pick.id}</dd>
				<dt>Distance from camera</dt>
				<dd>{pick.distance.toFixed(2)}</dd>
				<dt>Hit point (x, y, z)</dt>
				<dd>{vec(pick.point)}</dd>
			</dl>
			<p class="skp-hint">Synthetic scene units (not measured).</p>
		{:else}
			<p class="skp-hint">No object selected.</p>
		{/if}
	</div>
</section>

<style>
	.skp { padding: 12px; background: #faf8f3; border: 1px solid #1a1917; border-radius: 2px; color: #141312; }
	h2 { display: flex; justify-content: space-between; margin: 0 0 10px; padding: 4px 8px; background: #1a1917; color: #faf8f3; border-radius: 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
	h2 em { font-style: normal; color: #ffe59a; }
	h3 { margin: 0 0 6px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
	ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
	li { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 1px solid rgba(26, 25, 23, 0.35); border-radius: 2px; background: #f4f1ea; }
	li.skp-current { border-color: #67140f; border-left-width: 3px; }
	.skp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	button, input { padding: 4px 9px; border: 1px solid #1a1917; border-radius: 2px; background: #faf8f3; color: #141312; font-size: 12px; }
	button { font-weight: 600; cursor: pointer; }
	button:disabled, input:disabled { opacity: 0.5; cursor: default; }
	button:focus-visible, input:focus-visible { outline: 2px solid #67140f; outline-offset: 2px; }
	input { width: 72px; }
	.skp-seek { display: flex; gap: 8px; text-align: left; }
	.skp-time { margin-left: auto; font-family: ui-monospace, monospace; font-variant-numeric: tabular-nums; }
	.skp-hint { margin: 6px 0; font-size: 11px; color: #483d36; }
	.skp-error { margin: 6px 0; font-size: 12px; color: #67140f; font-weight: 700; }
	.skp-status { min-height: 16px; margin: 6px 0; font-size: 11px; color: #166534; }
	.skp-pick { padding-top: 8px; border-top: 1px solid #1a1917; }
	dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 10px; margin: 0; font-size: 12px; }
	dt { color: #6b6150; }
	dd { margin: 0; font-family: ui-monospace, monospace; word-break: break-all; }
</style>
