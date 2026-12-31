<script lang="ts">
	/**
	 * Camera spline controls for the scene encoder. Controlled: the page owns the points, the
	 * camera and the orbit controls. This panel only reports intent through callbacks.
	 * Shortcuts: [ and ] step through points, 1 to 9 pick one, K adds the current view at the
	 * playhead, U updates the selected keyframe, F toggles the free camera. They are ignored while a form field has focus.
	 */
	import {
		CAMERA_SPLINE_MAX_BYTES_V1, CAMERA_SPLINE_MAX_POINTS_V1, SUGGESTED_VIEWS_V1,
		cameraKeyTimeV1, parseCameraSplineV1, serializeCameraSplineV1, timedCameraPointsV1,
		type CameraProjectionV1, type CameraSplinePointV1, type SuggestedViewV1
	} from '$lib/reconstruction/scene-camera-spline-v1.js';
	import {
		ENCODER_DURATION_MS_V1, ENCODER_DURATION_STEP_MS_V1, ENCODER_FPS_OPTIONS_V1, ENCODER_FPS_V1,
		ENCODER_MAX_DURATION_MS_V1, formatTimecodeV1
	} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

	let {
		points,
		activeIndex = 0,
		freeCamera = false,
		durationMs = ENCODER_DURATION_MS_V1,
		timeMs = 0,
		fps = ENCODER_FPS_V1,
		projection = 'perspective',
		disabled = false,
		getview,
		onpoints,
		onindex,
		onfreecamera,
		onduration,
		onfps,
		onprojection,
		onsuggest,
		onexport
	}: {
		points: readonly CameraSplinePointV1[];
		activeIndex?: number;
		freeCamera?: boolean;
		durationMs?: number;
		/** Playhead time. A new keyframe is placed here. */
		timeMs?: number;
		fps?: number;
		/** Projection of the free camera. */
		projection?: CameraProjectionV1;
		disabled?: boolean;
		/** The camera as it is now, or null when there is no renderer. */
		getview: () => CameraSplinePointV1 | null;
		onpoints: (points: CameraSplinePointV1[]) => void;
		onindex: (index: number) => void;
		onfreecamera: (enabled: boolean) => void;
		onduration: (durationMs: number) => void;
		onfps: (fps: number) => void;
		onprojection: (projection: CameraProjectionV1) => void;
		onsuggest: (view: SuggestedViewV1) => void;
		onexport: (json: string) => void;
	} = $props();

	const uid = $props.id();
	let error = $state('');
	let message = $state('');

	const full = $derived(points.length >= CAMERA_SPLINE_MAX_POINTS_V1);
	const active = $derived(Math.min(Math.max(0, activeIndex), Math.max(0, points.length - 1)));

	function attempt(action: () => void) {
		error = '';
		message = '';
		try {
			action();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		}
	}

	function select(index: number) {
		if (!disabled && index >= 0 && index < points.length) onindex(index);
	}

	function currentView(): CameraSplinePointV1 {
		const view = getview();
		if (!view) throw Error('The camera is not ready');
		return view;
	}

	function add() {
		if (disabled || full) return;
		attempt(() => {
			const t = cameraKeyTimeV1(Math.min(durationMs, Math.max(0, timeMs)), fps);
			const timed = timedCameraPointsV1(points, durationMs);
			if (timed.some((p) => p.t === t)) throw Error('This time has a keyframe. Move the playhead or update it.');
			const added = { ...currentView(), t };
			const next = [...timed, added].sort((a, b) => a.t - b.t);
			onpoints(next);
			onindex(next.indexOf(added));
			message = `Keyframe added at ${formatTimecodeV1(t)}.`;
		});
	}

	function update() {
		if (disabled || !points.length) return;
		attempt(() => {
			const index = active;
			const timed = timedCameraPointsV1(points, durationMs);
			onpoints(timed.map((p, i) => (i === index ? { ...currentView(), t: p.t } : p)));
			message = `Keyframe ${index + 1} updated.`;
		});
	}

	function removeActive() {
		if (disabled || !points.length) return;
		const index = active;
		onpoints(points.filter((_, i) => i !== index));
		onindex(Math.max(0, index - 1));
		message = `Point ${index + 1} removed.`;
	}

	async function importFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || disabled) return;
		error = '';
		message = '';
		try {
			// Checked before the file is read into memory.
			if (file.size > CAMERA_SPLINE_MAX_BYTES_V1) throw Error('Camera spline exceeds 64 KiB');
			const next = timedCameraPointsV1(parseCameraSplineV1(await file.text()), durationMs);
			onpoints(next);
			onindex(0);
			message = `Imported ${next.length} points.`;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		}
	}

	function exportFile() {
		attempt(() => onexport(serializeCameraSplineV1(points)));
	}

	function keydown(event: KeyboardEvent) {
		if (disabled || event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
		const target = event.target;
		if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
		const key = event.key.toLowerCase();
		if (key === '[') select(active - 1);
		else if (key === ']') select(active + 1);
		else if (/^[1-9]$/.test(key)) select(Number(key) - 1);
		else if (key === 'k') add();
		else if (key === 'u') update();
		else if (key === 'f') onfreecamera(!freeCamera);
		else return;
		event.preventDefault();
	}
</script>

<svelte:window onkeydown={keydown} />

<section class="scp" aria-labelledby="{uid}-title">
	<h2 id="{uid}-title">Camera Path <em>{points.length} / {CAMERA_SPLINE_MAX_POINTS_V1}</em></h2>

	<div class="scp-bar">
		<button type="button" aria-pressed={freeCamera} aria-keyshortcuts="f" onclick={() => onfreecamera(!freeCamera)} {disabled}>
			Free camera
		</button>
		<button type="button" aria-keyshortcuts="k" onclick={add} disabled={disabled || full}>Add keyframe from current view</button>
		<button type="button" aria-keyshortcuts="u" onclick={update} disabled={disabled || !points.length}>Update selected keyframe</button>
	</div>

	<div class="scp-bar" role="group" aria-label="Projection">
		{#each ['perspective', 'orthographic'] as const as option}
			<button type="button" aria-pressed={projection === option} onclick={() => onprojection(option)} {disabled}>
				{option === 'perspective' ? 'Perspective' : 'Orthographic'}
			</button>
		{/each}
		<label>
			Frame rate
			<select value={String(fps)} onchange={(event) => onfps(Number((event.currentTarget as HTMLSelectElement).value))} {disabled}>
				{#each ENCODER_FPS_OPTIONS_V1 as option}<option value={String(option)}>{option} fps</option>{/each}
			</select>
		</label>
	</div>

	<div class="scp-bar" role="group" aria-label="Suggested angles">
		<span>Suggested:</span>
		{#each SUGGESTED_VIEWS_V1 as view}
			<button type="button" onclick={() => onsuggest(view)} {disabled}>{view[0]!.toUpperCase() + view.slice(1)}</button>
		{/each}
	</div>

	<div class="scp-bar" role="group" aria-label="Camera points">
		<button type="button" aria-keyshortcuts="[" onclick={() => select(active - 1)} disabled={disabled || active === 0 || !points.length}>Previous point</button>
		{#each points as _, i}
			<button type="button" aria-label="Point {i + 1}" aria-pressed={i === active} aria-keyshortcuts={i < 9 ? String(i + 1) : undefined} onclick={() => select(i)} {disabled}>{i + 1}</button>
		{/each}
		<button type="button" aria-keyshortcuts="]" onclick={() => select(active + 1)} disabled={disabled || active >= points.length - 1}>Next point</button>
		<button type="button" onclick={removeActive} disabled={disabled || !points.length}>Remove point</button>
	</div>

	<label class="scp-bar">
		Duration
		<input
			type="range"
			min={ENCODER_DURATION_MS_V1 / 1000}
			max={ENCODER_MAX_DURATION_MS_V1 / 1000}
			step={ENCODER_DURATION_STEP_MS_V1 / 1000}
			value={durationMs / 1000}
			onchange={(event) => onduration((event.currentTarget as HTMLInputElement).valueAsNumber * 1000)}
			{disabled}
		/>
		<output>{durationMs / 1000} s</output>
	</label>

	<div class="scp-bar">
		<label class="scp-file">
			Import spline
			<input type="file" accept=".json,application/json" onchange={importFile} {disabled} />
		</label>
		<button type="button" onclick={exportFile} disabled={disabled || points.length < 2}>Export spline</button>
	</div>

	<p class="scp-hint">
		Keys: [ and ] step, 1 to 9 pick a point, K adds, U updates, F toggles the free camera. At least 2 points make a path.
		Synthetic scene units (not measured).
	</p>
	{#if error}<p class="scp-error" role="alert">{error}</p>{/if}
	<p class="scp-status" role="status">{message}</p>
</section>

<style>
	.scp { padding: 12px; background: #faf8f3; border: 1px solid #1a1917; border-radius: 2px; color: #141312; }
	h2 { display: flex; justify-content: space-between; margin: 0 0 10px; padding: 4px 8px; background: #1a1917; color: #faf8f3; border-radius: 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
	h2 em { font-style: normal; color: #ffe59a; }
	.scp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 12px; }
	button, .scp-file { padding: 4px 9px; border: 1px solid #1a1917; border-radius: 2px; background: #faf8f3; color: #141312; font-size: 12px; font-weight: 600; cursor: pointer; }
	button[aria-pressed='true'] { background: #1a1917; color: #faf8f3; }
	button:disabled { opacity: 0.5; cursor: default; }
	button:focus-visible, input:focus-visible, .scp-file:focus-within { outline: 2px solid #67140f; outline-offset: 2px; }
	.scp-file input { display: block; max-width: 210px; font-size: 11px; }
	.scp-hint { margin: 6px 0; font-size: 11px; color: #483d36; }
	.scp-error { margin: 6px 0; font-size: 12px; color: #67140f; font-weight: 700; }
	.scp-status { min-height: 16px; margin: 6px 0; font-size: 11px; color: #166534; }
</style>
