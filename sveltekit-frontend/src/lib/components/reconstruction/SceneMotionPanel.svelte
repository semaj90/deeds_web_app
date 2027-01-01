<script lang="ts">
	import {
		motionBindingV1, sceneMotionBindingV1Schema, SCENE_MOTION_MAX_POINTS_V1, SCENE_MOTION_MAX_V1,
		SCENE_MOTION_PROFILES_V1, motionLandmarksV1, type SceneMotionBindingV1, type SceneMotionProfileV1
	} from '$lib/reconstruction/scene-motion-v1.js';

	let { motions, durationMs, showPaths, disabled = false, pick = null, onchange, onpaths, ondemo }: {
		motions: SceneMotionBindingV1[];
		durationMs: number;
		showPaths: boolean;
		disabled?: boolean;
		pick?: { id: string } | null;
		onchange: (next: SceneMotionBindingV1[]) => void;
		onpaths: (show: boolean) => void;
		ondemo: () => void;
	} = $props();

	let error = $state('');
	let rejected = $state(0);
	const num = (event: Event) => {
		const target = event.currentTarget;
		return target instanceof HTMLInputElement ? target.valueAsNumber : Number.NaN;
	};
	const pathsChanged = (event: Event) => {
		const target = event.currentTarget;
		if (target instanceof HTMLInputElement) onpaths(target.checked);
	};

	/** Applies an edit only when the result is a valid binding, otherwise reports why. */
	function edit(objectId: string, change: Partial<SceneMotionBindingV1['path']>) {
		const current = motions.find((m) => m.objectId === objectId);
		if (!current) return;
		const next = { ...current, path: { ...current.path, ...change } };
		const parsed = sceneMotionBindingV1Schema.safeParse(next);
		const problem = next.path.endMs > durationMs ? 'Motion ends after the clip' : parsed.success ? '' : parsed.error.issues[0]!.message;
		if (problem) {
			error = `${objectId}: ${problem}`;
			// Recreates the inputs so they show the stored values again.
			rejected++;
			return;
		}
		error = '';
		onchange(motions.map((m) => (m.objectId === objectId ? next : m)));
	}

	function setAxis(binding: SceneMotionBindingV1, index: number, axis: 0 | 2, value: number) {
		const points = binding.path.points.map((p) => [...p] as [number, number, number]);
		points[index]![axis] = value;
		edit(binding.objectId, { points });
	}

	function pin(binding: SceneMotionBindingV1, landmark: string) {
		const next = { ...binding };
		if (landmark) next.landmark = landmark;
		else delete next.landmark;
		if (sceneMotionBindingV1Schema.safeParse(next).success) onchange(motions.map(m => m === binding ? next : m));
	}

	/** Extends the path past its last point in the direction it was already heading. */
	function addPoint(binding: SceneMotionBindingV1) {
		const [a, b] = binding.path.points.slice(-2) as [[number, number, number], [number, number, number]];
		const { pointMs } = binding.path;
		edit(binding.objectId, {
			points: [...binding.path.points, [2 * b[0] - a[0], b[1], 2 * b[2] - a[2]]],
			...(pointMs && { pointMs: [...pointMs, null] })
		});
	}

	function addActor(profile: SceneMotionProfileV1) {
		const stem = profile === 'vehicle' ? 'sedan' : 'humanoid';
		let n = 1;
		while (motions.some((m) => m.objectId === `motion/${stem}-0${n}`)) n++;
		const z = 10 + motions.length * 2;
		error = '';
		onchange([...motions, motionBindingV1(`motion/${stem}-0${n}`, profile, [[-6, 0, z], [0, 0, z + 1], [6, 0, z]], 0, durationMs)]);
	}
</script>

<section class="motion" data-testid="scene-motion-panel" aria-label="Spline motion">
	<h2>Spline motion <em>{motions.length} actors</em></h2>
	<p class="note">Illustrative motion. Drag numbered points in the viewport. Landmark pins follow the actor and save with the project.</p>

	<div class="row">
		<button type="button" {disabled} onclick={ondemo} data-testid="motion-demo">Load 20 s motion demo</button>
		<button type="button" disabled={disabled || motions.length >= SCENE_MOTION_MAX_V1} onclick={() => addActor('humanoid')}>Add humanoid</button>
		<button type="button" disabled={disabled || motions.length >= SCENE_MOTION_MAX_V1} onclick={() => addActor('vehicle')}>Add sedan</button>
		<label><input type="checkbox" {disabled} checked={showPaths} onchange={pathsChanged} /> Show paths</label>
	</div>

	{#if error}<p class="error" role="alert">{error}</p>{/if}

	{#each motions as binding (binding.objectId)}
		<details class:picked={pick?.id === binding.objectId}>
			<summary>{binding.objectId} · {SCENE_MOTION_PROFILES_V1[binding.profile].label} · {binding.path.points.length} points</summary>
			<p class="note">{binding.conceptId}</p>
			<label>Landmark
				<select {disabled} aria-label={binding.objectId + ' landmark'} value={binding.landmark ?? ''}
					onchange={(e) => pin(binding, (e.currentTarget as HTMLSelectElement).value)}>
					<option value="">No pin</option>
					{#each motionLandmarksV1[binding.profile] as name}
						<option value={name}>{name.replaceAll('_', ' ')}</option>
					{/each}
				</select>
			</label>
			{#key rejected}
			<div class="row">
				<label>Start s <input type="number" step="0.5" min="0" {disabled} value={binding.path.startMs / 1000}
					onchange={(e) => edit(binding.objectId, { startMs: Math.round(num(e) * 1000) })} /></label>
				<label>End s <input type="number" step="0.5" min="0" {disabled} value={binding.path.endMs / 1000}
					onchange={(e) => edit(binding.objectId, { endMs: Math.round(num(e) * 1000) })} /></label>
			</div>
			<ol>
				{#each binding.path.points as point, index (index)}
					<li>
						<label>x <input type="number" step="0.5" {disabled} value={point[0]} onchange={(e) => setAxis(binding, index, 0, num(e))} /></label>
						<label>z <input type="number" step="0.5" {disabled} value={point[2]} onchange={(e) => setAxis(binding, index, 2, num(e))} /></label>
						<button type="button" disabled={disabled || binding.path.points.length <= 2}
							onclick={() => edit(binding.objectId, { points: binding.path.points.filter((_, i) => i !== index), ...(binding.path.pointMs && { pointMs: binding.path.pointMs.filter((_, i) => i !== index) }) })}>Remove point</button>
					</li>
				{/each}
			</ol>
			{/key}
			<div class="row">
				<button type="button" disabled={disabled || binding.path.points.length >= SCENE_MOTION_MAX_POINTS_V1} onclick={() => addPoint(binding)}>Add point</button>
				<button type="button" {disabled} onclick={() => onchange(motions.filter((m) => m.objectId !== binding.objectId))}>Remove actor</button>
			</div>
		</details>
	{/each}
</section>

<style>
	.motion { display: grid; gap: 0.5rem; padding: 12px; background: #faf8f3; border: 1px solid #1a1917; border-radius: 2px; color: #1a1917; }
	h2, p { margin: 0; }
	h2 { font-size: 0.95rem; }
	h2 em { font-size: 0.75rem; opacity: 0.7; }
	.note { font-size: 0.75rem; opacity: 0.75; }
	.error { font-size: 0.8rem; color: #67140f; }
	.row, li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
	details { border-top: 1px solid currentColor; padding-top: 0.35rem; }
	details.picked { outline: 2px solid #67140f; outline-offset: 2px; }
	summary { cursor: pointer; font-size: 0.8rem; }
	ol { display: grid; gap: 0.25rem; margin: 0.35rem 0; padding-left: 1.25rem; }
	input[type='number'] { width: 4.5rem; }
	button:disabled { opacity: 0.5; }
</style>
