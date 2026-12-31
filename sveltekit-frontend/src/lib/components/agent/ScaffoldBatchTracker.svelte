<script lang="ts">
	interface Batch { file: string; status: 'drafted' | 'truncated' | 'failed'; taskIds: string[]; seconds: number; inputSha256: string | null }

	let batches = $state<Batch[]>([]);
	let available = $state(true);
	let filter = $state('');

	const shown = $derived(
		batches.filter((b) => `${b.file} ${b.status} ${b.taskIds.join(' ')}`.toLowerCase().includes(filter.toLowerCase()))
	);
	const count = (status: Batch['status']) => batches.filter((b) => b.status === status).length;

	async function refresh() {
		const res = await fetch('/demos/agentic-errors/scaffold-batches');
		const body = res.ok ? await res.json() : { available: false, batches: [] };
		available = body.available;
		batches = body.batches;
	}

	$effect(() => {
		void refresh();
	});
</script>

<section class="mb-8 rounded-lg border border-black/20 bg-panel p-4">
	<div class="mb-2 flex flex-wrap items-center gap-3">
		<h2 class="text-lg font-bold">Scaffold batches (unreviewed drafts)</h2>
		<span class="text-sm text-black/60">{count('drafted')} drafted · {count('truncated')} truncated · {count('failed')} failed</span>
		<input class="ml-auto rounded border border-black/20 px-2 py-1 text-sm" placeholder="Task ID or change" aria-label="Filter batches" bind:value={filter} />
		<button type="button" class="btn-base" onclick={refresh}>Refresh</button>
	</div>
	{#if !available}
		<p class="text-sm text-black/60">No local batch receipts found.</p>
	{:else}
		<div class="max-h-64 overflow-auto">
			<table class="w-full text-left text-sm">
				<thead><tr><th>Batch file</th><th>Status</th><th>Task IDs</th><th>Seconds</th><th>Input SHA-256</th></tr></thead>
				<tbody>
					{#each shown as b (b.file)}
						<tr class="border-t border-black/10">
							<td class="font-mono">{b.file}</td>
							<td>{b.status}</td>
							<td>{b.taskIds.join(', ')}</td>
							<td>{b.seconds}</td>
							<td class="font-mono">{b.inputSha256?.slice(0, 12) ?? ''}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<style>
	/* Global table styles assume a dark surface; this panel is light. */
	th,
	td {
		color: #1f1b16;
		padding: 0.25rem 0.5rem;
		vertical-align: top;
	}
</style>
