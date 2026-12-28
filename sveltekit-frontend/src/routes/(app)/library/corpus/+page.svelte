<script lang="ts">
	import type { PageData } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';
	import IngestionProgress from '$lib/components/legal/IngestionProgress.svelte';
	import { notificationStore } from '$lib/stores/notifications.svelte';

	let { data }: { data: PageData } = $props();

	type Source = (typeof data.sources)[number];

	let filter = $state<'all' | 'complete' | 'in_progress' | 'failed' | 'not_started'>('all');
	let searchQ = $state('');
	let bulkRunning = $state(false);
	let bulkMessage = $state<string | null>(null);
	let perStateRunning = $state(new Set<string>());

	// Upload modal state
	let uploadModal = $state<{ stateCode: string; stateName: string } | null>(null);
	let uploadFile = $state<File | null>(null);
	let uploadRunning = $state(false);
	let uploadJobId = $state<string | null>(null);
	let uploadDocumentId = $state<string | null>(null);
	let uploadError = $state<string | null>(null);
	let fileInputEl = $state<HTMLInputElement | null>(null);

	function openUpload(src: Source) {
		uploadModal = { stateCode: src.stateCode, stateName: src.stateName };
		uploadFile = null;
		uploadRunning = false;
		uploadJobId = null;
		uploadDocumentId = null;
		uploadError = null;
	}

	function closeUpload() {
		if (uploadRunning) return;
		uploadModal = null;
	}

	function onFileChange(e: Event) {
		const input = e.target as HTMLInputElement;
		uploadFile = input.files?.[0] ?? null;
	}

	async function submitUpload() {
		if (!uploadModal || !uploadFile) return;
		uploadRunning = true;
		uploadError = null;
		try {
			const { uploadLibraryFileV1 } = await import('$lib/library/library-upload-client-v1.js');
			const res = await uploadLibraryFileV1(uploadFile, {
				title: `${uploadModal.stateName} Constitution`, corpusType: 'constitution', jurisdiction: uploadModal.stateCode,
			}, AbortSignal.timeout(120_000));
			const d = await res.json();
			if (!res.ok) {
				uploadError = d.error ?? 'Upload failed';
				uploadRunning = false;
				return;
			}
			if (d.documentId && d.alreadyExists && !d.jobId) {
				location.href = `/library/${d.documentId}`;
				return;
			}
			uploadJobId = d.jobId;
			uploadDocumentId = d.documentId;
		} catch (err) {
			uploadError = String(err);
			uploadRunning = false;
		}
	}

	function onUploadComplete() {
		uploadRunning = false;
		// Give user time to read the success state then close
		setTimeout(() => { uploadModal = null; }, 2000);
	}

	const filtered = $derived.by(() => {
		let list = data.sources;
		if (filter !== 'all') {
			list = list.filter((s) => {
				if (filter === 'complete') return s.processingStatus === 'complete';
				if (filter === 'failed') return s.processingStatus === 'failed';
				if (filter === 'not_started') return s.processingStatus === 'not_started';
				if (filter === 'in_progress')
					return !['complete', 'failed', 'not_started'].includes(s.processingStatus ?? '');
				return true;
			});
		}
		if (searchQ.trim()) {
			const q = searchQ.toLowerCase();
			list = list.filter(
				(s) => s.stateName.toLowerCase().includes(q) || s.stateCode.includes(q)
			);
		}
		return list;
	});

	function formatDate(iso: string | null) {
		if (!iso) return null;
		return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	}

	async function ingestState(src: Source) {
		perStateRunning = new Set([...perStateRunning, src.stateCode]);
		try {
			const res = await fetch('/api/library/corpus/constitutions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ stateCode: src.stateCode }),
				signal: AbortSignal.timeout(120_000)
			});
			if (!res.ok) {
				const d = await res.json();
				notificationStore.add({ type: 'error', title: `Failed to start ${src.stateName}`, message: d.error ?? res.statusText });
			}
		} finally {
			perStateRunning = new Set([...perStateRunning].filter((c) => c !== src.stateCode));
		}
	}

	async function ingestAll() {
		if (!confirm('Start ingestion for all 50 states? This will run sequentially in the background and may take several hours.')) return;
		bulkRunning = true;
		bulkMessage = null;
		try {
			const res = await fetch('/api/library/corpus/constitutions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ all: true }),
				signal: AbortSignal.timeout(120_000)
			});
			const d = await res.json();
			bulkMessage = res.ok
				? `Started ingestion for ${d.count} states. Running in background.`
				: `Error: ${d.error}`;
		} finally {
			bulkRunning = false;
		}
	}
</script>

<svelte:head><title>State Constitution Corpus — Legal Library</title></svelte:head>

<div class="co-page">
	<!-- Slim dark YoRHa hero band -->
	<header class="co-hero">
		<div class="co-hero-brand">
			<div class="co-hero-emblem" aria-hidden="true">
				<Icon name="yorha-law-book" size={22} />
			</div>
			<div>
				<p class="co-hero-kicker">LEGAL LIBRARY · CONSTITUTIONAL REGISTRY</p>
				<h1 class="co-h1">50-State Constitution Corpus</h1>
				<p class="co-subtitle">
					Official state legislature sources · LII discovery layer · Qdrant + pgvector mirrored
				</p>
			</div>
		</div>
		<button
			type="button"
			onclick={ingestAll}
			disabled={bulkRunning}
			class="co-ingest-btn"
		>
			{#if bulkRunning}
				<span class="co-pulse">Running…</span>
			{:else}
				Ingest All States
			{/if}
		</button>
	</header>

	<div class="co-body">
		{#if bulkMessage}
			<div class="co-bulk-msg">{bulkMessage}</div>
		{/if}

		<!-- Stats bar -->
		<div class="co-stats-grid">
			{#each [
				{ label: 'Total States', value: data.stats.total, cls: 'co-stat-default' },
				{ label: 'Complete', value: data.stats.complete, cls: 'co-stat-green' },
				{ label: 'In Progress', value: data.stats.inProgress, cls: 'co-stat-blue' },
				{ label: 'Failed', value: data.stats.failed, cls: 'co-stat-red' },
				{ label: 'Not Started', value: data.stats.notStarted, cls: 'co-stat-muted' },
			] as stat}
				<div class="co-stat-card">
					<div class="co-stat-value {stat.cls}">{stat.value}</div>
					<div class="co-stat-label">{stat.label}</div>
				</div>
			{/each}
		</div>

		<!-- Filter + Search -->
		<div class="co-filter-bar">
			<input
				bind:value={searchQ}
				type="search"
				placeholder="Search states…"
				aria-label="Search states"
				class="co-search-input"
			/>
			<div class="co-filter-tabs" role="tablist" aria-label="Ingestion status filter">
				{#each [
					{ key: 'all', label: 'All' },
					{ key: 'complete', label: 'Complete' },
					{ key: 'in_progress', label: 'Running' },
					{ key: 'failed', label: 'Failed' },
					{ key: 'not_started', label: 'Pending' },
				] as tab}
					<button
						type="button"
						role="tab"
						aria-selected={filter === tab.key}
						onclick={() => (filter = tab.key as typeof filter)}
						class="co-filter-btn"
						class:active={filter === tab.key}
					>
						{tab.label}
					</button>
				{/each}
			</div>
			<span class="co-filter-count">{filtered.length} states</span>
		</div>

		<!-- State list -->
		<div class="co-state-list">
			{#each filtered as src (src.stateCode)}
				<div class="co-state-row">
					<!-- State badge -->
					<div class="co-state-badge">
						<span class="co-state-code">{src.stateCode}</span>
					</div>

					<!-- Name + metadata -->
					<div class="co-state-info">
						<div class="co-state-name-row">
							<span class="co-state-name">{src.stateName}</span>
							{#if src.isOfficial}
								<span class="co-tag co-tag-official">official</span>
							{:else}
								<span class="co-tag co-tag-scraped">scraped</span>
							{/if}
							<span class="co-confidence-dot co-confidence-{src.sourceConfidence}" title="Source confidence: {src.sourceConfidence}"></span>
							<span class="co-format-tag">{src.format.toUpperCase()}</span>
						</div>
						<div class="co-state-meta">
							{#if src.wordCount}
								<span>{src.wordCount.toLocaleString()} words</span>
							{/if}
							{#if src.nodeCount}
								<span>{src.nodeCount} nodes</span>
							{/if}
							{#if src.chunkCount}
								<span>{src.chunkCount} chunks</span>
							{/if}
							{#if src.lastFetchedAt}
								<span>Fetched {formatDate(src.lastFetchedAt)}</span>
							{/if}
							{#if src.notes}
								<span class="co-state-warning" title={src.notes}>{src.notes}</span>
							{/if}
						</div>

						{#if src.stage && src.processingStatus !== 'complete' && src.processingStatus !== 'failed'}
							<div class="co-progress-row">
								<div class="co-progress-track">
									<div
										class="co-progress-fill"
										style:width="{src.progress}%"
									></div>
								</div>
								<span class="co-progress-label">{src.stage} {src.progress}%</span>
							</div>
						{/if}

						{#if src.errorText && src.processingStatus === 'failed'}
							<p class="co-error-text" title={src.errorText}>{src.errorText}</p>
						{/if}
					</div>

					<!-- Status badge -->
					<div class="co-status-badge-wrap">
						<span class="co-status-badge co-status-{src.processingStatus ?? 'pending'}">
							{src.processingStatus ?? 'pending'}
						</span>
					</div>

					<!-- Actions -->
					<div class="co-actions">
						{#if src.documentId}
							<a href="/library/{src.documentId}" class="co-action-btn">View</a>
						{/if}
						<button
							type="button"
							onclick={() => ingestState(src)}
							disabled={perStateRunning.has(src.stateCode)}
							class="co-action-btn"
							title={src.processingStatus === 'complete' ? 'Re-fetch (checks hash, skips if unchanged)' : 'Start ingestion'}
						>
							{#if perStateRunning.has(src.stateCode)}
								<span class="co-pulse">…</span>
							{:else if src.processingStatus === 'complete'}
								Refresh
							{:else}
								Ingest
							{/if}
						</button>
						<button
							type="button"
							onclick={() => openUpload(src)}
							class="co-action-btn co-upload-btn"
							title="Upload a local PDF for {src.stateName}"
						>
							Upload PDF
						</button>
						<a
							href={src.sourceUrl ?? src.discoveryUrl}
							target="_blank"
							rel="noopener noreferrer"
							class="co-external-link"
							title="View official source"
							aria-label="Open source for {src.stateName}"
						>
							↗
						</a>
					</div>
				</div>
			{/each}
		</div>
	</div>
</div>

<!-- Upload PDF modal -->
{#if uploadModal}
	<div class="co-modal-backdrop" onclick={(e) => { if (e.target === e.currentTarget) closeUpload(); }} role="presentation">
		<div class="co-modal" role="dialog" aria-modal="true" aria-label="Upload PDF for {uploadModal.stateName}" tabindex="-1">
			<div class="co-modal-header">
				<h2 class="co-modal-title">Upload PDF — {uploadModal.stateName}</h2>
				<button type="button" onclick={closeUpload} class="co-modal-close" disabled={uploadRunning} aria-label="Close">
					×
				</button>
			</div>

			{#if uploadJobId}
				<!-- Ingestion in progress -->
				<IngestionProgress jobId={uploadJobId} onComplete={onUploadComplete} />
				{#if uploadDocumentId}
					<div class="co-modal-actions" style="margin-top:1rem">
						<a href="/library/{uploadDocumentId}" class="co-action-btn">View Document</a>
					</div>
				{/if}
			{:else}
				<!-- File picker + submit -->
				<div class="co-modal-body">
					<p class="co-modal-hint">
						Select the <strong>{uploadModal.stateName} Constitution</strong> PDF from your local files.
						The document will be extracted, chunked (512 token windows), embedded (768-dim), and indexed in Qdrant + pgvector.
					</p>
					<label class="co-file-label">
						<input
							bind:this={fileInputEl}
							type="file"
							accept=".pdf,application/pdf"
							onchange={onFileChange}
							class="co-file-input"
						/>
						<div class="co-file-drop">
							<Icon name="yorha-evidence" size={18} />
							{#if uploadFile}
								<span class="co-file-name">{uploadFile.name}</span>
								<span class="co-file-size">({(uploadFile.size / 1_048_576).toFixed(1)} MB)</span>
							{:else}
								<span class="co-file-placeholder">Click to select PDF…</span>
							{/if}
						</div>
					</label>

					{#if uploadError}
						<p class="co-upload-error">{uploadError}</p>
					{/if}
				</div>
				<div class="co-modal-actions">
					<button type="button" onclick={closeUpload} class="co-action-btn" disabled={uploadRunning}>Cancel</button>
					<button
						type="button"
						onclick={submitUpload}
						class="co-modal-submit"
						disabled={!uploadFile || uploadRunning}
					>
						{#if uploadRunning}<span class="co-pulse">Uploading…</span>{:else}Upload &amp; Ingest{/if}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* ── Workspace shell ── */
	.co-page {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-width: 0;
		max-width: 100%;
		overflow-x: clip;
		box-sizing: border-box;
		background: #ECE7DC;
		color: #141312;
		margin: -2.5rem;
		padding: 0 0 2.5rem;
		font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
	}

	/* ── Slim dark YoRHa hero (crisp #FAF8F3 ink over #1A1917) ── */
	.co-hero {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 0.95rem 2rem;
		background: #1A1917;
		border-bottom: 1px solid #1A1917;
		box-shadow: inset 0 -2px 0 #C9A86A;
		color: #FAF8F3;
	}
	.co-hero-brand {
		display: flex;
		align-items: center;
		gap: 0.8rem;
		min-width: 0;
	}
	.co-hero-emblem {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		border: 1px solid rgba(201, 168, 106, 0.55);
		border-radius: 2px;
		background: #25221F;
		color: #C9A86A;
	}
	.co-hero-kicker {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.16em;
		color: #C9A86A;
	}
	.co-page .co-hero .co-h1 {
		margin: 0.1rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.45rem;
		font-weight: 700;
		line-height: 1.2;
		color: #FAF8F3;
	}
	.co-page .co-hero .co-subtitle {
		margin: 0.2rem 0 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		color: #D6CFC0;
	}

	.co-ingest-btn {
		padding: 0.5rem 0.95rem;
		border-radius: 2px;
		border: 1px solid #C9A86A;
		background: #C9A86A;
		color: #1A1917;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		cursor: pointer;
		box-shadow: none;
		flex-shrink: 0;
	}
	.co-ingest-btn:hover {
		background: #D8BB80;
	}
	.co-ingest-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.co-pulse {
		animation: co-pulse 1.5s ease-in-out infinite;
	}
	@keyframes co-pulse {
		0%, 100% { opacity: 1; }
		50% { opacity: 0.5; }
	}

	/* ── Inner workspace container ── */
	.co-body {
		display: flex;
		flex-direction: column;
		gap: 1.1rem;
		padding: 1.25rem 2rem 0;
		min-width: 0;
	}

	/* ── Bulk message ── */
	.co-bulk-msg {
		padding: 0.75rem 0.9rem;
		border-radius: 2px;
		background: #EEF4FB;
		border: 1px solid #245F9E;
		border-left: 3px solid #245F9E;
		color: #141312;
		font-size: 0.84rem;
		font-weight: 600;
	}

	/* ── Stats ── */
	.co-stats-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 0.75rem;
	}
	.co-stat-card {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		padding: 0.75rem 0.85rem;
		text-align: center;
		box-shadow: none;
	}
	.co-stat-value {
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.55rem;
		font-weight: 700;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	.co-stat-label {
		margin-top: 0.25rem;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: #6B6150;
	}
	.co-stat-default { color: #141312; }
	.co-stat-green { color: #166534; }
	.co-stat-blue { color: #245F9E; }
	.co-stat-red { color: #991B1B; }
	.co-stat-muted { color: #6B6150; }

	/* ── Filter bar ── */
	.co-filter-bar {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding-bottom: 0.75rem;
		border-bottom: 1px solid #1A1917;
	}
	.co-search-input {
		flex: 1 1 14rem;
		max-width: 18rem;
		padding: 0.42rem 0.7rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		color: #141312;
		font-size: 0.84rem;
		box-shadow: none;
	}
	.co-search-input::placeholder { color: #6B6150; }
	.co-search-input:focus { outline: none; border-color: #67140F; }
	.co-filter-tabs {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
	.co-filter-btn {
		padding: 0.38rem 0.7rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		cursor: pointer;
		box-shadow: none;
	}
	.co-filter-btn:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}
	.co-filter-btn.active {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}
	.co-filter-count {
		margin-left: auto;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		color: #6B6150;
		font-variant-numeric: tabular-nums;
	}

	/* ── State list ── */
	.co-state-list {
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}
	.co-state-row {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		padding: 0.8rem 0.95rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		box-shadow: none;
		transition: background-color 0.12s ease, border-color 0.12s ease;
	}
	.co-state-row:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}

	/* ── State badge ── */
	.co-state-badge {
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #1A1917;
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}
	.co-state-code {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.8rem;
		font-weight: 700;
		color: #C9A86A;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	/* ── State info ── */
	.co-state-info { flex: 1; min-width: 0; }
	.co-state-name-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
		margin-bottom: 0.2rem;
	}
	.co-state-name {
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.95rem;
		font-weight: 700;
		color: #141312;
	}
	.co-tag {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.1rem 0.35rem;
		border-radius: 2px;
		border: 1px solid;
	}
	.co-tag-official { background: #EBF5EE; color: #166534; border-color: #166534; }
	.co-tag-scraped { background: #F4F1EA; color: #483D36; border-color: #1A1917; }
	.co-confidence-dot {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 2px;
		flex-shrink: 0;
	}
	.co-confidence-high { background: #166534; }
	.co-confidence-medium { background: #8A5A00; }
	.co-confidence-low { background: #991B1B; }
	.co-format-tag {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		color: #6B6150;
	}
	.co-state-meta {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		flex-wrap: wrap;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.66rem;
		color: #483D36;
	}
	.co-state-warning {
		color: #8A5A00;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 18rem;
	}

	/* ── Progress bar ── */
	.co-progress-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.45rem;
	}
	.co-progress-track {
		flex: 1;
		height: 0.3rem;
		background: #E2DACB;
		border: 1px solid #1A1917;
		border-radius: 2px;
		overflow: hidden;
	}
	.co-progress-fill {
		height: 100%;
		background: #67140F;
		transition: width 0.5s;
	}
	.co-progress-label {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		color: #483D36;
	}
	.co-error-text {
		margin: 0.25rem 0 0;
		font-size: 0.68rem;
		color: #991B1B;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* ── Status badge ── */
	.co-status-badge-wrap { flex-shrink: 0; }
	.co-status-badge {
		display: inline-flex;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.14rem 0.45rem;
		border-radius: 2px;
		border: 1px solid;
	}
	.co-status-complete { color: #166534; background: #EBF5EE; border-color: #166534; }
	.co-status-failed { color: #991B1B; background: #FAECEB; border-color: #991B1B; }
	.co-status-extracting,
	.co-status-structuring,
	.co-status-chunking,
	.co-status-embedding,
	.co-status-graphing { color: #245F9E; background: #EEF4FB; border-color: #245F9E; }
	.co-status-queued { color: #8A5A00; background: #FCF5E6; border-color: #8A5A00; }
	.co-status-pending,
	.co-status-not_started { color: #483D36; background: #F4F1EA; border-color: #1A1917; }

	/* ── Actions ── */
	.co-actions {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-shrink: 0;
		flex-wrap: wrap;
	}
	.co-action-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.3rem 0.6rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.64rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		cursor: pointer;
		text-decoration: none;
		box-shadow: none;
	}
	.co-action-btn:hover {
		background: #1A1917;
		color: #FAF8F3;
	}
	.co-action-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.co-upload-btn {
		color: #67140F;
		border-color: #67140F;
	}
	.co-upload-btn:hover {
		background: #67140F;
		color: #FAF8F3;
	}
	.co-external-link {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.85rem;
		font-weight: 700;
		text-decoration: none;
	}
	.co-external-link:hover {
		border-color: #67140F;
		color: #67140F;
	}

	/* ── Upload modal ── */
	.co-modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 100;
		background: rgba(20, 19, 18, 0.72);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1.5rem;
	}
	.co-modal {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-top: 3px solid #67140F;
		border-radius: 2px;
		width: 100%;
		max-width: 28rem;
		padding: 1.25rem;
		box-shadow: none;
		color: #141312;
	}
	.co-modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 1rem;
		padding-bottom: 0.65rem;
		border-bottom: 1px solid #1A1917;
	}
	.co-modal-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.05rem;
		font-weight: 700;
		color: #141312;
	}
	.co-modal-close {
		background: none;
		border: 1px solid #1A1917;
		border-radius: 2px;
		width: 1.75rem;
		height: 1.75rem;
		font-size: 1rem;
		line-height: 1;
		color: #141312;
		cursor: pointer;
	}
	.co-modal-close:hover {
		background: #1A1917;
		color: #FAF8F3;
	}
	.co-modal-close:disabled { opacity: 0.4; cursor: not-allowed; }
	.co-modal-body { margin-bottom: 1rem; }
	.co-modal-hint {
		margin: 0 0 0.9rem;
		font-size: 0.82rem;
		color: #483D36;
		line-height: 1.55;
	}
	.co-modal-hint strong { color: #141312; font-weight: 700; }
	.co-modal-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
	}
	.co-modal-submit {
		padding: 0.35rem 0.8rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #1A1917;
		color: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		cursor: pointer;
	}
	.co-modal-submit:hover {
		background: #67140F;
		border-color: #67140F;
	}
	.co-modal-submit:disabled { opacity: 0.5; cursor: not-allowed; }

	/* ── File picker ── */
	.co-file-label { display: block; cursor: pointer; }
	.co-file-input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	.co-file-drop {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.8rem 0.95rem;
		border-radius: 2px;
		border: 1px dashed #1A1917;
		background: #F4F1EA;
		color: #141312;
	}
	.co-file-label:hover .co-file-drop {
		border-color: #67140F;
	}
	.co-file-placeholder { font-size: 0.82rem; color: #6B6150; }
	.co-file-name {
		font-size: 0.82rem;
		font-weight: 600;
		color: #141312;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}
	.co-file-size {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		color: #6B6150;
		flex-shrink: 0;
	}
	.co-upload-error {
		margin: 0.5rem 0 0;
		font-size: 0.76rem;
		color: #991B1B;
		font-weight: 600;
	}

	/* ── Responsive collapse ── */
	@media (max-width: 900px) {
		.co-hero {
			padding: 0.85rem 1.1rem;
		}
		.co-body {
			padding: 1rem 1.1rem 0;
		}
		.co-stats-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.co-state-row {
			flex-wrap: wrap;
		}
	}
</style>
