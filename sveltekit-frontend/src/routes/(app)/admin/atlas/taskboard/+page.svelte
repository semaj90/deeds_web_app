<script lang="ts">
	import { enhance } from '$app/forms';
	import TaskScopedProposalReviewPanel from '$lib/components/atlas/TaskScopedProposalReviewPanel.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	let rescoring = $state(false);

	const lanes = $derived([
		{ key: 'todo', title: 'To do', tasks: data.todo },
		{ key: 'in_progress', title: 'In progress', tasks: data.inProgress },
		{ key: 'done', title: 'Done', tasks: data.done },
	]);

	const shown = $derived(data.todo.length + data.inProgress.length + data.done.length);
</script>

<svelte:head>
	<title>Atlas Task Board</title>
</svelte:head>

<main class="board-page">
	<header class="dossier-card board-header">
		<div class="dossier-arcana-inner"></div>
		<span class="dossier-star dossier-star-tl" aria-hidden="true">✦</span>
		<span class="dossier-star dossier-star-tr" aria-hidden="true">✦</span>
		<div class="header-top">
			<a class="back-link" href="/admin/atlas">← Back to Atlas Studio</a>
			<span class="dossier-badge">HERMES · LEX AI DOSSIER</span>
		</div>
		<h1>Atlas Task Board</h1>
		<p class="note">
			Review tickets and OpenSpec candidates. Agent dispatch requires a validated worker.
		</p>
		<p><a href="/admin/atlas/relevance-review">Open the frozen blind relevance review (20 judgments)</a></p>
		<p class="counts">Showing {shown} of {data.total} tickets</p>
		{#if data.error}
			<p class="error" role="alert">Board unavailable: {data.error}</p>
		{/if}
	</header>

	<div class="dossier-card panel-block">
		<TaskScopedProposalReviewPanel multimodal />
	</div>

	<section class="events dossier-card panel-block" aria-labelledby="existence-heading">
		<h2 id="existence-heading">Does it exist? (0-100)</h2>
		<p class="note">Share of the files, routes, code names and tests an open task mentions that exist now. It does not prove the task is done. Nothing is run or ticked for you.</p>
		<form method="POST" action="?/rescore" use:enhance={() => {
			rescoring = true;
			return async ({ update }) => {
				await update();
				rescoring = false;
			};
		}}>
			<button class="back-link" type="submit" disabled={rescoring}>{rescoring ? 'Scoring (about a minute)…' : 'Rescore'}</button>
		</form>
		{#if form?.rescore && form.rescore !== 'DONE'}<p class="error" role="alert">Rescore {form.rescore === 'ALREADY_RUNNING' ? 'is already running.' : 'failed.'}</p>{/if}
		{#if data.existence.status === 'MISSING'}
			<p class="empty">No scores yet. Press Rescore.</p>
		{:else}
			<p class="counts">
				{data.existence.counts.open} open: {data.existence.counts.VERIFY} check if done, {data.existence.counts.FINISH} finish,
				{data.existence.counts.BUILD} build, {data.existence.counts.WAITING} waiting, {data.existence.counts.NAME_ANCHORS} name no file or symbol.
				Scored {data.existence.generatedAt}.
			</p>
			<ul>
				{#each data.existence.items as item (`${item.source}:${item.line}`)}
					<li>
						<span class="badge">{item.score}</span> {item.band} · {item.change}:{item.line} · {item.text}
						{#if item.spec.length}
							<div class="note">WebGPU spec: {#each item.spec as link (link.url)}<a href={link.url} target="_blank" rel="noreferrer">{link.heading}</a>{' '}{/each}</div>
						{/if}
						<details>
							<summary>Next prompt</summary>
							<pre style="white-space: pre-wrap; overflow-wrap: anywhere;">{item.prompt}</pre>
						</details>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="events dossier-card panel-block" aria-labelledby="spec-heading">
		<h2 id="spec-heading">WebGPU spec alignment</h2>
		{#if data.loopReview}
			{@const review = data.loopReview}
			<article class="dossier-card">
				<h3>{review.task} · {review.rehearsal ? 'Scripted CPU rehearsal' : 'DSPy proposal for review'}</h3>
				<p>{review.advice}</p>
				{#if review.oakLabel}
					<p class="note">OAK proposal · {review.oakLabel} · <code>ATLASDOM:gpu</code></p>
				{/if}
				<p><strong>Suggested check</strong> {review.validation}</p>
				<p class="note">Named code found {review.exists}/100 · Citation membership 100/100 · {review.rounds} of 3 rounds</p>
				<p><code>{review.owner}</code> · <a href={review.url}>WebGPU section</a></p>
				<small>{review.generatedAt} · Replay checksum verified · Cache reuse disabled · Requires independent review</small>
			</article>
		{:else}
			<p class="note">No current recommendation with verified source and specification references.</p>
		{/if}
		<p class="note">Code members the TypeScript checker resolves to a WebGPU type, linked to the spec section that defines them. It shows use, not correctness or conformance.</p>
		{#if data.spec.status === 'MISSING'}
			<p class="empty">No report yet. From the repo root: node scripts/atlas/webgpu-code-spec-tuples-v1.mjs</p>
		{:else}
			<p class="counts">
				{data.spec.coverage.usedMembers} of {data.spec.coverage.specMembers} spec members used, in {data.spec.coverage.sectionsTouched} of {data.spec.coverage.sections} sections.
				{data.spec.coverage.tuples} uses in {data.spec.coverage.filesWithTuples} files ({data.spec.coverage.spansVerified} byte spans read back).
				{data.spec.coverage.untypedNameHits} untyped name matches not counted. Spec dated {data.spec.documentDate}; scanned {data.spec.generatedAt}.
			</p>
			<ul>
				{#each data.spec.sections as section (section.url)}
					<li>
						<span class="badge">{section.uses}</span> <a href={section.url} target="_blank" rel="noreferrer">{section.heading}</a>
						<details>
							<summary>Members and files</summary>
							<p class="note">{section.members.join(', ')}</p>
							<p class="note">{section.files.join(', ')}</p>
						</details>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="events dossier-card panel-block" aria-labelledby="quick-hit-heading">
		<h2 id="quick-hit-heading">Quick-Hit recommendations</h2>
		{#if data.previewStatus === 'MISSING'}
			<p class="empty">No Quick-Hit review preview is available.</p>
		{:else if data.previewStatus === 'INVALID'}
			<p class="error" role="alert">The Quick-Hit preview could not be validated.</p>
		{/if}
		{#each data.recommendations as recommendation (`${recommendation.sourceRef}:${recommendation.sourceLine}`)}
			<article class="card dossier-card">
				<h3>{recommendation.taskText}</h3>
				<p><code>{recommendation.sourceRef}:{recommendation.sourceLine}</code></p>
				{#if !recommendation.current}
					<p class="error">Source changed. Refresh this recommendation before review.</p>
				{:else}
					<p>Declared revision {recommendation.sourceRevision ?? 'Unresolved'}</p>
					{#if recommendation.ticketId}
						<a href={`?ticket=${encodeURIComponent(recommendation.ticketId)}#ticket-details`}>
							{recommendation.ticketStatus === 'VERIFIED_TICKET' ? 'View revision-verified ticket' : 'View matching ticket'}
						</a>
						{#if recommendation.ticketStatus === 'MATCHED_UNREVISIONED'}
							<p class="note">Ticket identity and source locator match, but its source revision is missing. Review only; provenance is unverified.</p>
						{/if}
					{:else if recommendation.identityStatus === 'UNRESOLVED'}
						<p>No verified task identity.</p>
					{:else if recommendation.ticketStatus === 'TICKET_LOOKUP_UNAVAILABLE'}
						<p>Ticket lookup is temporarily unavailable.</p>
					{:else}
						<p>No verified matching ticket.</p>
					{/if}
					<details>
						<summary>Acceptance gates and blockers</summary>
						<ul>
							{#each recommendation.acceptanceGates as gate}<li>{gate}</li>{/each}
							{#each recommendation.blockers as blocker}<li>{blocker}</li>{/each}
						</ul>
					</details>
				{/if}
			</article>
		{:else}
			{#if data.previewStatus === 'AVAILABLE'}<p class="empty">No eligible recommendations in this preview.</p>{/if}
		{/each}
	</section>

	{#if data.selected || data.selectionError}
		<section class="events dossier-card panel-block" id="ticket-details" aria-labelledby="ticket-heading">
			<h2 id="ticket-heading">Ticket details</h2>
			{#if data.selectionError}<p class="error" role="alert">{data.selectionError}</p>{/if}
			{#if data.selected}
				<h3>{data.selected.title}</h3>
				<p><code>{data.selected.taskId}</code> · {data.selected.status}</p>
				<p>Priority {data.selected.priority ?? 'Unspecified'} · Owner {data.selected.owner ?? 'Unassigned'}</p>
				<p>Source revision {data.selected.sourceRevision ?? 'Unresolved'}</p>
				<ul>{#each data.selected.sourceRefs as sourceRef}<li><code>{sourceRef}</code></li>{/each}</ul>
				<h4>Recorded block reasons</h4>
				<ul>
					{#each data.selected.dispatchBlockers as blocker}<li>{blocker}</li>
					{:else}<li>No block reasons in the recent ticket events.</li>{/each}
				</ul>
				<h4>Execution receipts</h4>
				<ul>
					{#each data.selected.receipts as receipt}
						<li><code>{receipt.receiptId}</code> · Run {receipt.runId} · {receipt.success ? 'Passed' : 'Failed'}</li>
					{:else}<li>No receipts in the recent ticket attempts.</li>{/each}
				</ul>
			{/if}
		</section>
	{/if}

	<section class="lanes" aria-label="Ticket lanes">
		{#each lanes as lane (lane.key)}
			<div class="lane dossier-card-dark">
				<h2 class="lane-title">{lane.title} <span class="badge">{lane.tasks.length}</span></h2>
				{#each lane.tasks as task (task.taskId)}
					<article class="card dossier-card" data-status={task.status}>
						<h3><a href={`?ticket=${encodeURIComponent(task.taskId)}#ticket-details`}>{task.featureLabel}</a></h3>
						<p class="meta">
							<code>{task.taskId}</code>
							<span class="status">{task.status}</span>
							<span>Priority {task.priority ?? 'Unspecified'}</span>
							<span>{task.assignee ?? 'Unassigned'}</span>
						</p>
						{#if task.sourceRefs.length > 0}
							<ul class="refs">
								{#each task.sourceRefs.slice(0, 3) as sourceRef (sourceRef)}
									<li><code>{sourceRef}</code></li>
								{/each}
								{#if task.sourceRefs.length > 3}
									<li>+{task.sourceRefs.length - 3} more</li>
								{/if}
							</ul>
						{/if}
						{#if task.validationCommand}
							<p class="cmd"><code>{task.validationCommand}</code></p>
						{/if}
						<p class="attempts">
							attempts {task.attemptCount ?? 0}, failures {task.failureCount ?? 0}
						</p>
					</article>
				{:else}
					<p class="empty empty-dark">No tickets.</p>
				{/each}
			</div>
		{/each}
	</section>

	{#if data.invalid.length > 0}
		<section class="invalid dossier-card panel-block">
			<h2>Rows failing schema ({data.invalid.length})</h2>
			<ul>
				{#each data.invalid as row (row.taskId)}
					<li><code>{row.taskId}</code>: {row.issues.join('; ')}</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="events dossier-card panel-block">
		<h2>Recent events</h2>
		<ul>
			{#each data.events as event (`${event.taskId}:${event.eventType}:${event.createdAt}`)}
				<li>
					<time>{event.createdAt}</time>
					<span>{event.eventType}</span>
					<code>{event.taskId}</code>
				</li>
			{:else}
				<li class="empty">No events.</li>
			{/each}
		</ul>
	</section>
</main>

<style>
	.card a, header a {
		color: var(--dossier-crimson, #67140F);
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
	.card code, #ticket-details code { overflow-wrap: anywhere; }
	.board-page {
		min-height: 100vh;
		padding: 20px;
		display: grid;
		gap: 18px;
		background: var(--dossier-bg-workspace, #ECE7DC);
		color: var(--dossier-text-main, #141312);
	}
	.board-header,
	.panel-block {
		padding: 16px 18px;
		display: grid;
		gap: 8px;
	}
	.header-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}
	.dossier-badge {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		padding: 3px 8px;
		border-radius: var(--dossier-radius-control, 6px);
		border: 1px solid var(--dossier-hairline-gold, rgba(201, 168, 106, 0.55));
		background: var(--dossier-bg-dark, #161412);
		color: var(--dossier-gold-light, #FFE59A);
	}
	h1, h2 {
		margin: 0;
		color: var(--dossier-text-main, #141312);
	}
	.note,
	.counts,
	.empty,
	.meta,
	.attempts {
		font-size: 0.85rem;
		color: var(--dossier-text-muted-aa, #6B6150);
	}
	.empty-dark {
		color: var(--dossier-text-light, #FAF4EC);
		opacity: 0.75;
	}
	.error {
		color: var(--dossier-crimson, #67140F);
		font-weight: 600;
	}
	.lanes {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px;
		align-items: start;
	}
	.lane {
		padding: 14px;
		display: grid;
		min-width: 0;
		gap: 10px;
	}
	.lane-title {
		color: var(--dossier-gold-light, #FFE59A);
		font-size: 1rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--dossier-border-dark, rgba(212, 175, 55, 0.35));
		padding-bottom: 8px;
	}
	.badge {
		font-size: 0.75rem;
		padding: 2px 8px;
		border-radius: var(--dossier-radius-control, 6px);
		border: 1px solid var(--dossier-border-dark, rgba(212, 175, 55, 0.35));
		background: rgba(201, 168, 106, 0.16);
		color: var(--dossier-gold-light, #FFE59A);
	}
	.card {
		min-width: 0;
		padding: 12px;
		display: grid;
		gap: 6px;
		color: var(--dossier-text-main, #141312);
	}
	.card[data-status='failed'] {
		border-color: var(--dossier-crimson, #67140F);
	}
	.status {
		padding: 1px 6px;
		border-radius: var(--dossier-radius-control, 6px);
		border: 1px solid var(--dossier-hairline-strong, #CDBFA9);
		background: var(--dossier-bg-card-alt, #FAF4EC);
		color: var(--dossier-mocha, #483D36);
		font-weight: 600;
		text-transform: uppercase;
		font-size: 0.72rem;
	}
	.card h3 {
		font-size: 0.95rem;
		margin: 0;
		overflow-wrap: anywhere;
	}
	.card p,
	.card li,
	.card a { overflow-wrap: anywhere; }
	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0;
		align-items: center;
	}
	.refs {
		margin: 0;
		padding-left: 16px;
		font-size: 0.8rem;
	}
	.cmd,
	.attempts {
		margin: 0;
		word-break: break-all;
	}
	.events ul,
	.invalid ul {
		padding-left: 16px;
		font-size: 0.85rem;
	}
	@media (max-width: 1100px) {
		.lanes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
	@media (max-width: 680px) {
		.lanes { grid-template-columns: minmax(0, 1fr); }
	}
</style>
