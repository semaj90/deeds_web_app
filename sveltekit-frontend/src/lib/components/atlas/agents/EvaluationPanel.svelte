<script lang="ts">
	/**
	 * Read-only DSPy 3.5.0 Domain 10 retrieval evaluation configuration builder.
	 * Prepares a JSON proposal config for an authorized A2A evaluation task.
	 * Never executes Python, LLM calls, Qdrant queries, or canonical admissions.
	 */
	let {
		dspyVersion = '3.5.0',
		gepaVersion = '0.1.4',
		selectedDocUrl = null
	}: {
		dspyVersion?: string;
		gepaVersion?: string;
		selectedDocUrl?: string | null;
	} = $props();

	const METRICS = [
		{ id: 'answer_passage_match', label: 'answer_passage_match (passage hit)' },
		{ id: 'answer_exact_match', label: 'answer_exact_match (exact)' },
		{ id: 'SemanticF1', label: 'SemanticF1 (semantic)' },
		{ id: 'CompleteAndGrounded', label: 'CompleteAndGrounded (citation)' }
	] as const;

	const LANES = [
		{ id: 'eg2_turbo8', label: 'EG2 Turbo8 (dense)' },
		{ id: 'paradedb_bm25', label: 'ParadeDB BM25 (conjunction lexical)' },
		{ id: 'hybrid_rrf', label: 'Canonical hybrid RRF (k=60)' },
		{ id: 'tournament_all', label: 'All lanes comparison tournament' }
	] as const;

	const COHORT_SIZES = [5, 20, 50, 240] as const;

	let metric = $state<(typeof METRICS)[number]['id']>('answer_passage_match');
	let lane = $state<(typeof LANES)[number]['id']>('hybrid_rrf');
	let cohortSize = $state<(typeof COHORT_SIZES)[number]>(20);
	let exportStatus = $state('');

	const configPayload = $derived({
		schema: 'atlas.dspy-eval-config-proposal.v1',
		domain: 'Domain 10',
		runtime: { dspyVersion, gepaVersion, adapter: 'JSONAdapter', useNativeFunctionCalling: false },
		metric,
		retrievalLane: lane,
		cohortSize,
		referenceDocUrl: selectedDocUrl,
		admissionState: 'PROPOSAL_ONLY',
		canonicalAdmission: false,
		trainingEligible: false,
		executionMode: 'EXPLICIT_AUTHORIZED_REQUEST_ONLY'
	});

	function downloadConfig() {
		const blob = new Blob([JSON.stringify(configPayload, null, 2) + '\n'], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `dspy-${dspyVersion}-eval-${metric}-${cohortSize}.json`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		exportStatus = `Prepared proposal JSON for ${metric} (${cohortSize} queries). Not executed.`;
	}
</script>

<details class="p-3 border border-[#5c594c] bg-[#1c1b18]/70 text-xs text-[#d1cdb8] space-y-2 min-w-0 overflow-hidden" data-testid="dspy-evaluation-panel">
	<summary class="cursor-pointer font-bold text-[#d8b26a] break-words">
		Prepare retrieval evaluation · DSPy {dspyVersion} · Domain 10 · Proposal only
	</summary>
	<p class="text-[0.65rem] text-[#a39f90] leading-relaxed">
		Prepares a configuration file only. Does not execute Python, LLM calls, or <code>:8100</code> queries.
	</p>
	<div class="grid grid-cols-1 gap-2 min-w-0">
		<label class="grid gap-1 text-[0.65rem] min-w-0">
			<span class="uppercase font-bold text-[#a39f90]">Evaluation metric</span>
			<select bind:value={metric} class="w-full min-w-0 bg-[#23221c] border border-[#5c594c] px-2 py-1 text-[#efede4]">
				{#each METRICS as m (m.id)}
					<option value={m.id}>{m.label}</option>
				{/each}
			</select>
		</label>
		<label class="grid gap-1 text-[0.65rem] min-w-0">
			<span class="uppercase font-bold text-[#a39f90]">Retrieval lane</span>
			<select bind:value={lane} class="w-full min-w-0 bg-[#23221c] border border-[#5c594c] px-2 py-1 text-[#efede4]">
				{#each LANES as l (l.id)}
					<option value={l.id}>{l.label}</option>
				{/each}
			</select>
		</label>
		<label class="grid gap-1 text-[0.65rem] min-w-0">
			<span class="uppercase font-bold text-[#a39f90]">Query cohort size</span>
			<select bind:value={cohortSize} class="w-full min-w-0 bg-[#23221c] border border-[#5c594c] px-2 py-1 text-[#efede4]">
				{#each COHORT_SIZES as size (size)}
					<option value={size}>{size} queries</option>
				{/each}
			</select>
		</label>
	</div>
	<div class="flex flex-wrap items-center gap-2 pt-1 text-[0.62rem] font-mono">
		<span class="px-2 py-0.5 border border-[#5c594c] text-[#a39f90]">Canonical admission: Disabled</span>
		<span class="px-2 py-0.5 border border-[#5c594c] text-[#a39f90]">Training eligibility: Disabled</span>
		<button type="button" class="px-2.5 py-1 border border-[#d8b26a] text-[#d8b26a] hover:bg-[#2e2a1e]" onclick={downloadConfig}>
			Export proposal config (JSON)
		</button>
		{#if exportStatus}<span role="status" class="text-[#a8d394]">{exportStatus}</span>{/if}
	</div>
</details>
