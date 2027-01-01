<script lang="ts">
	// Fictional case only. The random draw and person scores must not be used on real cases.
	import { searchPoiLeadsV1 } from '$lib/investigation/poi-lead-search-v1.js';
	import { UNKNOWN_PERSON_V1 } from '$lib/investigation/poi-lead-draw-v1.js';

	const names: Record<string, string> = { fox: 'Professor Fox', wren: 'Captain Wren', moss: 'Doctor Moss', [UNKNOWN_PERSON_V1]: 'Someone else' };
	const clues = [
		{ checkId: 'Search the greenhouse', clue: 'Muddy glove, size matching Moss', poiId: 'moss', pIfInvolved: 0.8, pIfNotInvolved: 0.3 },
		{ checkId: 'Read the gate log', clue: 'Wren left before the lantern vanished', poiId: 'wren', pIfInvolved: 0.05, pIfNotInvolved: 0.7 },
		{ checkId: 'Question the gardener', clue: 'Someone in a tall hat near the shed', poiId: 'fox', pIfInvolved: 0.7, pIfNotInvolved: 0.25 },
		{ checkId: 'Open the locked drawer', clue: 'A sketch of the lantern in Fox’s hand', poiId: 'fox', pIfInvolved: 0.85, pIfNotInvolved: 0.1 }
	];

	let seed = $state(1);
	let found = $state<string[]>([]);

	const result = $derived(
		searchPoiLeadsV1({
			seed,
			candidates: [{ poiId: 'fox' }, { poiId: 'wren' }, { poiId: 'moss' }],
			findings: clues.filter((c) => found.includes(c.checkId)).map((c) => ({ evidenceId: c.checkId, poiId: c.poiId, pIfInvolved: c.pIfInvolved, pIfNotInvolved: c.pIfNotInvolved })),
			checks: clues.filter((c) => !found.includes(c.checkId)).map(({ checkId, poiId, pIfInvolved, pIfNotInvolved }) => ({ checkId, poiId, pIfInvolved, pIfNotInvolved })),
			trials: 200
		})
	);
	const next = $derived(result.nextChecks[0]?.checkId);
	const percent = (x: number) => `${Math.round(x * 100)}%`;

	function reset() {
		found = [];
		seed += 1;
	}
</script>

<main class="max-w-2xl mx-auto p-4 text-sm">
	<h1 class="text-lg font-semibold">Detective simulator: the missing lantern</h1>
	<p>Fictional case for practice. The scores are made-up game numbers, not a finding about anyone.</p>

	<h2 class="font-semibold mt-4">Clues found: {found.length} of {clues.length}</h2>
	<ul class="list-none p-0">
		{#each clues as item (item.checkId)}
			<li class="py-1">
				<button type="button" disabled={found.includes(item.checkId)} onclick={() => (found = [...found, item.checkId])}>{item.checkId}</button>
				{#if item.checkId === next}<strong>recommended next</strong>{/if}
				{#if found.includes(item.checkId)}<div>{item.clue}</div>{/if}
			</li>
		{/each}
	</ul>

	<h2 class="font-semibold mt-4">Current leads</h2>
	<ol data-testid="leads">
		{#each result.ranked as row (row.poiId)}
			<li>{names[row.poiId]}: {percent(row.posterior)} <span class="text-xs">(range {percent(row.interval[0])} to {percent(row.interval[1])})</span></li>
		{/each}
	</ol>
	<p data-testid="drawn">Random lead to follow: <strong>{names[result.drawn]}</strong></p>
	<button type="button" onclick={reset}>Reset simulation</button>
</main>
