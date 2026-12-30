<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const grades = [
		{ value: 0, label: 'Irrelevant' },
		{ value: 1, label: 'Marginal' },
		{ value: 2, label: 'Relevant' },
		{ value: 3, label: 'Highly relevant' }
	];
	const key = (queryId: string, candidateId: string) => `${queryId}|${candidateId}`;
</script>

<svelte:head>
	<title>Blind relevance review · Atlas</title>
</svelte:head>

<main>
	<header>
		<a href="/admin/atlas/taskboard">← Atlas taskboard</a>
		<h1>Blind relevance review</h1>
		<p>Grade each excerpt against its query. Retrieval lane and rank are hidden. These judgments are recorded as human review observations; they do not admit evidence or complete OpenSpec tasks.</p>
		<p><strong>{data.pendingJudgments}</strong> judgments left for your review · packet <code>{data.datasetSha256.slice(0, 24)}…</code></p>
		<p class="scale">0 irrelevant · 1 marginal · 2 relevant · 3 highly relevant</p>
	</header>

	{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
	{#if form?.saved}<p class="saved" role="status">Judgment saved.</p>{/if}

	{#each data.queries as query (query.evaluationQueryId)}
		<section aria-labelledby={query.evaluationQueryId}>
			<h2 id={query.evaluationQueryId}>{query.queryText}</h2>
			{#each query.candidates as candidate (candidate.candidateId)}
				{@const decision = data.decisions[key(query.evaluationQueryId, candidate.candidateId)]}
				<article>
					<h3>{candidate.candidateId}</h3>
					<p><a href={candidate.sourceRef} rel="noreferrer">{candidate.sourceRef}</a></p>
					<blockquote>{candidate.excerpt}</blockquote>
					{#if decision}<p class="saved">Your current grade: {decision.grade} · saved {decision.savedAt}</p>{/if}
					<form method="POST" action="?/judge" use:enhance>
						<input type="hidden" name="evaluationQueryId" value={query.evaluationQueryId} />
						<input type="hidden" name="candidateId" value={candidate.candidateId} />
						<input type="hidden" name="contentHash" value={candidate.contentHash} />
						<input type="hidden" name="datasetSha256" value={data.datasetSha256} />
						<label>Review note (optional)<textarea name="notes" maxlength="1000">{decision?.notes ?? ''}</textarea></label>
						<div class="grade-buttons">
							{#each grades as grade}
								<button type="submit" name="relevanceGrade" value={grade.value} aria-label={`Grade ${grade.value}: ${grade.label}`} class:chosen={decision?.grade === grade.value}>{grade.value} · {grade.label}</button>
							{/each}
						</div>
					</form>
				</article>
			{/each}
		</section>
	{/each}
</main>

<style>
	main { max-width: 920px; margin: 0 auto; padding: 2rem 1rem 5rem; }
	header, article, section { margin-bottom: 1.25rem; }
	article { border: 1px solid #b9c2cf; border-radius: .75rem; padding: 1rem; background: var(--surface, #fff); }
	blockquote { white-space: pre-wrap; border-left: 3px solid #718096; padding: .75rem 1rem; margin: 1rem 0; }
	.grade-buttons { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .75rem; }
	button { padding: .55rem .8rem; cursor: pointer; }
	button.chosen { outline: 2px solid currentColor; font-weight: 700; }
	textarea { display: block; width: min(100%, 42rem); min-height: 3.5rem; margin-top: .3rem; }
	code { overflow-wrap: anywhere; }
	.error { color: #9b1c1c; }
	.saved { color: #17613a; }
	.scale { font-weight: 650; }
</style>
