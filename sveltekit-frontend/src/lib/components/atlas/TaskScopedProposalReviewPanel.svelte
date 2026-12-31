<script lang="ts">
	import { z } from 'zod';
	import TaskboardMediaReview from './TaskboardMediaReview.svelte';

	let { multimodal = false }: { multimodal?: boolean } = $props();

	const RequestSchema = z.object({
		taskKey: z.string().trim().min(1).max(512),
		workspaceId: z.string().uuid(),
		repositoryId: z.string().trim().min(1).max(256),
		query: z.string().trim().min(1).max(2000),
	}).strict();

	const RetrievalHitSchema = z.object({
		id: z.string().min(1),
		sourceRef: z.string().min(1),
		sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
		startByte: z.number().int().nonnegative(),
		endByte: z.number().int().positive(),
		text: z.string(),
		spanChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
		score: z.number().finite(),
		rank: z.number().int().positive(),
		lanes: z.array(z.enum(['bm25', 'postgres_fts', 'bm42', 'eg2', 'ast_vec'])),
	}).refine((hit) => hit.endByte > hit.startByte, 'INVALID_EVIDENCE_BYTE_RANGE');

	const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
	const reviewEvidenceSchema = z.object({
		producerRevision: z.string().min(1),
		proposalId: digest,
		citations: z.array(z.object({
			id: z.string(), sourceRef: z.string(), sourceRevision: digest,
			startByte: z.number().int().nonnegative(), endByte: z.number().int().positive(),
			text: z.string(), spanChecksum: digest, spanSha256: digest,
		}).strict().refine((citation) => citation.endByte > citation.startByte)).max(10),
	}).strict();

	const ResponseSchema = z.object({
		schema: z.literal('atlas.admin-batch-error-fix-response.v1'),
		status: z.string(),
		blocker: z.string().nullable(),
		retrievalMode: z.string().optional(),
		eg2Binding: z.object({
			collectionName: z.string(),
			representationId: z.string(),
			representationRevision: z.number().int().positive(),
			projectionRevision: z.string(),
		}).nullable().optional(),
		taskId: z.string().optional(),
		workspaceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
		reviewEvidence: reviewEvidenceSchema.optional(),
		proposal: z.object({
			taskId: z.string().optional(),
			relativePath: z.string().optional(),
			errorSignature: z.string().optional(),
			recommendedFixActions: z.array(z.string()).optional(),
			laneAlignment: z.object({ lanePhase: z.string().optional() }).passthrough().optional(),
		}).passthrough().optional(),
		retrieval: z.object({
			hits: z.array(RetrievalHitSchema).max(10),
			qualifiedLanes: z.array(z.string()),
			degradedLanes: z.array(z.string()),
		}).strict().optional(),
		completionAllowed: z.literal(false),
		dispatchAuthorized: z.literal(false),
		canonicalAuthority: z.literal(false),
		writesPerformed: z.literal(false),
	}).passthrough();

	type ProposalResponse = z.infer<typeof ResponseSchema>;
	type TextSegment = { text: string; matched: boolean };

	let taskKey = $state('');
	let workspaceId = $state('');
	let repositoryId = $state('');
	let query = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let result = $state<ProposalResponse | null>(null);
	let resultQuery = $state('');
	let lane = $state<'recommendation' | 'image_observation' | 'temporal_observation'>('recommendation');
	let recommendationDecision = $state('');
	const choices = ['Useful', 'Wrong', 'Unsupported', 'Should have abstained'];
	const displayedHits = $derived(result?.retrieval?.hits.filter((hit) => !multimodal
		|| result?.reviewEvidence?.citations.some((citation) => citation.id === hit.id
			&& citation.sourceRef === hit.sourceRef && citation.sourceRevision === hit.sourceRevision
			&& citation.startByte === hit.startByte && citation.endByte === hit.endByte
			&& citation.text === hit.text && citation.spanChecksum === hit.spanChecksum)) ?? []);
	let activeController: AbortController | null = null;

	function highlightSegments(text: string, searchQuery: string): TextSegment[] {
		const terms = [...new Set(searchQuery.match(/[\p{L}\p{N}_-]+/gu) ?? [])]
			.sort((a, b) => b.length - a.length);
		if (!terms.length) return [{ text, matched: false }];

		const matches: Array<{ start: number; end: number }> = [];
		for (const term of terms) {
			const needle = term.toLocaleLowerCase();
			const haystack = text.toLocaleLowerCase();
			let from = 0;
			while (from < haystack.length) {
				const start = haystack.indexOf(needle, from);
				if (start < 0) break;
				matches.push({ start, end: start + term.length });
				from = start + Math.max(needle.length, 1);
			}
		}
		if (!matches.length) return [{ text, matched: false }];

		matches.sort((a, b) => a.start - b.start || b.end - a.end);
		const merged: Array<{ start: number; end: number }> = [];
		for (const match of matches) {
			const previous = merged.at(-1);
			if (previous && match.start <= previous.end) previous.end = Math.max(previous.end, match.end);
			else merged.push({ ...match });
		}

		const segments: TextSegment[] = [];
		let cursor = 0;
		for (const match of merged) {
			if (match.start > cursor) segments.push({ text: text.slice(cursor, match.start), matched: false });
			segments.push({ text: text.slice(match.start, match.end), matched: true });
			cursor = match.end;
		}
		if (cursor < text.length) segments.push({ text: text.slice(cursor), matched: false });
		return segments;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		result = null;
		recommendationDecision = '';
		const request = RequestSchema.safeParse({ taskKey, workspaceId, repositoryId, query });
		if (!request.success) {
			error = request.error.issues[0]?.message ?? 'Check the task and workspace fields.';
			return;
		}

		activeController?.abort();
		const controller = new AbortController();
		activeController = controller;
		busy = true;
		try {
			const response = await fetch('/api/admin/atlas/batch-error-fix', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(multimodal ? { ...request.data, synthesizeWithGemma4: false } : request.data),
				signal: controller.signal,
			});
			const body: unknown = await response.json();
			if (controller.signal.aborted || activeController !== controller) return;
			const parsed = ResponseSchema.safeParse(body);
			if (!parsed.success) {
				error = 'The server response did not match the proposal contract.';
				return;
			}
			result = parsed.data;
			resultQuery = request.data.query;
			if (!response.ok) error = result.blocker ?? `Request failed (${response.status}).`;
			else if (result.status !== 'PROPOSAL_ONLY') error = result.blocker ?? result.status;
		} catch (err) {
			if (err instanceof DOMException && err.name === 'AbortError') return;
			error = 'Could not reach the task proposal endpoint.';
		} finally {
			if (activeController === controller) {
				busy = false;
				activeController = null;
			}
		}
	}
</script>

<section class="task-review" aria-labelledby="task-review-title">
	<header>
		<div>
			<p class="eyebrow">TASK-SCOPED READ-ONLY REVIEW</p>
			<h2 id="task-review-title">Evidence and repair proposal</h2>
			<p>Enter a current OpenSpec task key and its workspace scope. The server checks admin access, task identity, source grants, current bytes, and ACE admission.</p>
		</div>
		<strong>PROPOSAL ONLY</strong>
	</header>

	{#if multimodal}
		<label>Review lane
			<select bind:value={lane}>
				<option value="recommendation">Recommendation</option>
				<option value="image_observation">Image observation</option>
				<option value="temporal_observation">Video event</option>
			</select>
		</label>
	{/if}
	{#if lane === 'recommendation'}
	<form onsubmit={submit} oninput={() => { if (multimodal) { activeController?.abort(); result = null; recommendationDecision = ''; } }}>
		<label>OpenSpec task key<input bind:value={taskKey} autocomplete="off" placeholder="change-id:TASK-01" required /></label>
		<label>Workspace ID<input bind:value={workspaceId} autocomplete="off" placeholder="UUID" required /></label>
		<label>Repository ID<input bind:value={repositoryId} autocomplete="off" placeholder="repo:root" required /></label>
		<label class="query">Search query<input bind:value={query} maxlength="2000" placeholder="What evidence should be retrieved for this task?" required /></label>
		<button type="submit" disabled={busy}>{busy ? 'Checking evidence…' : 'Review task evidence'}</button>
	</form>

	<p class="boundary">This read-only pass cannot dispatch ACP/A2A work, edit files, write stores, or complete a task. Missing admission, grants, or source bytes return a blocker.</p>
	{#if error}<p class="message" role="alert">{error}</p>{/if}

	{#if result}
		<section class="result" aria-label="Task proposal result">
			<div class="result-head">
				<h3>{result.status === 'PROPOSAL_ONLY' ? 'Qualified proposal' : 'Proposal blocked'}</h3>
				<span>{result.taskId ?? 'Task identity unavailable'}</span>
			</div>
			{#if result.workspaceRevision}<p>Workspace revision: <code>{result.workspaceRevision}</code></p>{/if}
			{#if result.proposal && (!multimodal || displayedHits.length)}
				<dl>
					{#if result.proposal.relativePath}<div><dt>Target</dt><dd><code>{result.proposal.relativePath}</code></dd></div>{/if}
					{#if result.proposal.errorSignature}<div><dt>Diagnostic</dt><dd>{result.proposal.errorSignature}</dd></div>{/if}
					{#if result.proposal.laneAlignment?.lanePhase}<div><dt>ACP/A2A phase</dt><dd>{result.proposal.laneAlignment.lanePhase}</dd></div>{/if}
				</dl>
				{#if result.proposal.recommendedFixActions?.length}
					<h4>Suggested actions</h4><ul>{#each result.proposal.recommendedFixActions as action (action)}<li>{action}</li>{/each}</ul>
				{/if}
			{/if}

			{#if result.eg2Binding}
				<div class="signals">
					<span>EG2 binding: {result.eg2Binding.representationId} (rev {result.eg2Binding.representationRevision})</span>
					<span>Projection: {result.eg2Binding.projectionRevision}</span>
				</div>
			{/if}
			{#if result.retrieval}
				<div class="signals"><span>Qualified lanes: {result.retrieval.qualifiedLanes.join(', ') || 'none'}</span><span>Degraded lanes: {result.retrieval.degradedLanes.join(', ') || 'none'}</span></div>
				{#if displayedHits.length}
					<h4>Source-verified search results</h4>
					{#each displayedHits as hit (hit.id)}
						<article class="evidence">
							<header><strong>#{hit.rank} · {hit.sourceRef}</strong><span>{hit.lanes.join(', ')}</span></header>
							<p>Chunk {hit.id} · Bytes {hit.startByte}–{hit.endByte} · score {hit.score.toFixed(5)}</p>
							<pre>{#each highlightSegments(hit.text, resultQuery) as segment, index (`${hit.id}:${index}`)}{#if segment.matched}<mark>{segment.text}</mark>{:else}{segment.text}{/if}{/each}</pre>
							<small>Source {hit.sourceRevision} · span {hit.spanChecksum}</small>
						</article>
					{/each}
				{:else}
					<p>No source-qualified search hits were returned.</p>
				{/if}
			{/if}
			{#if multimodal && result.status === 'PROPOSAL_ONLY'}
				{#if result.reviewEvidence && displayedHits.length}
					<p>Producer revision <code>{result.reviewEvidence.producerRevision}</code></p>
					<p>Proposal <code>{result.reviewEvidence.proposalId}</code></p>
					<div class="signals" role="group" aria-label="Recommendation decision">
						{#each choices as choice (choice)}
							<button type="button" aria-pressed={recommendationDecision === choice}
								onclick={() => (recommendationDecision = choice)}>{choice}</button>
						{/each}
					</div>
					<p role="status">{recommendationDecision ? `Unsaved recommendation draft · ${recommendationDecision}` : 'Ready for draft review'}</p>
				{:else}
					<p role="status">Review unavailable because no citation passed the exact source check.</p>
				{/if}
			{/if}
			<p class="authority">Dispatch: disabled · Completion: disabled · Canonical authority: false · Writes: none</p>
		</section>
	{/if}
	{:else}
		{#key lane}<TaskboardMediaReview {lane} />{/key}
	{/if}
</section>

<style>
	.task-review { display: grid; gap: 1rem; color: #e8e6dc; }
	.task-review > header, .result-head, .evidence > header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; }
	.task-review h2 { margin: 0.25rem 0; font-size: 1.2rem; }
	.task-review header p:last-child, .boundary { color: #aeb7c1; font-size: 0.82rem; line-height: 1.5; }
	.eyebrow { color: #b8aa78; font: 600 0.68rem ui-monospace, monospace; letter-spacing: 0.1em; }
	.task-review strong, .authority { color: #e5ce83; font: 600 0.68rem ui-monospace, monospace; }
	form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
	label { display: grid; gap: 0.35rem; color: #c5cbd2; font-size: 0.75rem; }
	input { width: 100%; box-sizing: border-box; padding: 0.65rem; color: #eef2f5; background: #111722; border: 1px solid #3b4552; border-radius: 4px; }
	input:focus-visible, button:focus-visible { outline: 2px solid #67c6db; outline-offset: 2px; }
	.query { grid-column: 1 / -1; }
	button { justify-self: start; padding: 0.6rem 0.9rem; color: #081116; background: #76c8d9; border: 0; border-radius: 4px; font-weight: 700; cursor: pointer; }
	button:disabled { opacity: 0.6; cursor: wait; }
	.boundary, .message { margin: 0; }
	.message { padding: 0.65rem; color: #ffd2bd; background: #391f1c; border-left: 3px solid #dd795b; }
	.result { display: grid; gap: 0.75rem; padding: 1rem; border: 1px solid #384554; background: #101720; }
	.result h3, .result h4 { margin: 0; }
	.result-head span, .signals, .result p, .result small { color: #aeb7c1; font-size: 0.75rem; }
	.result dl { display: grid; gap: 0.45rem; margin: 0; }
	.result dl div { display: grid; grid-template-columns: 7rem 1fr; gap: 0.5rem; }
	.result dt { color: #9ba7b4; font-size: 0.75rem; }
	.result dd { margin: 0; overflow-wrap: anywhere; }
	.result code, .evidence small { overflow-wrap: anywhere; }
	.signals { display: flex; flex-wrap: wrap; gap: 0.75rem; }
	.evidence { display: grid; gap: 0.5rem; padding: 0.75rem; border: 1px solid #303b47; }
	.evidence > header { color: #d8e1e8; font-size: 0.75rem; }
	.evidence p { margin: 0; }
	.evidence pre { max-height: 16rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; color: #e1e7ec; font: 0.75rem/1.5 ui-monospace, monospace; }
	.evidence mark { color: inherit; background: #514925; }
	.authority { margin: 0; }
	@media (max-width: 700px) { form { grid-template-columns: 1fr; } .query { grid-column: auto; } .task-review > header { flex-direction: column; } }
</style>
