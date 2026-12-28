<script lang="ts">
	import type { PageData } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';
	import GlossaryTermCard from '$lib/components/legal/GlossaryTermCard.svelte';

	let { data }: { data: PageData } = $props();
	let terms = $derived(Array.isArray(data?.terms) ? data.terms : []);

	let searchQ = $state('');
	let activeCategory = $state('all');
	let activeTab = $state<'summary' | 'definition' | 'corpus' | 'sources' | 'related'>('summary');
	let selectedTerm = $state<(typeof data.terms)[0] | null>(null);
	let searching = $state(false);
	let searchResults = $state<SearchResult[]>([]);
	let searchError = $state<string | null>(null);
	let searchDebounce: ReturnType<typeof setTimeout>;

	interface SearchResult {
		id: string;
		term: string;
		definition: string;
		category: string | null;
		jurisdiction: string | null;
		relatedTerms: string[];
		sources: string[];
		sourceLinks: string[];
		similarity: number;
		matchType: 'semantic' | 'fulltext' | 'prefix';
	}

	const filteredTerms = $derived.by(() => {
		if (searchQ.trim() && searchResults.length > 0) return searchResults;
		return terms.filter((t) => {
			if (activeCategory !== 'all' && t.category !== activeCategory) return false;
			if (searchQ.trim()) {
				const q = searchQ.toLowerCase();
				return t.term.toLowerCase().includes(q) || t.definition.toLowerCase().includes(q);
			}
			return true;
		});
	});

	const groupedByLetter = $derived.by(() => {
		const map = new Map<string, typeof filteredTerms>();
		for (const t of filteredTerms) {
			const letter = t.term[0].toUpperCase();
			if (!map.has(letter)) map.set(letter, []);
			map.get(letter)!.push(t as never);
		}
		return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
	});

	const termDefinitions = $derived(
		selectedTerm
			? data.corpusDefinitions.filter(
					(d) => d.term.toLowerCase() === selectedTerm!.term.toLowerCase()
				)
			: []
	);

	const selectedDocuments = $derived.by(() => {
		const seen = new Map<
			string,
			{
				docId: string | null;
				docTitle: string | null;
				nodeHeading: string | null;
			}
		>();

		for (const def of termDefinitions) {
			const key = def.docId ?? def.docTitle ?? def.id;
			if (!seen.has(key)) {
				seen.set(key, {
					docId: def.docId,
					docTitle: def.docTitle,
					nodeHeading: def.nodeHeading,
				});
			}
		}

		return [...seen.values()];
	});

	const uniqueSourceCount = $derived.by(
		() => new Set(terms.flatMap((term) => term.sources)).size
	);

	const uniqueCategoryCount = $derived.by(
		() => new Set(terms.map((term) => term.category ?? 'general')).size
	);

	const executiveSummary = $derived.by(() => {
		if (!selectedTerm) return '';

		const categoryLabel = CATEGORY_LABELS[selectedTerm.category ?? 'general'] ?? 'General';
		const relatedCount = selectedTerm.relatedTerms.length;
		const corpusCount = termDefinitions.length;
		const documentCount = selectedDocuments.length;

		const relatedText = relatedCount > 0
			? ` It connects to ${relatedCount} related concept${relatedCount === 1 ? '' : 's'} that can be compared directly inside the glossary.`
			: '';

		const corpusText = corpusCount > 0
			? ` The indexed corpus surfaces ${corpusCount} excerpt${corpusCount === 1 ? '' : 's'} across ${documentCount} source document${documentCount === 1 ? '' : 's'} where this term appears or is defined.`
			: ' No extracted corpus excerpts have been linked to this term yet.';

		return `${selectedTerm.term} is currently classified under ${categoryLabel} for ${selectedTerm.jurisdiction ?? 'Federal/State'} usage.${relatedText}${corpusText}`;
	});

	const heroStats = $derived.by(() => [
		{ label: 'Terms', value: terms.length },
		{ label: 'Excerpts', value: data.corpusDefinitions.length },
		{ label: 'Titles', value: uniqueSourceCount },
	]);

	const researchTabs = $derived.by(() => [
		{ id: 'summary', label: 'Summary' },
		{ id: 'definition', label: 'Official Text' },
		{ id: 'corpus', label: `Corpus (${termDefinitions.length})` },
		{ id: 'related', label: `Related (${selectedTerm?.relatedTerms.length ?? 0})` },
		{ id: 'sources', label: `Citations (${selectedTerm?.sources.length ?? 0})` },
	]);

	const CATEGORY_LABELS: Record<string, string> = {
		civil: 'Civil Law',
		constitutional: 'Constitutional',
		criminal: 'Criminal Law',
		'criminal-defense': 'Criminal Defense',
		evidence: 'Evidence',
		general: 'General',
		procedure: 'Procedure',
		cybercrime: 'Cybercrime',
		cyber: 'Cyber Law',
		regulatory: 'Regulatory',
		family: 'Family Law',
		property: 'Property',
		corporate: 'Corporate',
		employment: 'Employment',
		bankruptcy: 'Bankruptcy',
		'intellectual-property': 'IP Law',
		intellectual_property: 'IP Law',
		immigration: 'Immigration',
		international: 'International',
		estate: 'Estate',
		environmental: 'Environmental',
		administrative: 'Administrative',
		contract: 'Contract',
		tort: 'Tort Law',
		tax: 'Tax Law',
		uncategorized: 'Other',
	};

	const CATEGORY_COLOR: Record<string, string> = {
		civil: 'gl-cat-civil',
		constitutional: 'gl-cat-constitutional',
		criminal: 'gl-cat-criminal',
		'criminal-defense': 'gl-cat-criminal-defense',
		evidence: 'gl-cat-evidence',
		general: 'gl-cat-general',
		procedure: 'gl-cat-procedure',
		cybercrime: 'gl-cat-cybercrime',
		cyber: 'gl-cat-cybercrime',
		regulatory: 'gl-cat-regulatory',
		family: 'gl-cat-family',
		property: 'gl-cat-property',
		corporate: 'gl-cat-corporate',
		employment: 'gl-cat-employment',
		bankruptcy: 'gl-cat-bankruptcy',
		'intellectual-property': 'gl-cat-ip',
		intellectual_property: 'gl-cat-ip',
		immigration: 'gl-cat-immigration',
		international: 'gl-cat-international',
		estate: 'gl-cat-estate',
		environmental: 'gl-cat-environmental',
		administrative: 'gl-cat-administrative',
		contract: 'gl-cat-contract',
		tort: 'gl-cat-tort',
		tax: 'gl-cat-tax',
		uncategorized: 'gl-cat-general',
	};

	$effect(() => {
		if (!selectedTerm && terms.length > 0) {
			selectedTerm = terms[0];
		}
	});

	function onSearchInput() {
		clearTimeout(searchDebounce);
		searchError = null;
		if (!searchQ.trim()) {
			searchResults = [];
			return;
		}
		searchDebounce = setTimeout(() => doSearch(), 320);
	}

	async function doSearch() {
		if (!searchQ.trim()) return;
		searching = true;
		try {
			const res = await fetch('/api/glossary/search', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ query: searchQ, category: activeCategory === 'all' ? undefined : activeCategory, limit: 30 }),
				signal: AbortSignal.timeout(30_000)
			});
			if (!res.ok) throw new Error('Search failed');
			const json = await res.json();
			searchResults = json.results ?? [];
		} catch (e) {
			searchError = e instanceof Error ? e.message : 'Search error';
			searchResults = [];
		} finally {
			searching = false;
		}
	}

	function selectTerm(term: (typeof data.terms)[0] | SearchResult) {
		const full = terms.find((t) => t.id === term.id) ?? term as never;
		selectedTerm = full;
		activeTab = 'summary';
	}

	function clearSearch() {
		searchQ = '';
		searchResults = [];
		searchError = null;
	}
</script>

<svelte:head><title>Legal Glossary — Legal Corpus AI</title></svelte:head>

<div class="gl-page">
	<!-- Slim dark YoRHa hero band -->
	<header class="gl-hero">
		<div class="gl-hero-top">
			<div class="gl-hero-brand">
				<div class="gl-hero-emblem" aria-hidden="true">
					<Icon name="yorha-glossary" size={22} />
				</div>
				<div class="gl-hero-titles">
					<p class="gl-hero-kicker">LEGAL CORPUS AI · GLOSSARY INDEX</p>
					<h1 class="gl-hero-title">{selectedTerm?.term ?? 'Legal Glossary'}</h1>
				</div>
			</div>

			<div class="gl-hero-controls">
				<div class="gl-search-wrap">
					<input
						type="text"
						placeholder="Search laws, cases, or terms…"
						aria-label="Search glossary terms"
						bind:value={searchQ}
						oninput={onSearchInput}
						class="gl-hero-input"
					/>
					{#if searching}
						<span class="gl-spinner" aria-label="Searching"></span>
					{:else if searchQ}
						<button type="button" onclick={clearSearch} class="gl-clear-btn" aria-label="Clear search">
							×
						</button>
					{/if}
				</div>

				<button
					type="button"
					onclick={() => {
						activeTab = 'related';
					}}
					class="gl-hero-btn"
				>
					Compare
				</button>

				<button
					type="button"
					onclick={() => {
						activeTab = 'corpus';
					}}
					class="gl-hero-btn primary"
				>
					Search Corpus
				</button>
			</div>
		</div>

		<div class="gl-hero-bottom">
			<div class="gl-breadcrumb">
				<span>Federal / State</span>
				<span aria-hidden="true">›</span>
				<span>{CATEGORY_LABELS[selectedTerm?.category ?? 'general'] ?? 'Glossary'}</span>
				<span aria-hidden="true">›</span>
				<span class="gl-crumb-active">{selectedTerm?.term ?? 'Browse all terms'}</span>
			</div>

			<dl class="gl-hero-stats" aria-label="Glossary metrics">
				{#each heroStats as stat}
					<div>
						<dt>{stat.label}</dt>
						<dd>{stat.value.toLocaleString()}</dd>
					</div>
				{/each}
			</dl>
		</div>
	</header>

	<!-- 3-column editorial workspace -->
	<div class="gl-workspace">
		<!-- Left: Glossary Explorer -->
		<aside class="gl-explorer" aria-label="Glossary Explorer">
			<div class="gl-head">
				<div class="gl-head-row">
					<h2 class="gl-head-title">Glossary Explorer</h2>
					<span class="gl-count-pill">{filteredTerms.length}</span>
				</div>
				<p class="gl-head-sub">Filter terms, then inspect excerpts and cited sources.</p>
			</div>

			<div class="gl-cat-strip">
				<button
					type="button"
					onclick={() => {
						activeCategory = 'all';
						searchResults = [];
					}}
					class="gl-cat-btn"
					class:active={activeCategory === 'all'}
				>
					All Terms
				</button>
				{#each data.categories as cat}
					<button
						type="button"
						onclick={() => {
							activeCategory = cat.name;
							searchResults = [];
						}}
						class="gl-cat-btn"
						class:active={activeCategory === cat.name}
					>
						{CATEGORY_LABELS[cat.name] ?? cat.name}
					</button>
				{/each}
			</div>

			<div class="gl-term-scroll">
				{#if searchError}
					<p class="gl-error-msg">{searchError}</p>
				{:else if filteredTerms.length === 0}
					<p class="gl-empty-msg">No terms found.</p>
				{:else if searchQ.trim() && searchResults.length > 0}
					<div class="gl-list-pad">
						{#each searchResults as result (result.id)}
							<button
								type="button"
								onclick={() => selectTerm(result)}
								class="gl-search-card"
								class:selected={selectedTerm?.id === result.id}
							>
								<div class="gl-search-card-top">
									<div class="gl-search-card-text">
										<p class="gl-search-card-title">{result.term}</p>
										<p class="gl-search-card-def">{result.definition}</p>
									</div>
									<span class="gl-pill {CATEGORY_COLOR[result.category ?? 'general'] ?? CATEGORY_COLOR.general}">
										{result.matchType}
									</span>
								</div>
							</button>
						{/each}
					</div>
				{:else}
					{#each groupedByLetter as [letter, groupTerms]}
						<section class="gl-letter-group">
							<div class="gl-letter-head">{letter}</div>
							<div class="gl-list-pad">
								{#each groupTerms as term (term.id)}
									<GlossaryTermCard
										{term}
										variant="light"
										selected={selectedTerm?.id === term.id}
										onSelect={(id) => {
											const found = groupTerms.find((t) => t.id === id);
											if (found) selectTerm(found);
										}}
									/>
								{/each}
							</div>
						</section>
					{/each}
				{/if}
			</div>
		</aside>

		<!-- Center: Term Research Workspace -->
		<section class="gl-main" aria-label="Research Workspace">
			{#if !selectedTerm}
				<div class="gl-main-empty">
					<Icon name="yorha-glossary" size={32} />
					<h2>Select a term to inspect</h2>
					<p>The glossary is loaded, but no active term is selected yet.</p>
				</div>
			{:else}
				<div class="gl-main-head">
					<div class="gl-main-head-top">
						<div class="gl-main-title-col">
							<p class="gl-kicker">Research Workspace</p>
							<h2 class="gl-main-title">
								<span class="gl-section-glyph" aria-hidden="true">§</span>
								{selectedTerm.term}
							</h2>
							<div class="gl-main-badges">
								<span class="gl-pill {CATEGORY_COLOR[selectedTerm.category ?? 'general'] ?? CATEGORY_COLOR.general}">
									{CATEGORY_LABELS[selectedTerm.category ?? 'general'] ?? 'General'}
								</span>
								<span class="gl-meta-badge">
									{selectedTerm.jurisdiction ?? 'Federal/State'}
								</span>
							</div>
						</div>

						<div class="gl-mini-stats">
							<div class="gl-mini-stat">
								<span class="gl-mini-label">Corpus Hits</span>
								<span class="gl-mini-value">{termDefinitions.length}</span>
							</div>
							<div class="gl-mini-stat">
								<span class="gl-mini-label">Related Terms</span>
								<span class="gl-mini-value">{selectedTerm.relatedTerms.length}</span>
							</div>
							<div class="gl-mini-stat">
								<span class="gl-mini-label">Cited Sources</span>
								<span class="gl-mini-value">{selectedTerm.sources.length}</span>
							</div>
						</div>
					</div>

					<div class="gl-tabs" role="tablist" aria-label="Glossary term views">
						{#each researchTabs as tab}
							<button
								type="button"
								role="tab"
								aria-selected={activeTab === tab.id}
								onclick={() => {
									activeTab = tab.id as typeof activeTab;
								}}
								class="gl-tab"
								class:active={activeTab === tab.id}
							>
								{tab.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="gl-main-body">
					{#if activeTab === 'summary'}
						<div class="gl-callout-card">
							<p class="gl-section-label">Executive Summary</p>
							<p class="gl-prose-lg">{executiveSummary}</p>
						</div>

						<div class="gl-sub-grid">
							<div class="gl-content-card">
								<p class="gl-section-label">Official Definition</p>
								<p class="gl-prose">{selectedTerm.definition}</p>
							</div>

							<div class="gl-content-card">
								<p class="gl-section-label">Research Notes</p>
								<ul class="gl-notes-list">
									<li>Category coverage spans {uniqueCategoryCount} legal domains across the seeded glossary.</li>
									<li>{selectedDocuments.length > 0 ? `${selectedDocuments.length} document${selectedDocuments.length === 1 ? '' : 's'} in the indexed corpus reference this concept.` : 'No corpus document has been linked to this concept yet.'}</li>
									<li>{selectedTerm.sources.length > 0 ? `${selectedTerm.sources.length} cited source${selectedTerm.sources.length === 1 ? '' : 's'} are attached to the term for traceability.` : 'This term currently has no cited source metadata.'}</li>
								</ul>
							</div>
						</div>
					{:else if activeTab === 'definition'}
						<div class="gl-content-card">
							<p class="gl-section-label">Official Text</p>
							<p class="gl-prose-lg">{selectedTerm.definition}</p>
						</div>
					{:else if activeTab === 'corpus'}
						{#if termDefinitions.length > 0}
							<div class="gl-stack">
								{#each termDefinitions as def}
									<div class="gl-content-card">
										<div class="gl-excerpt-meta">
											{#if def.docId}
												<a href="/library/{def.docId}" class="gl-legal-link">
													{def.docTitle ?? 'Document'}
												</a>
											{:else}
												<span class="gl-excerpt-title">{def.docTitle ?? 'Document'}</span>
											{/if}
											{#if def.nodeHeading}
												<span aria-hidden="true">›</span>
												<span>{def.nodeHeading}</span>
											{/if}
											{#if def.sourceUrl}
												<a href={def.sourceUrl} target="_blank" rel="noreferrer" class="gl-legal-link">
													Official source ↗
												</a>
											{/if}
										</div>
										<p class="gl-prose">{def.definitionText}</p>
									</div>
								{/each}
							</div>
						{:else}
							<div class="gl-dashed-empty">
								No corpus excerpts are linked to this term yet. The glossary entry exists, but no in-corpus definition has been extracted.
							</div>
						{/if}
					{:else if activeTab === 'sources'}
						<div class="gl-content-card">
							<p class="gl-section-label">Cited Sources</p>
							{#if selectedTerm.sources.length > 0}
								<ul class="gl-source-list">
									{#each selectedTerm.sources as src}
										<li class="gl-source-item">
											{#if selectedTerm.sourceLinks.includes(src)}
												<a href={src} target="_blank" rel="noreferrer" class="gl-legal-link break-all">
													{src}
												</a>
											{:else}
												{src}
											{/if}
										</li>
									{/each}
								</ul>
							{:else}
								<p class="gl-empty-inline">No source metadata is attached to this term yet.</p>
							{/if}
						</div>
					{:else if activeTab === 'related'}
						<div class="gl-content-card">
							<p class="gl-section-label">Related Terms</p>
							{#if selectedTerm.relatedTerms.length > 0}
								<div class="gl-related-wrap">
									{#each selectedTerm.relatedTerms as related}
										{@const found = terms.find((t) => t.term.toLowerCase() === related.toLowerCase())}
										{#if found}
											<button
												type="button"
												onclick={() => selectTerm(found)}
												class="gl-related-btn"
											>
												{related}
											</button>
										{:else}
											<span class="gl-related-static">{related}</span>
										{/if}
									{/each}
								</div>
							{:else}
								<p class="gl-empty-inline">No related terms are linked to this entry.</p>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</section>

		<!-- Right Rail: Matter Data / Corpus Mentions / Cited Sources -->
		<aside class="gl-rail" aria-label="Reference metadata">
			<section class="gl-rail-card tint">
				<div class="gl-head compact">
					<h2 class="gl-head-title">Matter Data</h2>
				</div>
				{#if selectedTerm}
					<dl class="gl-dl">
						<div>
							<dt>Jurisdiction</dt>
							<dd>{selectedTerm.jurisdiction ?? 'Federal/State'}</dd>
						</div>
						<div>
							<dt>Category</dt>
							<dd>{CATEGORY_LABELS[selectedTerm.category ?? 'general'] ?? 'General'}</dd>
						</div>
						<div>
							<dt>Corpus Docs</dt>
							<dd>{selectedDocuments.length}</dd>
						</div>
						<div>
							<dt>Term ID</dt>
							<dd class="gl-mono-truncate" title={selectedTerm.id}>{selectedTerm.id}</dd>
						</div>
					</dl>
				{:else}
					<p class="gl-rail-empty">No term selected.</p>
				{/if}
			</section>

			<section class="gl-rail-card">
				<div class="gl-head compact">
					<h2 class="gl-head-title">Corpus Mentions</h2>
					<span class="gl-count-pill">{selectedDocuments.length}</span>
				</div>
				<div class="gl-rail-body">
					{#if selectedDocuments.length > 0}
						<ul class="gl-mention-list">
							{#each selectedDocuments as doc}
								<li class="gl-mention-item">
									{#if doc.docId}
										<a href="/library/{doc.docId}" class="gl-legal-link">
											{doc.docTitle ?? 'Document'}
										</a>
									{:else}
										<p class="gl-mention-title">{doc.docTitle ?? 'Document'}</p>
									{/if}
									{#if doc.nodeHeading}
										<p class="gl-mention-sub">{doc.nodeHeading}</p>
									{/if}
								</li>
							{/each}
						</ul>
					{:else}
						<p class="gl-rail-empty">No linked corpus mentions yet.</p>
					{/if}
				</div>
			</section>

			<section class="gl-rail-card">
				<div class="gl-head compact">
					<h2 class="gl-head-title">Cited Sources</h2>
					<span class="gl-count-pill">{selectedTerm?.sources.length ?? 0}</span>
				</div>
				<div class="gl-rail-body">
					{#if selectedTerm && selectedTerm.sources.length > 0}
						<ul class="gl-rail-sources">
							{#each selectedTerm.sources as src}
								<li>{src}</li>
							{/each}
						</ul>
					{:else}
						<p class="gl-rail-empty">No citations recorded.</p>
					{/if}
				</div>
			</section>
		</aside>
	</div>
</div>

<style>
	/* ── Workspace shell ── */
	.gl-page {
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
	.gl-hero {
		background: #1A1917;
		border-bottom: 1px solid #1A1917;
		box-shadow: inset 0 -2px 0 #C9A86A;
		padding: 0.95rem 1.75rem 0.85rem;
		color: #FAF8F3;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}
	.gl-hero-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.gl-hero-brand {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
		flex: 1 1 18rem;
	}
	.gl-hero-emblem {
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
	.gl-hero-titles {
		min-width: 0;
	}
	.gl-hero-kicker {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.16em;
		color: #C9A86A;
	}
	.gl-page .gl-hero .gl-hero-title {
		margin: 0.1rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.35rem;
		font-weight: 700;
		line-height: 1.2;
		color: #FAF8F3;
		overflow-wrap: anywhere;
		white-space: normal;
	}

	.gl-hero-controls {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.gl-search-wrap {
		position: relative;
		width: 17rem;
		max-width: 100%;
	}
	.gl-hero-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.44rem 1.9rem 0.44rem 0.7rem;
		border-radius: 2px;
		border: 1px solid rgba(201, 168, 106, 0.5);
		background: #262320;
		color: #FAF8F3;
		font-size: 0.82rem;
		box-shadow: none;
	}
	.gl-hero-input::placeholder {
		color: #B8AFA0;
	}
	.gl-hero-input:focus {
		outline: none;
		border-color: #C9A86A;
		background: #2E2A26;
	}
	.gl-spinner {
		position: absolute;
		right: 0.55rem;
		top: 50%;
		transform: translateY(-50%);
		width: 0.85rem;
		height: 0.85rem;
		border: 2px solid rgba(201, 168, 106, 0.75);
		border-top-color: transparent;
		border-radius: 9999px;
		animation: gl-spin 0.8s linear infinite;
	}
	.gl-clear-btn {
		position: absolute;
		right: 0.45rem;
		top: 50%;
		transform: translateY(-50%);
		background: none;
		border: 0;
		color: #C9A86A;
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
		padding: 0 0.15rem;
	}
	@keyframes gl-spin {
		to { transform: translateY(-50%) rotate(360deg); }
	}

	.gl-hero-btn {
		padding: 0.44rem 0.75rem;
		border-radius: 2px;
		border: 1px solid rgba(250, 248, 243, 0.35);
		background: transparent;
		color: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		cursor: pointer;
		box-shadow: none;
	}
	.gl-hero-btn:hover {
		border-color: #C9A86A;
		color: #C9A86A;
	}
	.gl-hero-btn.primary {
		background: #C9A86A;
		border-color: #C9A86A;
		color: #1A1917;
	}
	.gl-hero-btn.primary:hover {
		background: #D8BB80;
		color: #1A1917;
	}

	.gl-hero-bottom {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		border-top: 1px solid rgba(250, 248, 243, 0.14);
		padding-top: 0.55rem;
	}
	.gl-breadcrumb {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.65rem;
		color: #C7BEB0;
	}
	.gl-crumb-active {
		color: #FAF8F3;
		font-weight: 700;
	}
	.gl-hero-stats {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		margin: 0;
	}
	.gl-hero-stats > div {
		display: flex;
		align-items: baseline;
		gap: 0.3rem;
	}
	.gl-hero-stats dt {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: #C9A86A;
	}
	.gl-hero-stats dd {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.75rem;
		font-weight: 700;
		color: #FAF8F3;
		font-variant-numeric: tabular-nums;
	}

	/* ── 3-column workspace ── */
	.gl-workspace {
		display: grid;
		grid-template-columns: 290px minmax(0, 1fr) 270px;
		gap: 1rem;
		align-items: start;
		padding: 1.25rem 1.75rem 0;
		min-width: 0;
	}

	/* ── Shared flat card headers ── */
	.gl-head {
		padding: 0.75rem 0.9rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
	}
	.gl-head.compact {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.6rem 0.85rem;
	}
	.gl-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.gl-head-title {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: #141312;
	}
	.gl-head-sub {
		margin: 0.25rem 0 0;
		font-size: 0.72rem;
		line-height: 1.4;
		color: #6B6150;
	}
	.gl-count-pill {
		padding: 0.1rem 0.4rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		color: #141312;
		font-variant-numeric: tabular-nums;
	}

	/* ── Left: Explorer ── */
	.gl-explorer {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		overflow: hidden;
		min-width: 0;
	}
	.gl-cat-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0.65rem 0.75rem;
		border-bottom: 1px solid #1A1917;
		background: #FAF8F3;
	}
	.gl-cat-btn {
		padding: 0.22rem 0.5rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		cursor: pointer;
		box-shadow: none;
	}
	.gl-cat-btn:hover {
		border-color: #67140F;
		color: #67140F;
	}
	.gl-cat-btn.active {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}

	.gl-term-scroll {
		max-height: calc(100vh - 15rem);
		overflow-y: auto;
	}
	.gl-letter-group {
		border-bottom: 1px solid rgba(26, 25, 23, 0.18);
	}
	.gl-letter-group:last-child {
		border-bottom: 0;
	}
	.gl-letter-head {
		position: sticky;
		top: 0;
		z-index: 2;
		padding: 0.3rem 0.75rem;
		background: #F4F1EA;
		border-bottom: 1px solid rgba(26, 25, 23, 0.2);
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.64rem;
		font-weight: 700;
		letter-spacing: 0.14em;
		color: #6B6150;
	}
	.gl-list-pad {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.55rem;
	}

	.gl-search-card {
		width: 100%;
		text-align: left;
		padding: 0.65rem 0.75rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #141312;
		cursor: pointer;
		box-shadow: none;
	}
	.gl-search-card:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}
	.gl-search-card.selected {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}
	.gl-search-card-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.gl-search-card-text {
		flex: 1;
		min-width: 0;
	}
	.gl-search-card-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.85rem;
		font-weight: 700;
		color: inherit;
	}
	.gl-search-card-def {
		margin: 0.2rem 0 0;
		font-size: 0.72rem;
		line-height: 1.4;
		color: #483D36;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.gl-search-card.selected .gl-search-card-def {
		color: #D8D1C2;
	}

	.gl-error-msg {
		margin: 0;
		padding: 0.9rem;
		font-size: 0.78rem;
		color: #991B1B;
		font-weight: 600;
	}
	.gl-empty-msg {
		margin: 0;
		padding: 1.25rem 0.9rem;
		font-size: 0.8rem;
		color: #6B6150;
	}

	/* ── Center Workspace ── */
	.gl-main {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		overflow: hidden;
		min-width: 0;
	}
	.gl-main-empty {
		padding: 4rem 1.5rem;
		text-align: center;
		color: #6B6150;
	}
	.gl-main-empty h2 {
		margin: 0.75rem 0 0.25rem;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.1rem;
		color: #141312;
	}
	.gl-main-empty p {
		margin: 0;
		font-size: 0.82rem;
	}

	.gl-main-head {
		padding: 1rem 1.15rem 0.85rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
	}
	.gl-main-head-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.gl-main-title-col {
		min-width: 0;
		flex: 1 1 14rem;
	}
	.gl-kicker {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.16em;
		color: #6B6150;
	}
	.gl-main-title {
		margin: 0.25rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.45rem;
		font-weight: 700;
		line-height: 1.25;
		color: #141312;
		overflow-wrap: anywhere;
	}
	.gl-section-glyph {
		color: #67140F;
		margin-right: 0.2rem;
	}
	.gl-main-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: 0.6rem;
	}
	.gl-meta-badge {
		padding: 0.14rem 0.45rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: #342D26;
	}

	.gl-mini-stats {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.45rem;
		min-width: 17rem;
	}
	.gl-mini-stat {
		padding: 0.5rem 0.65rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
	}
	.gl-mini-label {
		display: block;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.56rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #6B6150;
	}
	.gl-mini-value {
		display: block;
		margin-top: 0.15rem;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.15rem;
		font-weight: 700;
		color: #141312;
		font-variant-numeric: tabular-nums;
	}

	.gl-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-top: 0.9rem;
		padding-top: 0.75rem;
		border-top: 1px solid rgba(26, 25, 23, 0.22);
	}
	.gl-tab {
		padding: 0.35rem 0.7rem;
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
	.gl-tab:hover {
		background: #EBE6DA;
		border-color: #67140F;
	}
	.gl-tab.active {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}

	.gl-main-body {
		padding: 1.1rem 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.gl-callout-card {
		background: #F4F1EA;
		border: 1px solid #1A1917;
		border-left: 3px solid #67140F;
		border-radius: 2px;
		padding: 1rem 1.1rem;
		box-shadow: none;
	}
	.gl-sub-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.85rem;
	}
	.gl-content-card {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		padding: 0.95rem 1.05rem;
		box-shadow: none;
	}
	.gl-section-label {
		margin: 0 0 0.5rem;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.14em;
		color: #6B6150;
	}
	.gl-prose-lg {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.98rem;
		line-height: 1.68;
		color: #141312;
	}
	.gl-prose {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.88rem;
		line-height: 1.62;
		color: #24211D;
	}
	.gl-notes-list {
		margin: 0;
		padding-left: 1.1rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		font-size: 0.84rem;
		line-height: 1.5;
		color: #342D26;
	}
	.gl-notes-list li::marker {
		color: #67140F;
	}

	.gl-stack {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}
	.gl-excerpt-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		margin-bottom: 0.5rem;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.66rem;
		color: #6B6150;
	}
	.gl-excerpt-title {
		font-weight: 700;
		color: #141312;
	}
	.gl-legal-link {
		color: #67140F;
		font-weight: 700;
		text-decoration: underline;
		text-decoration-color: rgba(103, 20, 15, 0.35);
		text-underline-offset: 2px;
	}
	.gl-legal-link:hover {
		color: #141312;
		text-decoration-color: #141312;
	}
	.gl-dashed-empty {
		border: 1px dashed #1A1917;
		border-radius: 2px;
		background: #F4F1EA;
		padding: 1.25rem;
		font-size: 0.84rem;
		line-height: 1.6;
		color: #483D36;
	}
	.gl-source-list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.gl-source-item {
		padding: 0.55rem 0.75rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #F4F1EA;
		font-size: 0.82rem;
		color: #141312;
	}
	.gl-empty-inline {
		margin: 0;
		font-size: 0.82rem;
		color: #6B6150;
	}
	.gl-related-wrap {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
	}
	.gl-related-btn {
		padding: 0.35rem 0.65rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #67140F;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		box-shadow: none;
	}
	.gl-related-btn:hover {
		background: #1A1917;
		color: #FAF8F3;
	}
	.gl-related-static {
		padding: 0.35rem 0.65rem;
		border-radius: 2px;
		border: 1px solid rgba(26, 25, 23, 0.35);
		background: #F4F1EA;
		color: #6B6150;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.72rem;
	}

	/* ── Right Rail ── */
	.gl-rail {
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
		min-width: 0;
	}
	.gl-rail-card {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		overflow: hidden;
	}
	.gl-rail-card.tint {
		background: #F4F1EA;
	}
	.gl-rail-body {
		padding: 0.75rem 0.85rem;
	}
	.gl-dl {
		margin: 0;
		padding: 0.75rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		font-size: 0.78rem;
	}
	.gl-dl > div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.6rem;
	}
	.gl-dl dt {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.6rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #6B6150;
		flex-shrink: 0;
	}
	.gl-dl dd {
		margin: 0;
		text-align: right;
		font-weight: 600;
		color: #141312;
	}
	.gl-mono-truncate {
		max-width: 135px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.66rem;
		color: #483D36;
	}
	.gl-mention-list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.gl-mention-item {
		padding: 0.55rem 0.65rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #F4F1EA;
		font-size: 0.78rem;
	}
	.gl-mention-title {
		margin: 0;
		font-weight: 700;
		color: #141312;
	}
	.gl-mention-sub {
		margin: 0.2rem 0 0;
		font-size: 0.68rem;
		color: #6B6150;
	}
	.gl-rail-sources {
		margin: 0;
		padding-left: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.76rem;
		line-height: 1.45;
		color: #342D26;
	}
	.gl-rail-empty {
		margin: 0;
		padding: 0.75rem 0.85rem;
		font-size: 0.76rem;
		color: #6B6150;
	}
	.gl-rail-body .gl-rail-empty {
		padding: 0;
	}

	/* ── Desaturated flat 1px 2px editorial category pills ── */
	.gl-pill {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		padding: 0.14rem 0.45rem;
		border-radius: 2px;
		border: 1px solid;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}
	.gl-cat-civil,
	.gl-cat-corporate,
	.gl-cat-ip { background: #EEF2F6; color: #2B4162; border-color: #2B4162; }
	.gl-cat-constitutional,
	.gl-cat-property,
	.gl-cat-administrative { background: #F1EDF4; color: #543864; border-color: #543864; }
	.gl-cat-criminal,
	.gl-cat-criminal-defense,
	.gl-cat-cybercrime { background: #F7ECEB; color: #67140F; border-color: #67140F; }
	.gl-cat-evidence,
	.gl-cat-regulatory,
	.gl-cat-contract,
	.gl-cat-estate,
	.gl-cat-employment,
	.gl-cat-tort { background: #F8F2E6; color: #7A4F01; border-color: #7A4F01; }
	.gl-cat-procedure,
	.gl-cat-international { background: #EAF3F2; color: #135D58; border-color: #135D58; }
	.gl-cat-immigration,
	.gl-cat-environmental { background: #EBF4EE; color: #166534; border-color: #166534; }
	.gl-cat-family { background: #F5ECEF; color: #6B3448; border-color: #6B3448; }
	.gl-cat-general,
	.gl-cat-bankruptcy,
	.gl-cat-tax { background: #F0ECE3; color: #483D36; border-color: #483D36; }

	/* ── Responsive collapse ── */
	@media (max-width: 1280px) {
		.gl-workspace {
			grid-template-columns: 270px minmax(0, 1fr);
		}
		.gl-rail {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (max-width: 900px) {
		.gl-hero {
			padding: 0.85rem 1.1rem;
		}
		.gl-workspace {
			grid-template-columns: minmax(0, 1fr);
			padding: 1rem 1.1rem 0;
		}
		.gl-sub-grid,
		.gl-rail {
			grid-template-columns: minmax(0, 1fr);
		}
		.gl-mini-stats {
			min-width: 0;
			width: 100%;
		}
		.gl-term-scroll {
			max-height: 22rem;
		}
	}
</style>
