<script lang="ts">
	import { SCENE_MEDIA_SCAFFOLD_V1 } from '$lib/reconstruction/scene-media-scaffold-v1.js';
</script>

<section class="se-card" aria-labelledby="scene-media-scaffold-title" data-testid="scene-media-scaffold">
	<div class="scaffold-heading">
		<div>
			<p class="scaffold-kicker">MEDIA + SPATIAL PIPELINE</p>
			<h2 id="scene-media-scaffold-title">Editing scaffold</h2>
		</div>
		<span>FreeCut reference · FFmpeg export</span>
	</div>
	<p class="scaffold-intro">Builds on the current Who / What / Why / How blockout, camera keyframes, and scene layers.</p>
	<ul>
		{#each SCENE_MEDIA_SCAFFOLD_V1 as feature (feature.capability)}
			<li>
				<div class="scaffold-copy">
					<strong>{feature.capability.replaceAll('_', ' ')}</strong>
					<span>{feature.owner}</span>
					<small>{feature.nextStep}</small>
					<details>
						<summary>Subtasks ({feature.subtasks.length})</summary>
						<ul class="subtasks">
							{#each feature.subtasks as subtask (subtask)}<li>{subtask}</li>{/each}
						</ul>
					</details>
				</div>
				<div class="scaffold-tags">
					<span class="feature-label">{feature.featureLabel}</span>
					<span class="status" data-status={feature.status}>{feature.status}</span>
				</div>
			</li>
		{/each}
	</ul>
</section>

<style>
	.scaffold-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; }
	.scaffold-kicker { margin:0 0 3px; font:600 10px/1.2 ui-monospace,monospace; letter-spacing:.12em; color:#79551e; }
	.scaffold-heading h2 { margin:0; font:600 18px/1.2 Georgia,serif; }
	.scaffold-heading > span, .scaffold-copy > span, .scaffold-copy small { color:#625e57; font:11px/1.4 ui-monospace,monospace; }
	.scaffold-intro { margin:8px 0 10px; color:#49443c; font-size:12px; }
	ul { display:grid; grid-template-columns:repeat(auto-fit,minmax(245px,1fr)); gap:7px; list-style:none; margin:0; padding:0; }
	li { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; min-height:58px; padding:9px; border:1px solid #d7d0c2; background:#fffdf8; }
	.scaffold-copy { display:grid; gap:3px; }
	.scaffold-copy strong { text-transform:capitalize; font-size:12px; }
	.scaffold-copy small { font-family:inherit; }
	details { margin-top:2px; }
	summary { cursor:pointer; color:#79551e; font:600 10px/1.4 ui-monospace,monospace; }
	.subtasks { display:grid; grid-template-columns:1fr; gap:2px; margin:4px 0 0; padding-left:15px; list-style:disc; border:0; background:transparent; }
	.subtasks li { display:list-item; min-height:auto; padding:0; border:0; background:transparent; color:#49443c; font:11px/1.4 system-ui,sans-serif; }
	.scaffold-tags { display:grid; gap:4px; justify-items:end; flex:none; }
	.feature-label, .status { padding:2px 5px; font:600 9px/1.3 ui-monospace,monospace; text-transform:uppercase; }
	.feature-label { background:#ece7dc; color:#4c4539; }
	.status[data-status='WIRED'] { color:#1f603d; background:#e4f0e6; }
	.status[data-status='PARTIAL'] { color:#765313; background:#f4edd7; }
	.status[data-status='PROPOSED'] { color:#56535c; background:#ecebf0; }
	@media (max-width:620px) { .scaffold-heading { align-items:flex-start; flex-direction:column; } }
</style>
