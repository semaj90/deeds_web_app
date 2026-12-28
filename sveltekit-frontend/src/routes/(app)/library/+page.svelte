<script lang="ts">
	import type { PageData } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';
	import CorpusStatsBar from '$lib/components/legal/CorpusStatsBar.svelte';
	import IngestionProgress from '$lib/components/legal/IngestionProgress.svelte';

	let { data }: { data: PageData } = $props();

	let uploading = $state(false);
	let ingestJobId = $state<string | null>(null);
	let uploadProgress = $state<{ stage: string; stageLabel: string; progress: number; status: string } | null>(null);
	let uploadError = $state<string | null>(null);
	let searchQ = $state('');
	let jurisdictionFilter = $state('all');
	let corpusFilter = $state('all');
	let showUpload = $state(false);
	let selectedDocId = $state<string | null>(null);

	const CORPUS_LABELS: Record<string, string> = {
		constitution: 'Constitution',
		statute: 'Statute',
		regulation: 'Regulation',
		bill: 'Bill',
		case: 'Case',
		glossary: 'Glossary',
		treatise: 'Treatise',
		other: 'Other',
	};

	const CANONICAL_CORPUS_TABS = [
		{ id: 'all', label: 'All' },
		{ id: 'constitution', label: 'Constitution' },
		{ id: 'statute', label: 'Statute' },
		{ id: 'regulation', label: 'Regulation' },
		{ id: 'bill', label: 'Bill' },
		{ id: 'case', label: 'Case' },
		{ id: 'glossary', label: 'Glossary' },
		{ id: 'treatise', label: 'Treatise' },
	] as const;

	const STATUS_STYLE: Record<string, { color: string; bg: string; border: string }> = {
		complete: { color: '#166534', bg: '#EBF5EE', border: '#166534' },
		failed: { color: '#991B1B', bg: '#FAECEB', border: '#991B1B' },
		queued: { color: '#483D36', bg: '#F4F1EA', border: '#1A1917' },
		extracting: { color: '#245F9E', bg: '#EEF4FB', border: '#245F9E' },
		structuring: { color: '#245F9E', bg: '#EEF4FB', border: '#245F9E' },
		chunking: { color: '#8A5A00', bg: '#FCF5E6', border: '#8A5A00' },
		embedding: { color: '#5B21B6', bg: '#F3EEFB', border: '#5B21B6' },
		graphing: { color: '#0F766E', bg: '#EBF6F5', border: '#0F766E' },
	};

	const filteredDocs = $derived.by(() => {
		return data.documents.filter((d) => {
			if (jurisdictionFilter !== 'all' && d.jurisdiction?.code !== jurisdictionFilter) return false;
			if (corpusFilter !== 'all' && d.corpusType !== corpusFilter) return false;
			if (searchQ.trim()) {
				const q = searchQ.toLowerCase();
				return (
					d.title.toLowerCase().includes(q) ||
					(d.shortTitle ?? '').toLowerCase().includes(q) ||
					(d.citation ?? '').toLowerCase().includes(q) ||
					(d.jurisdiction?.name ?? '').toLowerCase().includes(q)
				);
			}
			return true;
		});
	});

	const selectedDoc = $derived.by(() => {
		if (filteredDocs.length === 0) return null;
		if (selectedDocId) {
			const match = filteredDocs.find((d) => d.id === selectedDocId);
			if (match) return match;
		}
		return filteredDocs[0];
	});

	const jurisdictions = $derived([
		'all',
		...new Set(data.documents.map((d) => d.jurisdiction?.code).filter(Boolean) as string[]),
	]);

	const directoryTabs = $derived.by(() => {
		const known = new Set<string>(CANONICAL_CORPUS_TABS.map((t) => t.id));
		const extras = [...new Set(data.documents.map((d) => d.corpusType).filter(Boolean) as string[])]
			.filter((code) => !known.has(code))
			.map((code) => ({ id: code, label: CORPUS_LABELS[code] ?? code }));
		return [...CANONICAL_CORPUS_TABS, ...extras];
	});

	const stats = $derived({
		documents: data.documents.length,
		nodes: data.documents.reduce((s, d) => s + d.nodeCount, 0),
		chunks: data.documents.reduce((s, d) => s + d.chunkCount, 0),
		embeddings: data.documents.reduce((s, d) => s + d.chunkCount, 0),
	});

	function formatEffectiveDate(value: string | Date | null | undefined): string | null {
		if (!value) return null;
		const parsed = value instanceof Date ? value : new Date(value);
		if (Number.isNaN(parsed.getTime())) return String(value);
		return parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
	}

	async function handleUpload(e: Event) {
		const form = e.target as HTMLFormElement;
		const fd = new FormData(form);
		if (!fd.get('file') || (fd.get('file') as File).size === 0) return;

		uploading = true;
		uploadError = null;
		uploadProgress = null;

		try {
			const file = fd.get('file');
			if (!(file instanceof File)) throw new Error('Choose a file to upload.');
			const { uploadLibraryFileV1 } = await import('$lib/library/library-upload-client-v1.js');
			const res = await uploadLibraryFileV1(file, {
				title: String(fd.get('title') ?? file.name),
				corpusType: String(fd.get('corpusType') ?? 'other'),
				jurisdiction: String(fd.get('jurisdiction') ?? 'federal'),
				officialUrl: String(fd.get('officialUrl') ?? '') || undefined,
				effectiveDate: String(fd.get('effectiveDate') ?? '') || undefined,
			}, AbortSignal.timeout(120_000));
			const payload = await res.json();
			if (!res.ok || !payload.success) throw new Error(payload.error ?? 'Upload failed');
			if (payload.documentId && payload.alreadyExists && !payload.jobId) {
				location.href = `/library/${payload.documentId}`;
				return;
			}

			const { jobId } = payload;
			ingestJobId = jobId;
			uploading = false;
			// SSE progress handled by <IngestionProgress> component
		} catch (err) {
			uploading = false;
			uploadError = err instanceof Error ? err.message : 'Upload failed';
		}
	}
</script>

<svelte:head><title>LEGAL_CORPUS — Legal Library</title></svelte:head>

<div class="lib-page">
	<!-- Slim dark YoRHa hero band -->
	<header class="lib-hero">
		<div class="lib-hero-brand">
			<div class="lib-hero-emblem" aria-hidden="true">
				<Icon name="yorha-law-book" size={22} />
			</div>
			<div class="lib-hero-titles">
				<p class="lib-hero-kicker">LEGAL LIBRARY · DOSSIER INDEX</p>
				<h1 class="lib-hero-title">LEGAL_CORPUS</h1>
			</div>
		</div>

		<div class="lib-hero-search">
			<input
				bind:value={searchQ}
				type="search"
				placeholder="Search title, citation, or jurisdiction…"
				aria-label="Search legal corpus documents"
				class="lib-hero-input"
			/>
		</div>

		<div class="lib-hero-right">
			<dl class="lib-hero-counters" aria-label="Corpus summary counts">
				<div>
					<dt>Docs</dt>
					<dd>{stats.documents.toLocaleString()}</dd>
				</div>
				<div>
					<dt>Nodes</dt>
					<dd>{stats.nodes.toLocaleString()}</dd>
				</div>
				<div>
					<dt>Chunks</dt>
					<dd>{stats.chunks.toLocaleString()}</dd>
				</div>
				<div>
					<dt>Emb</dt>
					<dd>{stats.embeddings.toLocaleString()}</dd>
				</div>
			</dl>

			<button
				type="button"
				onclick={() => (showUpload = !showUpload)}
				class="lib-upload-toggle"
				class:active={showUpload}
			>
				{showUpload ? 'Close Upload' : '+ Upload'}
			</button>
		</div>
	</header>

	<div class="lib-body">
		<!-- Flat dossier stats bar -->
		<CorpusStatsBar {stats} />

		{#if showUpload}
			<section class="lib-upload-panel" aria-label="Upload document">
				<div class="lib-card-head">
					<h2 class="lib-section-label">Upload Document</h2>
					<span class="lib-mono-meta">PDF · max 200 MB</span>
				</div>
				<form class="lib-upload-form" onsubmit={(e) => { e.preventDefault(); handleUpload(e); }}>
					<div class="lib-dropzone">
						<input
							type="file"
							name="file"
							accept=".pdf"
							class="lib-file-input"
						/>
						<p class="lib-dropzone-hint">Select an official PDF file to extract, chunk, and index.</p>
					</div>

					<div class="lib-upload-fields">
						<input
							type="text"
							name="title"
							placeholder="Title (optional — inferred from filename)"
							class="lib-input"
						/>
						<div class="lib-upload-row">
							<select name="corpusType" class="lib-input">
								<option value="constitution">Constitution</option>
								<option value="statute">Statute</option>
								<option value="regulation">Regulation</option>
								<option value="bill">Bill</option>
								<option value="case">Case Law</option>
								<option value="glossary">Glossary</option>
								<option value="treatise">Treatise</option>
								<option value="other" selected>Other</option>
							</select>
							<select name="jurisdiction" class="lib-input">
								<option value="federal">Federal</option>
								<option value="ca">California</option>
								<option value="ny">New York</option>
								<option value="tx">Texas</option>
								<option value="fl">Florida</option>
								<option value="wa">Washington</option>
								<option value="or">Oregon</option>
								<option value="co">Colorado</option>
							</select>
						</div>
						<input
							type="url"
							name="officialUrl"
							placeholder="Official source URL (optional)"
							class="lib-input"
						/>
					</div>

					<button type="submit" disabled={uploading} class="lib-submit-btn">
						{uploading ? 'Processing…' : 'Upload & Ingest'}
					</button>
				</form>

				{#if ingestJobId}
					<div class="lib-ingest-wrap">
						<IngestionProgress
							jobId={ingestJobId}
							onComplete={() => { ingestJobId = null; setTimeout(() => location.reload(), 800); }}
						/>
					</div>
				{/if}

				{#if uploadError}
					<p class="lib-error">{uploadError}</p>
				{/if}
			</section>
		{/if}

		<!-- Directory tabs + jurisdiction filter -->
		<nav class="lib-toolbar" aria-label="Corpus directory filters">
			<div class="lib-dir-tabs" role="tablist" aria-label="Corpus type">
				{#each directoryTabs as tab}
					<button
						type="button"
						role="tab"
						aria-selected={corpusFilter === tab.id}
						onclick={() => (corpusFilter = tab.id)}
						class="lib-dir-tab"
						class:active={corpusFilter === tab.id}
					>
						{tab.label}
					</button>
				{/each}
			</div>

			<div class="lib-toolbar-right">
				<select bind:value={jurisdictionFilter} aria-label="Filter by jurisdiction" class="lib-select">
					{#each jurisdictions as j}
						<option value={j}>{j === 'all' ? 'All jurisdictions' : j.toUpperCase()}</option>
					{/each}
				</select>
				<span class="lib-result-count">{filteredDocs.length} results</span>
			</div>
		</nav>

		<!-- Main 2-column dossier workspace -->
		<div class="lib-workspace">
			<section class="lib-grid-col" aria-label="Indexed documents">
				{#if filteredDocs.length === 0}
					<div class="lib-empty">
						<div class="lib-empty-icon" aria-hidden="true">
							<Icon name="yorha-law-book" size={32} />
						</div>
						<p class="lib-empty-title">No matching documents in this view.</p>
						<p class="lib-empty-sub">Adjust the search or directory tab, or upload a PDF to begin indexing.</p>
					</div>
				{:else}
					<div class="lib-grid">
						{#each filteredDocs as doc (doc.id)}
							{@const statusStyle = STATUS_STYLE[doc.processingStatus] ?? { color: '#483D36', bg: '#F4F1EA', border: '#1A1917' }}
							{@const isSelected = selectedDoc?.id === doc.id}
							<article class="lib-card" class:selected={isSelected}>
								<button
									type="button"
									class="lib-card-select"
									onclick={() => (selectedDocId = doc.id)}
									aria-pressed={isSelected}
								>
									<div class="lib-card-top">
										<div class="lib-card-title-area">
											<p class="lib-card-title">{doc.title}</p>
											{#if doc.citation}
												<p class="lib-card-citation">{doc.citation}</p>
											{/if}
										</div>
										<span
											class="lib-status-badge"
											style={isSelected
												? 'color: #C9A86A; background: #2A2723; border-color: rgba(201,168,106,0.55);'
												: `color: ${statusStyle.color}; background: ${statusStyle.bg}; border-color: ${statusStyle.border};`}
										>
											{doc.processingStatus}
										</span>
									</div>

									<div class="lib-card-badges">
										{#if doc.jurisdiction?.code}
											<span class="lib-badge jurisdiction">{doc.jurisdiction.code.toUpperCase()}</span>
										{/if}
										{#if doc.corpusType}
											<span class="lib-badge corpus">{CORPUS_LABELS[doc.corpusType] ?? doc.corpusType}</span>
										{/if}
										{#if doc.isOfficial}
											<span class="lib-badge official">Official</span>
										{/if}
									</div>

									<div class="lib-card-meta">
										{#if doc.pageCount}
											<span>{doc.pageCount} pp.</span>
										{/if}
										{#if doc.nodeCount > 0}
											<span>{doc.nodeCount} nodes</span>
										{/if}
										{#if doc.chunkCount > 0}
											<span>{doc.chunkCount} chunks</span>
										{/if}
									</div>
								</button>

								<footer class="lib-card-footer">
									<a href="/library/{doc.id}" class="lib-card-link">Open Document</a>
									<a href="/library/{doc.id}/reader" class="lib-card-link secondary">Open Reader ↗</a>
								</footer>
							</article>
						{/each}
					</div>
				{/if}
			</section>

			<!-- Right sticky Details + System Notice rail -->
			<aside class="lib-rail" aria-label="Selected document details">
				<section class="lib-detail-card">
					<div class="lib-card-head">
						<h2 class="lib-section-label">Details</h2>
						{#if selectedDoc?.isOfficial}
							<span class="lib-badge official">Official</span>
						{/if}
					</div>

					{#if selectedDoc}
						{@const effDate = formatEffectiveDate(selectedDoc.effectiveDate)}
						<div class="lib-detail-body">
							<h3 class="lib-detail-title">{selectedDoc.title}</h3>
							{#if selectedDoc.shortTitle && selectedDoc.shortTitle !== selectedDoc.title}
								<p class="lib-detail-short">{selectedDoc.shortTitle}</p>
							{/if}
							{#if selectedDoc.citation}
								<p class="lib-detail-citation">§ {selectedDoc.citation}</p>
							{/if}

							<dl class="lib-detail-list">
								<div>
									<dt>Jurisdiction</dt>
									<dd>
										{#if selectedDoc.jurisdiction?.name}
											{selectedDoc.jurisdiction.name}
											{#if selectedDoc.jurisdiction.code}({selectedDoc.jurisdiction.code.toUpperCase()}){/if}
										{:else if selectedDoc.jurisdiction?.code}
											{selectedDoc.jurisdiction.code.toUpperCase()}
										{:else}
											—
										{/if}
									</dd>
								</div>
								<div>
									<dt>Directory</dt>
									<dd>{CORPUS_LABELS[selectedDoc.corpusType] ?? selectedDoc.corpusType ?? '—'}</dd>
								</div>
								<div>
									<dt>Status</dt>
									<dd class="lib-cap">{selectedDoc.processingStatus ?? '—'}</dd>
								</div>
								<div>
									<dt>Pages</dt>
									<dd>{selectedDoc.pageCount ?? '—'}</dd>
								</div>
								<div>
									<dt>Nodes</dt>
									<dd>{selectedDoc.nodeCount.toLocaleString()}</dd>
								</div>
								<div>
									<dt>Chunks</dt>
									<dd>{selectedDoc.chunkCount.toLocaleString()}</dd>
								</div>
								<div>
									<dt>Effective</dt>
									<dd>{effDate ?? '—'}</dd>
								</div>
							</dl>

							<div class="lib-detail-actions">
								<a href="/library/{selectedDoc.id}" class="lib-detail-btn primary">Open Document</a>
								<a href="/library/{selectedDoc.id}/reader" class="lib-detail-btn">Open Reader ↗</a>
							</div>
						</div>
					{:else}
						<div class="lib-detail-body">
							<p class="lib-detail-empty">Select a document card to inspect metadata and reader links.</p>
						</div>
					{/if}
				</section>

				<section class="lib-notice-card" aria-label="System notice">
					<p class="lib-notice-kicker">System Notice</p>
					<p class="lib-notice-text">
						Indexed corpus entries support research and triage. Verify governing text, amendments, and effective dates against official legislative or court publications before filing or citation.
					</p>
				</section>
			</aside>
		</div>
	</div>
</div>

<style>
	/* ── Workspace shell ── */
	.lib-page {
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

	/* ── Slim dark YoRHa hero ── */
	.lib-hero {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 0.9rem 2rem;
		background: #1A1917;
		border-bottom: 1px solid #1A1917;
		box-shadow: inset 0 -2px 0 #C9A86A;
		color: #FAF8F3;
	}
	.lib-hero-brand {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
	}
	.lib-hero-emblem {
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
	.lib-hero-titles {
		min-width: 0;
	}
	.lib-hero-kicker {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.16em;
		color: #C9A86A;
	}
	.lib-hero-title {
		margin: 0.1rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.35rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		line-height: 1.15;
		color: #FAF8F3;
	}

	.lib-hero-search {
		flex: 1 1 16rem;
		max-width: 24rem;
		min-width: 12rem;
	}
	.lib-hero-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.45rem 0.75rem;
		border-radius: 2px;
		border: 1px solid rgba(201, 168, 106, 0.5);
		background: #262320;
		color: #FAF8F3;
		font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
		font-size: 0.85rem;
		box-shadow: none;
	}
	.lib-hero-input::placeholder {
		color: #B8AFA0;
	}
	.lib-hero-input:focus {
		outline: none;
		border-color: #C9A86A;
		background: #2E2A26;
	}

	.lib-hero-right {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		flex-wrap: wrap;
	}
	.lib-hero-counters {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		margin: 0;
		padding: 0.35rem 0.7rem;
		border: 1px solid rgba(250, 248, 243, 0.18);
		border-radius: 2px;
		background: #23211E;
	}
	.lib-hero-counters > div {
		display: flex;
		align-items: baseline;
		gap: 0.3rem;
	}
	.lib-hero-counters dt {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: #C9A86A;
	}
	.lib-hero-counters dd {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.75rem;
		font-weight: 700;
		color: #FAF8F3;
		font-variant-numeric: tabular-nums;
	}

	.lib-upload-toggle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.45rem 0.85rem;
		border-radius: 2px;
		border: 1px solid #C9A86A;
		background: transparent;
		color: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		cursor: pointer;
		box-shadow: none;
		transition: background-color 0.14s ease, color 0.14s ease;
	}
	.lib-upload-toggle:hover,
	.lib-upload-toggle.active {
		background: #C9A86A;
		color: #1A1917;
	}

	/* ── Inner workspace container ── */
	.lib-body {
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
		padding: 1.25rem 2rem 0;
		min-width: 0;
	}

	/* ── Upload panel ── */
	.lib-upload-panel {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-left: 3px solid #67140F;
		border-radius: 2px;
		box-shadow: none;
		padding: 0;
		max-width: 40rem;
		overflow: hidden;
	}
	.lib-card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.65rem 0.9rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
	}
	.lib-section-label {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: #141312;
	}
	.lib-mono-meta {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		color: #6B6150;
	}
	.lib-upload-form {
		padding: 0.9rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.lib-dropzone {
		border: 1px dashed #1A1917;
		border-radius: 2px;
		background: #F4F1EA;
		padding: 0.85rem;
		text-align: center;
	}
	.lib-file-input {
		display: block;
		width: 100%;
		font-size: 0.8rem;
		color: #141312;
		cursor: pointer;
	}
	.lib-file-input::file-selector-button {
		margin-right: 0.6rem;
		padding: 0.25rem 0.65rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #1A1917;
		color: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		cursor: pointer;
	}
	.lib-dropzone-hint {
		margin: 0.4rem 0 0;
		font-size: 0.72rem;
		color: #6B6150;
	}
	.lib-upload-fields {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.lib-upload-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.lib-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.45rem 0.65rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		color: #141312;
		font-size: 0.82rem;
		box-shadow: none;
	}
	.lib-input::placeholder {
		color: #6B6150;
	}
	.lib-input:focus {
		outline: none;
		border-color: #67140F;
	}
	.lib-submit-btn {
		width: 100%;
		padding: 0.5rem 0.85rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #1A1917;
		color: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		cursor: pointer;
		box-shadow: none;
	}
	.lib-submit-btn:hover {
		background: #67140F;
		border-color: #67140F;
	}
	.lib-submit-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.lib-ingest-wrap {
		padding: 0 0.9rem 0.9rem;
	}
	.lib-error {
		margin: 0;
		padding: 0 0.9rem 0.9rem;
		font-size: 0.75rem;
		color: #991B1B;
		font-weight: 600;
	}

	/* ── Directory tabs + toolbar ── */
	.lib-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding-bottom: 0.75rem;
		border-bottom: 1px solid #1A1917;
	}
	.lib-dir-tabs {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
	.lib-dir-tab {
		padding: 0.375rem 0.7rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		cursor: pointer;
		box-shadow: none;
		transition: background-color 0.12s ease, color 0.12s ease;
	}
	.lib-dir-tab:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}
	.lib-dir-tab.active {
		background: #1A1917;
		color: #FAF8F3;
		border-color: #1A1917;
	}
	.lib-toolbar-right {
		display: flex;
		align-items: center;
		gap: 0.65rem;
	}
	.lib-select {
		padding: 0.375rem 0.65rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 600;
		box-shadow: none;
	}
	.lib-select:focus {
		outline: none;
		border-color: #67140F;
	}
	.lib-result-count {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		color: #6B6150;
		font-variant-numeric: tabular-nums;
	}

	/* ── Main workspace layout ── */
	.lib-workspace {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: 1.25rem;
		align-items: start;
		min-width: 0;
	}
	.lib-grid-col {
		min-width: 0;
	}

	/* ── 2-col article cards ── */
	.lib-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.85rem;
		min-width: 0;
		max-width: 100%;
	}

	.lib-card {
		display: flex;
		flex-direction: column;
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		box-sizing: border-box;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		color: #141312;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}
	.lib-card:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}
	.lib-card.selected {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}

	.lib-card-select {
		display: block;
		width: 100%;
		flex: 1;
		text-align: left;
		padding: 0.9rem 0.95rem 0.75rem;
		background: transparent;
		border: 0;
		color: inherit;
		cursor: pointer;
		box-shadow: none;
	}
	.lib-card.selected .lib-card-select {
		background: #1A1917;
		color: #FAF8F3;
	}
	.lib-card.selected .lib-card-title {
		color: #FAF8F3;
	}

	.lib-card-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.55rem;
	}
	.lib-card-title-area {
		flex: 1;
		min-width: 0;
	}
	.lib-card-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.96rem;
		font-weight: 700;
		line-height: 1.3;
		color: inherit;
		overflow-wrap: anywhere;
	}
	.lib-card-citation {
		margin: 0.2rem 0 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		color: #67140F;
		overflow-wrap: anywhere;
	}
	.lib-card.selected .lib-card-citation {
		color: #C9A86A;
	}

	.lib-status-badge {
		flex-shrink: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		padding: 0.14rem 0.4rem;
		border: 1px solid;
		border-radius: 2px;
	}

	.lib-card-badges {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
		margin-bottom: 0.6rem;
	}
	.lib-badge {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.12rem 0.38rem;
		border-radius: 2px;
		border: 1px solid;
	}
	.lib-badge.jurisdiction {
		color: #245F9E;
		background: #EEF4FB;
		border-color: #245F9E;
	}
	.lib-badge.corpus {
		color: #342D26;
		background: #F4F1EA;
		border-color: #1A1917;
	}
	.lib-badge.official {
		color: #166534;
		background: #EBF5EE;
		border-color: #166534;
	}
	.lib-card.selected .lib-badge.jurisdiction,
	.lib-card.selected .lib-badge.corpus,
	.lib-card.selected .lib-badge.official {
		color: #C9A86A;
		background: #2A2723;
		border-color: rgba(201, 168, 106, 0.55);
	}

	.lib-card-meta {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		flex-wrap: wrap;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.64rem;
		color: #6B6150;
	}
	.lib-card.selected .lib-card-meta {
		color: #C9A86A;
	}

	.lib-card-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.95rem;
		background: #F4F1EA;
		border-top: 1px solid rgba(26, 25, 23, 0.25);
	}
	.lib-card.selected .lib-card-footer {
		background: #25221F;
		border-top-color: rgba(201, 168, 106, 0.4);
	}
	.lib-card-link {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.64rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: #67140F;
		text-decoration: none;
		border-bottom: 1px solid transparent;
	}
	.lib-card-link:hover {
		border-bottom-color: #67140F;
	}
	.lib-card-link.secondary {
		color: #141312;
	}
	.lib-card-link.secondary:hover {
		color: #67140F;
		border-bottom-color: #67140F;
	}
	.lib-card.selected .lib-card-link {
		color: #C9A86A;
	}
	.lib-card.selected .lib-card-link:hover {
		border-bottom-color: #C9A86A;
	}
	.lib-card.selected .lib-card-link.secondary {
		color: #FAF8F3;
	}

	/* ── Right sticky rail ── */
	.lib-rail {
		position: sticky;
		top: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		min-width: 0;
	}
	.lib-detail-card {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		overflow: hidden;
	}
	.lib-detail-body {
		padding: 0.95rem;
	}
	.lib-detail-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.05rem;
		font-weight: 700;
		line-height: 1.3;
		color: #141312;
		overflow-wrap: anywhere;
	}
	.lib-detail-short {
		margin: 0.25rem 0 0;
		font-size: 0.8rem;
		color: #483D36;
	}
	.lib-detail-citation {
		margin: 0.45rem 0 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.72rem;
		font-weight: 700;
		color: #67140F;
		overflow-wrap: anywhere;
	}
	.lib-detail-list {
		margin: 0.85rem 0 0;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		border-top: 1px solid rgba(26, 25, 23, 0.2);
		padding-top: 0.75rem;
	}
	.lib-detail-list > div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		font-size: 0.78rem;
	}
	.lib-detail-list dt {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #6B6150;
		flex-shrink: 0;
	}
	.lib-detail-list dd {
		margin: 0;
		text-align: right;
		color: #141312;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.lib-cap {
		text-transform: capitalize;
	}
	.lib-detail-actions {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		margin-top: 1rem;
		padding-top: 0.75rem;
		border-top: 1px solid rgba(26, 25, 23, 0.2);
	}
	.lib-detail-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0.5rem 0.75rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		text-decoration: none;
		box-shadow: none;
	}
	.lib-detail-btn:hover {
		background: #F4F1EA;
		border-color: #67140F;
		color: #67140F;
	}
	.lib-detail-btn.primary {
		background: #1A1917;
		color: #FAF8F3;
	}
	.lib-detail-btn.primary:hover {
		background: #67140F;
		border-color: #67140F;
		color: #FAF8F3;
	}
	.lib-detail-empty {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.5;
		color: #6B6150;
	}

	.lib-notice-card {
		background: #F4F1EA;
		border: 1px solid #1A1917;
		border-left: 3px solid #67140F;
		border-radius: 2px;
		padding: 0.85rem 0.95rem;
		box-shadow: none;
	}
	.lib-notice-kicker {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.14em;
		color: #67140F;
	}
	.lib-notice-text {
		margin: 0.35rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.8rem;
		line-height: 1.55;
		color: #342D26;
	}

	/* ── Empty state ── */
	.lib-empty {
		background: #FAF8F3;
		border: 1px dashed #1A1917;
		border-radius: 2px;
		padding: 3.5rem 1.5rem;
		text-align: center;
		color: #483D36;
	}
	.lib-empty-icon {
		display: inline-flex;
		color: #6B6150;
		margin-bottom: 0.75rem;
	}
	.lib-empty-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1rem;
		font-weight: 700;
		color: #141312;
	}
	.lib-empty-sub {
		margin: 0.35rem 0 0;
		font-size: 0.82rem;
		color: #6B6150;
	}

	/* ── Responsive collapse ── */
	@media (max-width: 1024px) {
		.lib-workspace {
			grid-template-columns: minmax(0, 1fr);
		}
		.lib-rail {
			position: static;
		}
	}
	@media (max-width: 680px) {
		.lib-hero {
			padding: 0.85rem 1.1rem;
		}
		.lib-body {
			padding: 1rem 1.1rem 0;
		}
		.lib-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.lib-upload-row {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
