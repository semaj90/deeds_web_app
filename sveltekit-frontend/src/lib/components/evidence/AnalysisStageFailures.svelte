<script lang="ts">
	import { COMPLETE_MESSAGE_V1, type AnalysisCompletionStateV1 } from './analysis-completion-state-v1.js';

	let { completion }: { completion: AnalysisCompletionStateV1 | null | undefined } = $props();
</script>

{#if completion && completion.message !== COMPLETE_MESSAGE_V1}
	<div class="stage-failures" role="status">
		<p>{completion.message}</p>
		{#if completion.stageFailures.length > 0}
			<ul aria-label="Failed analysis stages">
				{#each completion.stageFailures as failed (failed.stage)}
					<li><code>{failed.stage}</code> {failed.status}{failed.error ? `: ${failed.error}` : ''}</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}

<style>
	.stage-failures {
		margin-top: 0.5rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid #ae8745;
		border-radius: 6px;
		background: #fbf3e2;
		color: #5c4314;
		font-size: 0.8rem;
		overflow-wrap: anywhere;
	}
	p { margin: 0; font-weight: 600; }
	ul { margin: 0.25rem 0 0; padding-left: 1.1rem; list-style: disc; }
</style>
