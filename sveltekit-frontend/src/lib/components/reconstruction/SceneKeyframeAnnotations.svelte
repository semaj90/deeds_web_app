<script lang="ts">
	import { sceneKeyframeAnnotationV1Schema, type SceneKeyframeAnnotationV1 } from '$lib/reconstruction/scene-keyframe-annotation-v1.js';

	let {
		framePtsUs,
		previewUrl,
		annotations = $bindable<SceneKeyframeAnnotationV1[]>([]),
		disabled = false
	}: {
		framePtsUs: number;
		previewUrl: string | null;
		annotations?: SceneKeyframeAnnotationV1[];
		disabled?: boolean;
	} = $props();

	let point = $state({ xNorm: 0.5, yNorm: 0.5 });
	let form = $state({ who: '', what: '', why: '', how: '' });
	let error = $state('');
	const atPlayhead = $derived(annotations.filter((note) => note.framePtsUs === framePtsUs));

	function mark(event: PointerEvent) {
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		if (box.width <= 0 || box.height <= 0) return;
		point = {
			xNorm: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
			yNorm: Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))
		};
	}

	function add() {
		const parsed = sceneKeyframeAnnotationV1Schema.safeParse({
			id: crypto.randomUUID(), framePtsUs, ...point, ...form, status: 'LOCAL_DRAFT_ONLY'
		});
		if (!parsed.success) { error = parsed.error.issues[0]?.message ?? 'Annotation is invalid.'; return; }
		annotations = [...annotations, parsed.data];
		form = { who: '', what: '', why: '', how: '' };
		error = '';
	}

	function remove(id: string) {
		annotations = annotations.filter((note) => note.id !== id);
	}
</script>

<section class="se-card annotation-card" data-testid="scene-keyframe-annotations">
	<h2>Keyframe image annotations <em>{atPlayhead.length} at playhead</em></h2>
	<p class="se-small">Click the still to place a pin. Notes are local synthetic-scene drafts, keyed to the exact frame time.</p>
	<div class="annotation-preview" role="img" aria-label="Keyframe still; click to place an annotation pin" onpointerdown={mark}>
		{#if previewUrl}<img src={previewUrl} alt="Current rendered keyframe" />{:else}<span>Preview this keyframe to place a pin</span>{/if}
		<span class="annotation-pin" style={`left:${point.xNorm * 100}%;top:${point.yNorm * 100}%`} aria-hidden="true">+</span>
	</div>
	<div class="annotation-fields">
		<label>Who <input maxlength="500" bind:value={form.who} disabled={disabled} /></label>
		<label>What <textarea maxlength="1000" bind:value={form.what} disabled={disabled}></textarea></label>
		<label>Why <textarea maxlength="1000" bind:value={form.why} disabled={disabled}></textarea></label>
		<label>How <textarea maxlength="1000" bind:value={form.how} disabled={disabled}></textarea></label>
	</div>
	<button type="button" class="se-play" onclick={add} disabled={disabled || !form.what.trim()}>Add annotation at {framePtsUs} μs</button>
	{#if error}<p class="se-error" role="alert">{error}</p>{/if}
	{#if atPlayhead.length}
		<ul class="annotation-list">
			{#each atPlayhead as note (note.id)}
				<li><span><strong>{note.what}</strong><small>Who: {note.who || 'unspecified'} · {Math.round(note.xNorm * 100)}%, {Math.round(note.yNorm * 100)}% · LOCAL DRAFT</small></span>
					<button type="button" aria-label="Remove keyframe annotation" onclick={() => remove(note.id)} disabled={disabled}>Remove</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.annotation-card { display:grid; gap:8px; }
	.annotation-preview { position:relative; overflow:hidden; display:grid; place-items:center; aspect-ratio:16/9; border:1px solid #1a1917; background:#211e1a; color:#faf8f3; cursor:crosshair; font:11px ui-monospace,monospace; }
	.annotation-preview img { width:100%; height:100%; object-fit:contain; pointer-events:none; }
	.annotation-pin { position:absolute; transform:translate(-50%,-50%); display:grid; place-items:center; width:20px; height:20px; border:2px solid #fff; border-radius:50%; background:#8d2218; color:#fff; font:bold 16px/1 sans-serif; pointer-events:none; }
	.annotation-fields { display:grid; grid-template-columns:1fr 1fr; gap:7px; }
	.annotation-fields label { display:grid; gap:3px; font:10px ui-monospace,monospace; }
	.annotation-fields input,.annotation-fields textarea { min-width:0; width:100%; box-sizing:border-box; padding:6px; border:1px solid #aaa398; background:#fffdf8; color:#211e1a; font:12px/1.35 system-ui,sans-serif; }
	.annotation-fields textarea { min-height:52px; resize:vertical; }
	.annotation-list { display:grid; gap:5px; margin:0; padding:0; list-style:none; }
	.annotation-list li { display:flex; justify-content:space-between; gap:8px; padding:6px; border:1px solid #d7d0c2; }
	.annotation-list li > span { display:grid; gap:2px; min-width:0; }
	.annotation-list small { color:#625e57; font:9px ui-monospace,monospace; }
	@media(max-width:700px) { .annotation-fields { grid-template-columns:1fr; } }
</style>
