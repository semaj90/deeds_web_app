<script lang="ts">
	import { Dialog } from 'bits-ui';
	import CrimeSceneViewer3D from '$lib/components/evidence/CrimeSceneViewer3D.svelte';
	import { applyShotBudgetV1, shotIndexAtV1, type ShotV1 } from '$lib/reconstruction/cutscene-shots-v1.js';
	import { citedCutsceneTipsV1, shotFactIdsV1, tipsAboutV1, type CutsceneTipV1, type TipChoiceV1 } from '$lib/reconstruction/cutscene-markers-v1.js';
	import { buildShotCameraTrackV1, shotActorPositionV1 } from '$lib/reconstruction/cutscene-shots-three-v1.js';

	// Reads the shot list only: nothing here writes to evidence or a scene revision.
	let { open = $bindable(false), title, shots, sourceRevision, tips = [], tipChoices = {}, onTipChoice }: {
		open?: boolean; title: string; shots: readonly ShotV1[]; sourceRevision: string;
		tips?: readonly CutsceneTipV1[]; tipChoices?: Readonly<Record<string, TipChoiceV1>>; onTipChoice?: (tipId: string, choice: TipChoiceV1) => void;
	} = $props();

	const CLOCK = 'cutscene-csv';
	const LAYERS = { evidence: false, markers: false, measurements: false, reconstruction: false, environment: true };
	let timeMs = $state(0);
	let playing = $state(false);
	let actorSelected = $state(false);

	const endMs = $derived(shots.at(-1)?.endMs ?? 0);
	const index = $derived(shotIndexAtV1(shots, timeMs));
	const shot = $derived(shots[index]);
	const budget = $derived(applyShotBudgetV1(shot?.objects ?? []));
	const removed = $derived([...budget.rejected, ...budget.hidden]);
	const checkedTips = $derived(citedCutsceneTipsV1(tips, shots));
	const shownTips = $derived(shot ? tipsAboutV1(checkedTips.accepted, actorSelected && shot.objects[0] ? [shot.objects[0].id] : shotFactIdsV1(shot)) : []);
	const track = $derived(buildShotCameraTrackV1(shots, CLOCK, sourceRevision));

	$effect(() => {
		if (!open) {
			playing = false;
			timeMs = 0;
		}
	});

	$effect(() => {
		if (!playing) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function tick(now) {
			timeMs = Math.min(endMs, timeMs + Math.max(0, now - last));
			last = now;
			if (timeMs >= endMs) playing = false;
			else frame = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(frame);
	});

	function togglePlay() {
		if (!playing && timeMs >= endMs) timeMs = 0;
		playing = !playing;
	}

	function goTo(next: number) {
		const target = shots[next];
		if (!target) return;
		playing = false;
		timeMs = target.startMs;
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="cutscene-overlay" />
		<Dialog.Content class="cutscene-modal">
			<header>
				<Dialog.Title>{title}</Dialog.Title>
				<Dialog.Close aria-label="Close cutscene">Close</Dialog.Close>
			</header>
			<Dialog.Description>Demonstrative reconstruction, not original footage. The figures and objects are placeholders.</Dialog.Description>
			{#if shot}
				<div class="viewer-frame">
					<CrimeSceneViewer3D
						sceneLayers={LAYERS}
						guideVisible={false}
						shotObjects={budget.visible}
						shotActorPosition={shotActorPositionV1(shot, timeMs)}
						selectedShotObjectId={actorSelected ? (shot.objects[0]?.id ?? null) : null}
						cameraTrack={track}
						cameraTrackClockId={CLOCK}
						cameraTrackSourceTimeUs={Math.round(timeMs * 1000)}
						followCameraTrack
					/>
				</div>
				<p class="caption" aria-live="polite" data-shot={shot.id}>
					<strong>Shot {index + 1} of {shots.length}:</strong>
					{shot.objects[0]?.label} {shot.action}{shot.line ? `: “${shot.line}”` : ''}
				</p>
				{#if removed.length}
					<p role="status">Not shown, over budget: {removed.map(({ id }) => id).join(', ')}</p>
				{/if}
				<div class="controls">
					<button type="button" onclick={() => goTo(index - 1)} disabled={index === 0}>Previous shot</button>
					<button type="button" onclick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
					<button type="button" onclick={() => goTo(index + 1)} disabled={index === shots.length - 1}>Next shot</button>
					<button type="button" aria-pressed={actorSelected} onclick={() => (actorSelected = !actorSelected)}>Show actor detail</button>
					<input type="range" min="0" max={endMs} step="10" aria-label="Cutscene time" aria-valuetext={`${(timeMs / 1000).toFixed(1)} seconds`} bind:value={timeMs} />
					<output>{(timeMs / 1000).toFixed(1)} / {(endMs / 1000).toFixed(1)} s</output>
				</div>
				{#if tips.length}
					<section aria-label="AI suggestions">
						<h3>AI suggestions, not findings</h3>
						<ul>
							{#each shownTips as tip (tip.id)}
								<li data-tip={tip.id}>
									{tip.text} <small>Based on {tip.factIds.join(', ')}</small>
									<button type="button" aria-pressed={tipChoices[tip.id] === 'kept'} onclick={() => onTipChoice?.(tip.id, 'kept')}>Keep</button>
									<button type="button" aria-pressed={tipChoices[tip.id] === 'dismissed'} onclick={() => onTipChoice?.(tip.id, 'dismissed')}>Dismiss</button>
								</li>
							{:else}
								<li>None for this {actorSelected ? 'actor' : 'shot'}.</li>
							{/each}
						</ul>
						{#if checkedTips.rejectedIds.length}
							<p role="status">{checkedTips.rejectedIds.length} not shown: no valid source cited.</p>
						{/if}
					</section>
				{/if}
			{:else}
				<p>This cutscene has no shots.</p>
			{/if}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	:global(.cutscene-overlay) { position: fixed; inset: 0; z-index: 80; background: rgb(10 12 16 / 0.7); }
	:global(.cutscene-modal) {
		position: fixed; inset: 4vh 0; z-index: 81; margin: auto; width: min(960px, 94vw); height: fit-content; max-height: 92vh;
		overflow: auto; padding: 1rem; border-radius: 8px; background: var(--dossier-bg-card, #faf6f0); color: var(--dossier-text-main, #141312);
	}
	header, .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
	header { justify-content: space-between; }
	/* Not "stage": the global badge rule matches any class containing "tag". */
	.viewer-frame { height: min(52vh, 520px); margin: 0.75rem 0; }
	.controls input { flex: 1; min-width: 8rem; }
	button[aria-pressed='true'] { outline: 2px solid currentColor; font-weight: 700; }
	li { margin: 0.5rem 0; }
	.controls button, li button { min-height: 2.5rem; padding: 0 0.9rem; border: 1px solid currentColor; border-radius: 6px; }
	.controls button:disabled { opacity: 0.45; }
	output { font-variant-numeric: tabular-nums; }
</style>
