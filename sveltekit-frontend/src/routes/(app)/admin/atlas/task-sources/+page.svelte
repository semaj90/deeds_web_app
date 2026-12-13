<script lang="ts">
	import * as Bits from 'bits-ui';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let activeTab = $state('tasks');
	let tabsReady = $state(false);
	let selectedSourceRefs = $state<string[]>([]);
	let selectionNotice = $state('');
	const MAX_PREFILL_SOURCES = 20;
	onMount(() => { tabsReady = true; });
	const pages = $derived(Math.max(1, Math.ceil(data.total / data.pageSize)));
	const selectedRows = $derived(data.rows.filter((row) => selectedSourceRefs.includes(row.sourceRef)));
	const allCurrentPageSelected = $derived(data.rows.length > 0 && data.rows.every((row) => selectedSourceRefs.includes(row.sourceRef)));
	const previousHref = $derived(`?${new URLSearchParams({ q: data.query, identity: data.identity, page: String(Math.max(1, data.page - 1)) })}`);
	const nextHref = $derived(`?${new URLSearchParams({ q: data.query, identity: data.identity, page: String(Math.min(pages, data.page + 1)) })}`);

	function toggleSource(sourceRef: string, checked: boolean) {
		if (!checked) {
			selectedSourceRefs = selectedSourceRefs.filter((selected) => selected !== sourceRef);
			selectionNotice = '';
			return;
		}
		if (selectedSourceRefs.length >= MAX_PREFILL_SOURCES) {
			selectionNotice = `Batch preview is limited to ${MAX_PREFILL_SOURCES} sources.`;
			return;
		}
		selectedSourceRefs = [...new Set([...selectedSourceRefs, sourceRef])];
		selectionNotice = '';
	}

	function toggleCurrentPage(checked: boolean) {
		const currentRefs = new Set<string>(data.rows.map((row) => row.sourceRef));
		const currentRefsList: string[] = Array.from(currentRefs);
		selectedSourceRefs = checked
			? [...new Set([...selectedSourceRefs, ...currentRefsList.slice(0, MAX_PREFILL_SOURCES)])].slice(0, MAX_PREFILL_SOURCES)
			: selectedSourceRefs.filter((sourceRef) => !currentRefs.has(sourceRef));
		selectionNotice = checked && currentRefs.size > MAX_PREFILL_SOURCES
			? `Selected the first ${MAX_PREFILL_SOURCES} sources on this page; batch preview is bounded.`
			: '';
	}

	function downloadPrefillDescriptor() {
		if (!data.snapshot || selectedRows.length === 0) return;
		const descriptor = {
			schema: 'atlas.task-source-batch-prefill-descriptor.v1',
			mode: 'PREVIEW_ONLY',
			dispatchable: false,
			canonicalAuthority: false,
			snapshot: {
				id: data.snapshot.id,
				workspaceRevision: data.snapshot.workspaceRevision,
				inputChecksum: data.snapshot.inputChecksum,
				currentness: data.snapshot.currentness,
				sourceRevision: data.snapshot.sourceRevision,
			},
			sources: selectedRows.map((row) => ({
				sourceRef: row.sourceRef,
				sourceLine: row.sourceLine,
				taskHash: row.taskHash,
				identityStatus: row.identityStatus,
				canonicalTaskKeyCandidate: row.canonicalTaskKeyCandidate,
				reviewRequired: true,
			})),
			modelRouting: 'NOT_INVOKED',
			createdAt: new Date().toISOString(),
		};
		const blob = new Blob([JSON.stringify(descriptor, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `atlas-task-prefill-preview-${data.snapshot.id}.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	}

	function downloadBatchDagPrefill() {
		if (!data.snapshot || selectedRows.length === 0) return;
		const prefillPayload = {
			schema: 'atlas.task-source-batch-recommendations-dag-prefill.v1',
			targetModel: 'gemma4-legal-iq4xs-direct.gguf',
			mode: 'CONTROL_PLANE_DAG_PREFILL_ONLY',
			canonicalAuthority: false,
			databaseWrites: false,
			snapshot: {
				id: data.snapshot.id,
				workspaceRevision: data.snapshot.workspaceRevision,
				inputChecksum: data.snapshot.inputChecksum,
				currentness: data.snapshot.currentness,
				sourceRevision: data.snapshot.sourceRevision,
			},
			tasks: selectedRows.map((row) => ({
				sourceRef: row.sourceRef,
				changeId: row.changeId,
				sourceLine: row.sourceLine,
				taskHash: row.taskHash,
				taskText: row.taskText,
				identityStatus: row.identityStatus,
				candidateKey: row.canonicalTaskKeyCandidate,
				dagPlan: {
					action: 'INVESTIGATE_AND_PREFILL',
					dependencies: [],
					contextLimitTokens: 2000,
				},
			})),
			generatedAt: new Date().toISOString(),
		};
		const blob = new Blob([JSON.stringify(prefillPayload, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `atlas-batch-dag-prefill-${data.snapshot.id}.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	}
</script>

<svelte:head>
	<title>OpenSpec Task Sources // Parent Atlas</title>
	<meta name="description" content="Read-only, revision-qualified source index for open OpenSpec task lines." />
</svelte:head>

<main class="min-h-screen bg-[var(--dossier-bg-workspace,#ECE7DC)] px-4 py-6 text-[var(--dossier-text-main,#141312)] md:px-8">
	<div class="mx-auto max-w-7xl space-y-5">
		<header class="dossier-card relative flex flex-wrap items-start justify-between gap-4 p-5">
			<div class="dossier-arcana-inner"></div>
			<span class="dossier-star dossier-star-tl" aria-hidden="true">✦</span>
			<span class="dossier-star dossier-star-tr" aria-hidden="true">✦</span>
			<div>
				<p class="text-xs font-bold uppercase tracking-[0.22em] text-[var(--dossier-crimson,#67140F)]">Parent Atlas · Lex AI Dossier</p>
				<h1 class="mt-2 text-2xl font-bold">OpenSpec task source index</h1>
				<p class="mt-1 max-w-3xl text-sm text-[var(--dossier-text-muted-aa,#6B6150)]">Searchable source locators, not an executable Kanban queue. Task files remain authoritative; identity candidates are not promoted.</p>
			</div>
			<a href="/admin/atlas" class="rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card-alt,#FAF4EC)] px-3 py-2 text-xs font-bold uppercase tracking-wider text-[var(--dossier-crimson,#67140F)] hover:border-[var(--dossier-gold,#C9A86A)]">Back to Atlas Studio</a>
		</header>

		{#if data.snapshot}
			<section class="grid gap-3 md:grid-cols-3" aria-label="Source index snapshot">
				<div class="dossier-card p-4">
					<p class="text-xs uppercase text-[var(--dossier-text-muted-aa,#6B6150)]">Indexed open source lines</p>
					<p class="mt-2 text-2xl font-bold">{data.snapshot.indexedRows.toLocaleString()}</p>
				</div>
				<div class="dossier-card p-4">
					<p class="text-xs uppercase text-[var(--dossier-text-muted-aa,#6B6150)]">Current result set</p>
					<p class="mt-2 text-2xl font-bold">{data.total.toLocaleString()}</p>
				</div>
				<div class="dossier-card p-4">
					<p class="text-xs uppercase text-[var(--dossier-text-muted-aa,#6B6150)]">Snapshot</p>
					<p class="mt-2 break-all font-mono text-xs">{data.snapshot.id}</p>
				</div>
			</section>
			<p class="rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-gold,rgba(201,168,106,0.55))] bg-[var(--dossier-bg-dark,#161412)] p-3 text-xs text-[var(--dossier-gold-light,#FFE59A)]" role="status">
				Snapshot freshness is not verified against the current workspace, and per-source revisions are not recorded. Treat these rows and exported prefill descriptors as historical, advisory source locators only; refresh and verify the index before relying on them.
			</p>

			<Bits.Tabs.Root bind:value={activeTab} class="space-y-3">
				<Bits.Tabs.List class="flex gap-2 border-b border-[var(--dossier-hairline-strong,#CDBFA9)]" aria-label="Task source views">
					<Bits.Tabs.Trigger value="tasks" disabled={!tabsReady} class="border-b-2 border-[var(--dossier-crimson,#67140F)] px-3 py-2 text-xs font-bold uppercase tracking-wider text-[var(--dossier-text-main,#141312)]">Open task sources</Bits.Tabs.Trigger>
					<Bits.Tabs.Trigger value="snapshot" disabled={!tabsReady} class="px-3 py-2 text-xs font-bold uppercase tracking-wider text-[var(--dossier-text-muted-aa,#6B6150)]">Snapshot details</Bits.Tabs.Trigger>
				</Bits.Tabs.List>
				<Bits.Tabs.Content value="tasks" class="space-y-4">
					<form method="GET" class="dossier-card flex flex-wrap items-end gap-3 p-4">
						<label class="grid min-w-[16rem] flex-1 gap-1 text-xs uppercase text-[var(--dossier-text-muted-aa,#6B6150)]">Search task text or source ref
							<input name="q" value={data.query} maxlength="120" class="min-h-10 rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card,#FAF6F0)] px-3 text-sm text-[var(--dossier-text-main,#141312)] outline-none focus:border-[var(--dossier-gold,#C9A86A)]" />
						</label>
						<label class="grid gap-1 text-xs uppercase text-[var(--dossier-text-muted-aa,#6B6150)]">Identity status
							<select name="identity" value={data.identity} class="min-h-10 rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card,#FAF6F0)] px-3 text-sm text-[var(--dossier-text-main,#141312)]">
								<option value="ALL">All</option><option value="DECLARED_ID">Declared</option><option value="DERIVED_ID">Derived</option><option value="AMBIGUOUS">Ambiguous</option>
							</select>
						</label>
						<button class="min-h-10 rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-border-dark,rgba(212,175,55,0.35))] bg-[var(--dossier-bg-dark,#161412)] px-4 text-xs font-bold uppercase text-[var(--dossier-gold-light,#FFE59A)] hover:opacity-90">Search</button>
					</form>
					<section class="dossier-card-dark flex flex-wrap items-center justify-between gap-3 p-4 text-[var(--dossier-text-light,#FAF4EC)]" aria-label="Batch DAG prefill preview">
						<div>
						<p class="text-sm font-semibold text-[var(--dossier-gold-light,#FFE59A)]">Batch DAG prefill preview</p>
						<p class="mt-1 max-w-3xl text-xs opacity-80">Select source locators and export a snapshot-bound descriptor. Freshness is unverified. This does not call a model, LangExtract, or LangGraph, execute a DAG, promote task identities, or write to the database.</p>
							<p class="mt-1 text-xs text-[var(--dossier-gold,#C9A86A)]">{selectedRows.length} selected on this page · maximum {MAX_PREFILL_SOURCES} per preview</p>
							{#if selectionNotice}<p class="mt-1 text-xs text-amber-300" role="status">{selectionNotice}</p>{/if}
						</div>
						<div class="flex flex-wrap gap-2">
							<button type="button" onclick={downloadPrefillDescriptor} disabled={!selectedRows.length || !data.snapshot} class="min-h-10 rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-border-dark,rgba(212,175,55,0.35))] px-4 text-xs font-bold uppercase text-[var(--dossier-text-light,#FAF4EC)] enabled:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">Export preview JSON</button>
							<button type="button" onclick={downloadBatchDagPrefill} disabled={!selectedRows.length || !data.snapshot} class="min-h-10 rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-gold,#C9A86A)] bg-[rgba(201,168,106,0.18)] px-4 text-xs font-bold uppercase text-[var(--dossier-gold-light,#FFE59A)] enabled:hover:bg-[rgba(201,168,106,0.28)] disabled:cursor-not-allowed disabled:opacity-50">Batch recommendations DAG prefill</button>
						</div>
					</section>

					<div class="dossier-card overflow-x-auto">
						<table class="w-full min-w-[60rem] border-collapse text-left text-sm">
							<thead class="bg-[var(--dossier-bg-card-alt,#FAF4EC)] text-xs uppercase tracking-wider text-[var(--dossier-text-muted-aa,#6B6150)]"><tr><th scope="col" class="p-3"><input aria-label="Select all task sources on this page" type="checkbox" checked={allCurrentPageSelected} onchange={(event) => toggleCurrentPage((event.currentTarget as HTMLInputElement).checked)} /></th><th scope="col" class="p-3">Source ref</th><th scope="col" class="p-3">Task</th><th scope="col" class="p-3">Identity</th><th scope="col" class="p-3">Candidate key (advisory)</th></tr></thead>
							<tbody>
								{#each data.rows as row (row.sourceRef)}
									<tr class="border-t border-[var(--dossier-hairline,#E2D7C9)] align-top hover:bg-[var(--dossier-bg-card-alt,#FAF4EC)]"><td class="p-3"><input aria-label={`Select ${row.sourceRef}`} type="checkbox" checked={selectedSourceRefs.includes(row.sourceRef)} onchange={(event) => toggleSource(row.sourceRef, (event.currentTarget as HTMLInputElement).checked)} /></td><td class="p-3 font-mono text-xs text-[var(--dossier-crimson,#67140F)]">{row.sourceRef}</td><td class="max-w-3xl whitespace-pre-wrap p-3">{row.taskText}</td><td class="p-3"><span class="rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card-alt,#FAF4EC)] px-2 py-1 text-[0.65rem] font-bold text-[var(--dossier-mocha,#483D36)]">{row.identityStatus}</span></td><td class="p-3 font-mono text-[0.68rem] text-[var(--dossier-text-muted-aa,#6B6150)]">{row.canonicalTaskKeyCandidate ?? '—'}</td></tr>
								{:else}
									<tr><td colspan="5" class="p-8 text-center text-[var(--dossier-text-muted-aa,#6B6150)]">No matching task source lines.</td></tr>
								{/each}
							</tbody>
						</table>
					</div>
					<div class="flex items-center justify-between text-xs text-[var(--dossier-text-muted-aa,#6B6150)]">
						<span>Page {data.page} of {pages} · {data.pageSize} rows per page</span>
						<div class="flex gap-2"><a aria-disabled={data.page <= 1} href={previousHref} class="rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card,#FAF6F0)] px-3 py-2 hover:border-[var(--dossier-gold,#C9A86A)]">Previous</a><a aria-disabled={data.page >= pages} href={nextHref} class="rounded-[var(--dossier-radius-control,6px)] border border-[var(--dossier-hairline-strong,#CDBFA9)] bg-[var(--dossier-bg-card,#FAF6F0)] px-3 py-2 hover:border-[var(--dossier-gold,#C9A86A)]">Next</a></div>
					</div>
				</Bits.Tabs.Content>
				<Bits.Tabs.Content value="snapshot" class="dossier-card grid gap-3 p-4 text-xs md:grid-cols-2">
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Workspace snapshot:</span><br /><code class="break-all">{data.snapshot.workspaceRevision}</code></p>
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Input census checksum:</span><br /><code class="break-all">{data.snapshot.inputChecksum}</code></p>
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Captured:</span><br />{data.snapshot.createdAt}</p>
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Currentness:</span><br />{data.snapshot.currentness}</p>
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Per-source revision:</span><br />{data.snapshot.sourceRevision}</p>
					<p><span class="text-[var(--dossier-text-muted-aa,#6B6150)]">Authority:</span><br />Repository task source lines; source revision intentionally deferred.</p>
				</Bits.Tabs.Content>
			</Bits.Tabs.Root>
		{:else}
			<section class="dossier-card p-8 text-center">
				<h2 class="font-bold">No task-source snapshot is indexed</h2>
				<p class="mt-2 text-sm text-[var(--dossier-text-muted-aa,#6B6150)]">Run the governed source-index refresh before using this view.</p>
			</section>
		{/if}
	</div>
</main>
