<script lang="ts">
	import { scenePathKeyframeV1Schema, type ScenePathKeyframeV1 } from '$lib/reconstruction/scene-keyframe-annotation-v1.js';
	import { createMotionSamplerV1, type SceneMotionBindingV1 } from '$lib/reconstruction/scene-motion-v1.js';

	let { framePtsUs, motions, keyframes = $bindable<ScenePathKeyframeV1[]>([]), disabled = false }: {
		framePtsUs: number;
		motions: SceneMotionBindingV1[];
		keyframes?: ScenePathKeyframeV1[];
		disabled?: boolean;
	} = $props();

	const fields = ['who', 'what', 'why', 'how'] as const;
	const blank = () => ({ status: 'unknown', text: '', evidence: '' });
	let form = $state({ who: blank(), what: blank(), why: blank(), how: blank() });
	let pathObjectId = $state('');
	let error = $state('');
	const second = $derived(Math.floor(framePtsUs / 1_000_000));
	const here = $derived(keyframes.filter((k) => Math.floor(k.framePtsUs / 1_000_000) === second));

	function add() {
		const binding = motions.find((m) => m.objectId === pathObjectId);
		if (!binding) { error = 'Choose a motion path.'; return; }
		const claim = (name: (typeof fields)[number]) => {
			const { status, text, evidence } = form[name];
			const evidenceIds = evidence.split(/[\s,]+/).filter(Boolean);
			if (status === 'unknown') return { status, evidenceIds };
			return { status, evidenceIds, [name === 'how' ? 'description' : 'text']: text };
		};
		const parsed = scenePathKeyframeV1Schema.safeParse({
			id: crypto.randomUUID(), framePtsUs, pathObjectId, actorId: null,
			point: createMotionSamplerV1(binding).at(framePtsUs / 1000).position,
			who: claim('who'), what: claim('what'), why: claim('why'), how: claim('how'), status: 'LOCAL_DRAFT_ONLY'
		});
		if (!parsed.success) {
			const issue = parsed.error.issues[0];
			error = `${String(issue?.path[0] ?? 'keyframe')}: ${issue?.message}`;
			return;
		}
		keyframes = [...keyframes, parsed.data];
		form = { who: blank(), what: blank(), why: blank(), how: blank() };
		error = '';
	}
</script>

<section class="se-card" data-testid="scene-path-keyframes">
	<h2>Who / what / why / how <em>second {second}</em></h2>
	<p class="se-small">Synthetic · not original footage. Local draft. A hypothesis or dispute needs evidence IDs.</p>
	{#each here as k (k.id)}
		<dl>
			<dt>{k.pathObjectId} at {(k.framePtsUs / 1_000_000).toFixed(2)}s</dt>
			{#each fields as name (name)}
				{@const value = k[name]}
				<dd><strong>{name}</strong>:
					{#if value.status === 'unknown'}unknown{:else}
						{'description' in value ? value.description : 'text' in value ? value.text : ''} ({value.status}) · evidence {value.evidenceIds.join(', ')}
					{/if}
				</dd>
			{/each}
			<dd><button type="button" {disabled} onclick={() => (keyframes = keyframes.filter((other) => other.id !== k.id))}>Remove</button></dd>
		</dl>
	{:else}
		<p class="se-small">No keyframe at this second: who, what, why and how are unknown.</p>
	{/each}
	<label>Path <select bind:value={pathObjectId} {disabled}>
		<option value="">Choose a path</option>
		{#each motions as m (m.objectId)}<option value={m.objectId}>{m.objectId}</option>{/each}
	</select></label>
	{#each fields as name (name)}
		<fieldset {disabled}>
			<legend>{name}</legend>
			<select aria-label={`${name} status`} bind:value={form[name].status}>
				<option value="unknown">unknown</option><option value="hypothesis">hypothesis</option><option value="disputed">disputed</option>
			</select>
			{#if form[name].status !== 'unknown'}
				<input aria-label={`${name} statement`} placeholder="Statement" maxlength="1000" bind:value={form[name].text} />
				<input aria-label={`${name} evidence`} placeholder="Evidence IDs" bind:value={form[name].evidence} />
			{/if}
		</fieldset>
	{/each}
	<button type="button" class="se-play" onclick={add} disabled={disabled || !pathObjectId}>Add keyframe at playhead</button>
	{#if error}<p class="se-error" role="alert">{error}</p>{/if}
</section>

<style>
	section { display: grid; gap: 6px; }
	/* Match the encoder's other card headings: the light heading text needs its dark bar. */
	section h2 { display: flex; justify-content: space-between; align-items: center; margin: 0; padding: 4px 8px; border-radius: 2px; background: #1a1917; color: #faf8f3; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
	section h2 em { color: #ffe59a; font-style: normal; }
	dl { margin: 0; padding: 6px; border: 1px solid #d7d0c2; font: 11px/1.5 ui-monospace, monospace; }
	dd { margin: 0; overflow-wrap: anywhere; }
	fieldset { display: grid; gap: 4px; margin: 0; padding: 4px 6px; border: 1px solid #d7d0c2; }
	input, select { min-width: 0; padding: 4px; border: 1px solid #aaa398; background: #fffdf8; color: #211e1a; }
</style>
