<script lang="ts">
	import { onMount } from 'svelte';
	import BinAtlasRegistryPanel from '$lib/components/reconstruction/BinAtlasRegistryPanel.svelte';
	import CatalogMiniPreview3D from '$lib/components/reconstruction/CatalogMiniPreview3D.svelte';
	import CatalogTextureLodPreview from '$lib/components/reconstruction/CatalogTextureLodPreview.svelte';
	import { PROCEDURAL_MATERIAL_BANK_V1 } from '$lib/spatial/procedural-material-bank-v1.js';
	import type { ShaderSpec } from '$lib/gpu/shader-registry.js';
	import {
		CATALOG_KIND_META_V1,
		CATALOG_KIND_ORDER_V1,
		buildCatalogExportPayloadV1,
		buildCatalogSearchUrlV1,
		computeOverallCatalogCountV1,
		formatCodePreviewLinesV1,
		resolveCatalogGlslPresetV1,
		resolveCatalogShaderSpecV1,
		resolveCatalogWgslFileV1,
		sortCatalogHitsV1,
		summarizeMetaChipsV1,
		supportsCatalogMiniPreview3D,
		type CatalogGlslPresetV1,
		type CatalogHitViewV1,
		type CatalogKindV1,
		type CatalogSearchResponseViewV1,
		type CatalogSortV1,
		type CatalogSourceV1,
		type CatalogWgslFileSourceV1
	} from '$lib/reconstruction/catalog-search-view-v1.js';
	import {
		VIEWPORT_SHADER_DROP_MIME_V1,
		resolveDropPayloadFromCatalogHitV1,
		serializeViewportShaderDropV1
	} from '$lib/reconstruction/viewport-shader-drop-v1.js';

	function handleCatalogHitDragStart(event: DragEvent, hit: CatalogHitViewV1) {
		const payload = resolveDropPayloadFromCatalogHitV1(hit);
		if (!payload || !event.dataTransfer) return;
		event.dataTransfer.setData(VIEWPORT_SHADER_DROP_MIME_V1, serializeViewportShaderDropV1(payload));
		event.dataTransfer.effectAllowed = 'copy';
	}

	let searchQuery = $state('');
	let selectedKind = $state<CatalogKindV1 | 'all'>('all');
	let selectedSource = $state<CatalogSourceV1>('static');
	let sortBy = $state<CatalogSortV1>('relevance');
	let limit = $state(40);

	let rawHits = $state<CatalogHitViewV1[]>([]);
	let countsByKind = $state<Partial<Record<CatalogKindV1, number>>>({});
	let totalMatching = $state(0);
	let lastLatencyMs = $state<number | null>(null);
	let lastQueryExecuted = $state('');
	let lastKindExecuted = $state<CatalogKindV1 | 'all'>('all');
	let lastSourceExecuted = $state<CatalogSourceV1>('static');
	let errorMessage = $state<string | null>(null);
	let isSearching = $state(false);
	let hasLoaded = $state(false);

	let selectedHit = $state<CatalogHitViewV1 | null>(null);
	let detailDialog = $state<HTMLDialogElement | null>(null);
	let copyNotice = $state<string | null>(null);
	let activeRequestId = 0;

	const sortedHits = $derived(sortCatalogHitsV1(rawHits, sortBy));
	const overallCount = $derived(computeOverallCatalogCountV1(countsByKind));
	const selectedShaderSpec = $derived<ShaderSpec | null>(
		selectedHit ? resolveCatalogShaderSpecV1(selectedHit.id) : null
	);
	const selectedWgslFile = $derived<CatalogWgslFileSourceV1 | null>(
		selectedHit ? resolveCatalogWgslFileV1(selectedHit.id) : null
	);
	const selectedGlslPreset = $derived<CatalogGlslPresetV1 | null>(
		selectedHit ? resolveCatalogGlslPresetV1(selectedHit.id) : null
	);
	const selectedWgslText = $derived(selectedWgslFile?.source ?? selectedShaderSpec?.source.trim() ?? null);
	const selectedKindMeta = $derived(selectedHit ? CATALOG_KIND_META_V1[selectedHit.kind] : null);
	const selectedTexture = $derived.by(() => {
		const hit = selectedHit;
		return hit?.kind === 'texture'
			? PROCEDURAL_MATERIAL_BANK_V1.find((material) => 'texture:' + material.id === hit.id)
			: undefined;
	});

	async function performSearch() {
		const reqId = ++activeRequestId;
		isSearching = true;
		errorMessage = null;
		const url = buildCatalogSearchUrlV1({
			q: searchQuery,
			kind: selectedKind,
			source: selectedSource,
			limit
		});
		const start = performance.now();
		try {
			const response = await fetch(url);
			const data = (await response.json()) as CatalogSearchResponseViewV1;
			if (reqId !== activeRequestId) return;
			lastLatencyMs = Math.round((performance.now() - start) * 10) / 10;
			lastQueryExecuted = data.query ?? searchQuery.trim();
			lastKindExecuted = selectedKind;
			lastSourceExecuted = data.source ?? selectedSource;
			countsByKind = data.countsByKind ?? {};
			totalMatching = typeof data.total === 'number' ? data.total : 0;
			rawHits = Array.isArray(data.hits) ? data.hits : [];
			errorMessage = data.ok ? null : (data.error ?? 'Catalog search returned an error.');
		} catch (err) {
			if (reqId !== activeRequestId) return;
			lastLatencyMs = Math.round((performance.now() - start) * 10) / 10;
			rawHits = [];
			totalMatching = 0;
			errorMessage = err instanceof Error ? err.message : 'Unable to reach catalog-search API.';
		} finally {
			if (reqId === activeRequestId) {
				isSearching = false;
				hasLoaded = true;
			}
		}
	}

	function selectKindFilter(kind: CatalogKindV1 | 'all') {
		selectedKind = kind;
		void performSearch();
	}

	function clearFilters() {
		searchQuery = '';
		selectedKind = 'all';
		selectedSource = 'static';
		sortBy = 'relevance';
		limit = 40;
		void performSearch();
	}

	function openDetail(hit: CatalogHitViewV1) {
		selectedHit = hit;
		copyNotice = null;
		detailDialog?.showModal();
	}

	function openBundledModelViewer() {
		openDetail({
			id: 'blueprint:sedan_140t',
			kind: 'blueprint',
			label: 'Bundled 3D Model Viewer',
			summary: 'Pick any of the 12 verified static .glb / .obj models from the dropdown or load a local .glb / .gltf / .obj / .fbx file.',
			source: 'static',
			score: 0,
			meta: {}
		});
	}

	function closeDetail() {
		detailDialog?.close();
		selectedHit = null;
		copyNotice = null;
	}

	function handleDialogClick(event: MouseEvent) {
		if (event.target === detailDialog) closeDetail();
	}

	async function copyText(text: string, label: string) {
		try {
			await navigator.clipboard.writeText(text);
			copyNotice = `${label} copied.`;
		} catch {
			copyNotice = `Clipboard unavailable for ${label}.`;
		}
	}

	function exportResults() {
		const payload = buildCatalogExportPayloadV1({
			query: lastQueryExecuted,
			kind: selectedKind,
			source: selectedSource,
			sortBy,
			latencyMs: lastLatencyMs,
			total: totalMatching,
			countsByKind,
			results: sortedHits
		});
		const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `catalog_search_results_${new Date().toISOString().slice(0, 10)}.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	}

	onMount(() => {
		const params = new URLSearchParams(window.location.search);
		searchQuery = (params.get('q') ?? '').slice(0, 200);
		const kind = CATALOG_KIND_ORDER_V1.find((entry) => entry === params.get('kind'));
		if (kind) selectedKind = kind;
		if (params.get('viewer') === 'glb') openBundledModelViewer();
		void performSearch();
	});
</script>

<svelte:head>
	<title>3D Catalog &amp; Shader Search</title>
	<meta
		name="description"
		content="Search shaders, procedural textures, parametric primitives, asset blueprints, world environments, and scene ontology concepts."
	/>
</svelte:head>

<div class="catalog-page">
	<header class="masthead">
		<div class="masthead-left">
			<span class="eyebrow">UNIFIED CATALOG &amp; SHADER INDEX · DETERMINISTIC SCORING</span>
			<h1 class="masthead-title">Catalog &amp; Shader Search</h1>
			<p class="subtitle">
				Find shaders, scene assets, and procedural textures. Inspect WGSL or preview and download indexed texture LODs.
			</p>
		</div>
		<div class="masthead-actions">
			<button type="button" class="nav-btn" onclick={openBundledModelViewer}>3D Viewer (12)</button>
			<a class="nav-btn" href="/demos/shader-lab">Shader Lab</a>
			<a class="nav-btn" href="/demos/scene-encoder">Scene Encoder</a>
			<button
				type="button"
				class="nav-btn nav-btn-accent"
				onclick={exportResults}
				disabled={sortedHits.length === 0}
			>
				Export JSON
			</button>
		</div>
	</header>

	<section class="stats-strip" aria-label="Catalog counts by owner">
		<button
			type="button"
			class="stat-cell"
			class:active={selectedKind === 'all'}
			onclick={() => selectKindFilter('all')}
		>
			<span class="stat-value">{hasLoaded ? overallCount : '—'}</span>
			<span class="stat-label">All Matches</span>
			<span class="stat-sub">6 sources</span>
		</button>
		{#each CATALOG_KIND_ORDER_V1 as kind (kind)}
			{@const meta = CATALOG_KIND_META_V1[kind]}
			<button
				type="button"
				class="stat-cell"
				class:active={selectedKind === kind}
				onclick={() => selectKindFilter(kind)}
			>
				<span class="stat-value">{hasLoaded ? (countsByKind[kind] ?? 0) : '—'}</span>
				<span class="stat-label">{meta.shortLabel}</span>
				<span class="stat-sub">{kind === 'ontology' ? 'pa:* concepts' : meta.kind.replace('_', ' ')}</span>
			</button>
		{/each}
	</section>

	<section class="search-panel" aria-label="Search and filter controls">
		<form
			class="search-bar"
			onsubmit={(e) => {
				e.preventDefault();
				void performSearch();
			}}
		>
			<label class="sr-only" for="catalog-query">Search query</label>
			<input
				id="catalog-query"
				type="text"
				class="search-input"
				placeholder="Search shaders, textures, primitives, blueprints, or pa:* concepts..."
				bind:value={searchQuery}
			/>
			<button type="submit" class="action-btn primary" disabled={isSearching}>
				{isSearching ? 'Searching...' : 'Search'}
			</button>
			<button type="button" class="action-btn" onclick={clearFilters}>Clear Filters</button>
		</form>

		<div class="filters-row">
			<label class="filter-field">
				<span>Kind</span>
				<select bind:value={selectedKind} onchange={() => void performSearch()}>
					<option value="all">All kinds</option>
					{#each CATALOG_KIND_ORDER_V1 as kind (kind)}
						<option value={kind}>{CATALOG_KIND_META_V1[kind].label}</option>
					{/each}
				</select>
			</label>

			<label class="filter-field">
				<span>Source</span>
				<select bind:value={selectedSource} onchange={() => void performSearch()}>
					<option value="static">Static Registries</option>
					<option value="pg">Live PostgreSQL 18.7</option>
				</select>
			</label>

			<label class="filter-field">
				<span>Sort (client)</span>
				<select bind:value={sortBy}>
					<option value="relevance">Deterministic Score</option>
					<option value="id">Identifier (A–Z)</option>
					<option value="kind">Owner Kind</option>
				</select>
			</label>

			<label class="filter-field">
				<span>Limit</span>
				<select bind:value={limit} onchange={() => void performSearch()}>
					<option value={20}>20</option>
					<option value={40}>40</option>
					<option value={100}>100</option>
					<option value={200}>200</option>
				</select>
			</label>
		</div>
	</section>

	{#if errorMessage}
		<div class="error-banner" role="alert">
			<strong>API Notice:</strong> {errorMessage}
		</div>
	{/if}

	<section class="results-section" aria-label="Search results">
		<div class="results-header">
			<div class="results-summary">
				<h2>Results</h2>
				<span class="meta-line">
					{#if isSearching}
						Loading <strong>{CATALOG_KIND_META_V1[selectedKind]?.shortLabel ?? 'all'}</strong> ({selectedSource})...
					{:else}
						Showing <strong>{sortedHits.length}</strong> of <strong>{totalMatching}</strong>
						{#if lastKindExecuted !== 'all'}
							in <strong>{CATALOG_KIND_META_V1[lastKindExecuted].shortLabel}</strong>
						{/if}
						· Source: <code>{lastSourceExecuted}</code>
						{#if lastLatencyMs !== null}
							· {lastLatencyMs} ms
						{/if}
					{/if}
				</span>
			</div>
			{#if lastQueryExecuted}
				<span class="query-chip">q: "{lastQueryExecuted}"</span>
			{/if}
		</div>

		{#if isSearching && !hasLoaded}
			<div class="empty-state">Loading catalog index...</div>
		{:else if sortedHits.length === 0}
			<div class="empty-state">
				<p>No catalog entries matched the current filters.</p>
				<button type="button" class="action-btn" onclick={clearFilters}>Reset Filters</button>
			</div>
		{:else}
			<div class="results-grid dossier-masonry">
				{#each sortedHits as hit (hit.id)}
					{@const kindMeta = CATALOG_KIND_META_V1[hit.kind]}
					{@const wgslFile = resolveCatalogWgslFileV1(hit.id)}
					{@const wgsl = resolveCatalogShaderSpecV1(hit.id)}
					{@const wgslPreview = wgslFile?.source ?? wgsl?.source ?? null}
					{@const glsl = wgslPreview ? null : resolveCatalogGlslPresetV1(hit.id)}
					{@const chips = summarizeMetaChipsV1(hit.meta, 3)}
					<button
						type="button"
						class="catalog-card dossier-masonry-item"
						draggable={hit.kind === 'shader' || hit.kind === 'texture'}
						ondragstart={(event) => handleCatalogHitDragStart(event, hit)}
						onclick={() => openDetail(hit)}
					>
						<div class="card-top">
							<span
								class="kind-badge"
								style:background={kindMeta.badgeBg}
								style:color={kindMeta.badgeText}
							>
								{kindMeta.shortLabel}
							</span>
							<span class="score-badge">
								{lastQueryExecuted ? `Score ${hit.score}` : hit.source}
							</span>
						</div>

						<h3 class="card-title">{hit.label}</h3>
						<code class="card-id">{hit.id}</code>
						<p class="card-summary">{hit.summary}</p>

						{#if chips.length > 0}
							<div class="chip-row">
								{#each chips as chip (chip.key)}
									<span class="meta-chip">{chip.key}: {chip.value}</span>
								{/each}
							</div>
						{/if}

						{#if wgslPreview}
							<pre class="code-preview"><code>{formatCodePreviewLinesV1(wgslPreview, 5)}</code></pre>
						{:else if glsl}
							<pre class="code-preview"><code>{formatCodePreviewLinesV1(glsl.fragmentSource, 5)}</code></pre>
						{/if}

						<div class="card-footer">
							<span class="source-tag">{hit.source}</span>
							<span class="inspect-link">{wgslPreview ? (wgslFile?.language === 'glsl' ? 'Inspect GLSL →' : 'Inspect WGSL →') : glsl ? 'Inspect GLSL →' : 'Inspect →'}</span>
						</div>
					</button>
				{/each}
			</div>
		{/if}
	</section>

	<BinAtlasRegistryPanel />

	<dialog
		bind:this={detailDialog}
		class="detail-dialog"
		onclick={handleDialogClick}
		onclose={() => {
			selectedHit = null;
			copyNotice = null;
		}}
	>
		{#if selectedHit && selectedKindMeta}
			<div class="dialog-header">
				<div>
					<span
						class="kind-badge"
						style:background={selectedKindMeta.badgeBg}
						style:color={selectedKindMeta.badgeText}
					>
						{selectedKindMeta.label}
					</span>
					<h2>{selectedHit.label}</h2>
					<code class="dialog-id">{selectedHit.id}</code>
				</div>
				<button type="button" class="close-btn" onclick={closeDetail} aria-label="Close detail view">
					×
				</button>
			</div>

			<div class="dialog-body">
				<p class="dialog-summary">{selectedHit.summary}</p>

				{#if selectedTexture}
					{#key selectedTexture.id}
						<CatalogTextureLodPreview material={selectedTexture} />
					{/key}
					{#if selectedTexture.id === 'ocean_swell'}
						<CatalogMiniPreview3D hit={selectedHit} initialFxMode="ocean" />
						<p>Ocean reference: <a href="https://github.com/ajtaji/PureMetal-N64-Demo-Cartridges/tree/main/Ocean" target="_blank" rel="noopener noreferrer">PureMetal Ocean</a></p>
					{/if}
				{:else if supportsCatalogMiniPreview3D(selectedHit)}
					<CatalogMiniPreview3D hit={selectedHit} />
				{/if}

				<div class="detail-meta-grid">
					<div class="detail-cell">
						<span class="detail-label">Source Owner</span>
						<code>{selectedHit.source}</code>
					</div>
					<div class="detail-cell">
						<span class="detail-label">Deterministic Score</span>
						<span>{selectedHit.score}</span>
					</div>
					{#if selectedShaderSpec}
						<div class="detail-cell">
							<span class="detail-label">Workgroup</span>
							<code>[{selectedShaderSpec.workgroupSize.join(', ')}]</code>
						</div>
						<div class="detail-cell">
							<span class="detail-label">Vector Dim</span>
							<span>{selectedShaderSpec.vectorDim || 'variable'}</span>
						</div>
					{/if}
					{#if selectedShaderSpec?.specRef}
						<div class="detail-cell">
							<span class="detail-label">Spec Reference</span>
							<span>{selectedShaderSpec.specRef}</span>
						</div>
					{/if}
					{#if selectedShaderSpec?.cudaMirror}
						<div class="detail-cell">
							<span class="detail-label">CUDA / Reference Mirror</span>
							<code>{selectedShaderSpec.cudaMirror}</code>
						</div>
					{/if}
				</div>

				{#if Object.keys(selectedHit.meta).length > 0}
					<section class="dialog-section">
						<h3>Metadata</h3>
						<pre class="code-block"><code>{JSON.stringify(selectedHit.meta, null, 2)}</code></pre>
					</section>
				{/if}

				{#if selectedShaderSpec}
					<section class="dialog-section">
						<h3>Buffer Bindings ({selectedShaderSpec.bindings.length})</h3>
						<div class="table-wrap">
							<table class="bindings-table">
								<thead>
									<tr>
										<th>@binding</th>
										<th>Type</th>
										<th>Name</th>
										<th>Description</th>
									</tr>
								</thead>
								<tbody>
									{#each selectedShaderSpec.bindings as b (b.binding)}
										<tr>
											<td><code>{b.binding}</code></td>
											<td><code>{b.type}</code></td>
											<td><code>{b.name}</code></td>
											<td>{b.description}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</section>
				{/if}

				{#if selectedWgslText}
					<section class="dialog-section">
						<div class="section-head">
							<h3>{selectedWgslFile?.language === 'glsl' ? 'GLSL Source' : 'WGSL Source'}</h3>
							<div class="head-right">
								{#if selectedWgslFile}
									<code class="preset-path">{selectedWgslFile.sourcePath}</code>
								{/if}
								<button
									type="button"
									class="action-btn"
									onclick={() => copyText(selectedWgslText, 'Shader source')}
								>
									Copy source
								</button>
							</div>
						</div>
						<pre class="code-block wgsl-block"><code>{selectedWgslText}</code></pre>
					</section>
				{/if}

				{#if selectedGlslPreset}
					<section class="dialog-section">
						<div class="section-head">
							<h3>GLSL Preset Uniforms ({selectedGlslPreset.lookKey})</h3>
							<code class="preset-path">{selectedGlslPreset.sourcePath}</code>
						</div>
						<pre class="code-block"><code>{JSON.stringify(selectedGlslPreset.uniforms, null, 2)}</code></pre>
					</section>

					<section class="dialog-section">
						<div class="section-head">
							<h3>GLSL Fragment Shader</h3>
							<button
								type="button"
								class="action-btn"
								onclick={() => copyText(selectedGlslPreset.fragmentSource, 'GLSL fragment shader')}
							>
								Copy Fragment GLSL
							</button>
						</div>
						<pre class="code-block wgsl-block"><code>{selectedGlslPreset.fragmentSource}</code></pre>
					</section>

					<section class="dialog-section">
						<div class="section-head">
							<h3>GLSL Vertex Shader</h3>
							<button
								type="button"
								class="action-btn"
								onclick={() => copyText(selectedGlslPreset.vertexSource, 'GLSL vertex shader')}
							>
								Copy Vertex GLSL
							</button>
						</div>
						<pre class="code-block"><code>{selectedGlslPreset.vertexSource}</code></pre>
					</section>
				{/if}

				<div class="dialog-actions">
					<button
						type="button"
						class="action-btn"
						onclick={() => copyText(selectedHit!.id, 'ID')}
					>
						Copy ID
					</button>
					<button
						type="button"
						class="action-btn"
						onclick={() => copyText(JSON.stringify(selectedHit, null, 2), 'Entry JSON')}
					>
						Copy JSON
					</button>
					{#if selectedKindMeta.routeHref && selectedKindMeta.routeLabel}
						<a class="action-btn primary link-btn" href={selectedKindMeta.routeHref}>
							{selectedKindMeta.routeLabel} →
						</a>
					{/if}
					{#if copyNotice}
						<span class="copy-notice" role="status">{copyNotice}</span>
					{/if}
				</div>
			</div>
		{/if}
	</dialog>
</div>

<style>
	.catalog-page {
		min-height: 100vh;
		padding: 1.25rem 1.5rem 2.5rem;
		background: var(--dossier-bg-workspace, #ece7dc);
		color: var(--dossier-text-main, #141312);
		font-family: Georgia, 'Century Schoolbook', serif;
		overflow-x: hidden;
		box-sizing: border-box;
	}

	:where(.catalog-page) button {
		font: inherit;
		color: inherit;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
	}

	.catalog-page .masthead {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-end;
		gap: 1rem;
		padding: 1.25rem 1.5rem;
		background: var(--dossier-bg-dark, #161412) !important;
		color: var(--dossier-text-light, #faf4ec) !important;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
	}

	.catalog-page .masthead .eyebrow {
		display: block;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		color: var(--dossier-gold, #c9a86a) !important;
		margin-bottom: 0.35rem;
	}

	.catalog-page .masthead .masthead-title {
		margin: 0;
		font-family: 'Cinzel', 'Cormorant Garamond', Georgia, serif;
		font-size: 1.65rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: #faf4ec !important;
		-webkit-text-fill-color: #faf4ec !important;
	}

	.catalog-page .masthead .subtitle {
		margin: 0.35rem 0 0;
		max-width: 68ch;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.85rem;
		line-height: 1.45;
		color: #e6ddd0 !important;
	}

	.masthead-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.catalog-page .masthead-actions .nav-btn {
		display: inline-flex;
		align-items: center;
		padding: 0.45rem 0.85rem;
		border: 1px solid #1a1917 !important;
		border-radius: 2px;
		background: #faf8f3 !important;
		color: #141312 !important;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.78rem;
		font-weight: 700;
		text-decoration: none;
		cursor: pointer;
	}

	.catalog-page .masthead-actions .nav-btn:hover:not(:disabled) {
		background: #ffffff !important;
		border-color: var(--dossier-gold-light, #ffe59a) !important;
		color: var(--dossier-crimson, #67140f) !important;
	}

	.catalog-page .masthead-actions .nav-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.catalog-page .masthead-actions .nav-btn-accent {
		background: var(--dossier-crimson, #67140f) !important;
		border-color: var(--dossier-gold, #c9a86a) !important;
		color: var(--dossier-gold-light, #ffe59a) !important;
	}

	.catalog-page .masthead-actions .nav-btn-accent:hover:not(:disabled) {
		background: #7c1812 !important;
		color: #ffffff !important;
	}

	.stats-strip {
		display: grid;
		grid-template-columns: repeat(8, minmax(0, 1fr));
		margin-top: 1rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #faf8f3;
		overflow: hidden;
	}

	.catalog-page .stats-strip .stat-cell {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.15rem;
		padding: 0.75rem 0.9rem;
		background: #faf8f3 !important;
		color: #141312 !important;
		border: none;
		border-right: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 0;
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.catalog-page .stats-strip .stat-cell:last-child {
		border-right: none;
	}

	.catalog-page .stats-strip .stat-cell:hover {
		background: #f0ebe0 !important;
	}

	.catalog-page .stats-strip .stat-cell.active {
		background: #161412 !important;
		color: #faf4ec !important;
		box-shadow: inset 0 -3px 0 #67140f;
	}

	.catalog-page .stats-strip .stat-cell.active .stat-value,
	.catalog-page .stats-strip .stat-cell.active .stat-label {
		color: #faf4ec !important;
	}

	.stat-value {
		font-family: 'Cinzel', Georgia, serif;
		font-size: 1.3rem;
		font-weight: 700;
		line-height: 1.1;
	}

	.stat-label {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.76rem;
		font-weight: 700;
	}

	.stat-sub {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.67rem;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.catalog-page .stats-strip .stat-cell.active .stat-sub {
		color: var(--dossier-gold-light, #ffe59a) !important;
	}

	.search-panel {
		margin-top: 1rem;
		padding: 0.9rem 1rem;
		background: #faf8f3;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
	}

	.search-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.search-input {
		flex: 1 1 280px;
		min-width: 0;
		padding: 0.55rem 0.75rem;
		background: #ffffff;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.88rem;
		color: #141312;
	}

	.action-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.48rem 0.85rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #f4f1ea;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}

	.action-btn:hover:not(:disabled) {
		background: #ffffff;
		border-color: var(--dossier-crimson, #67140f);
		color: var(--dossier-crimson, #67140f);
	}

	.action-btn.primary {
		background: var(--dossier-crimson, #67140f);
		border-color: var(--dossier-hairline, #1a1917);
		color: #faf4ec;
	}

	.action-btn.primary:hover:not(:disabled) {
		background: #7c1812;
		color: var(--dossier-gold-light, #ffe59a);
	}

	.link-btn {
		text-decoration: none;
	}

	.filters-row {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.65rem;
		margin-top: 0.75rem;
	}

	.filter-field {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.filter-field select {
		width: 100%;
		padding: 0.42rem 0.55rem;
		background: #ffffff;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.8rem;
		color: #141312;
	}

	.error-banner {
		margin-top: 0.85rem;
		padding: 0.65rem 0.9rem;
		border: 1px solid var(--dossier-crimson, #67140f);
		border-radius: 2px;
		background: #f9eceb;
		color: #52100c;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.82rem;
	}

	.results-section {
		margin-top: 1rem;
	}

	.results-header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.55rem 0.9rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #f4f1ea;
	}

	.results-summary {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.65rem;
	}

	.results-header h2 {
		margin: 0;
		font-family: 'Cinzel', Georgia, serif;
		font-size: 0.95rem;
		letter-spacing: 0.05em;
	}

	.meta-line {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.78rem;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.query-chip {
		padding: 0.2rem 0.5rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #faf8f3;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.72rem;
	}

	.empty-state {
		margin-top: 0.85rem;
		padding: 2rem 1rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #faf8f3;
		text-align: center;
		font-family: 'Inter', system-ui, sans-serif;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.results-grid {
		margin-top: 0.85rem;
	}

	.catalog-card {
		flex-direction: column;
		align-items: stretch;
		gap: 0.45rem;
		min-width: 0;
		overflow: hidden;
		padding: 0.85rem 0.95rem;
		background: #faf8f3;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		text-align: left;
		cursor: pointer;
		transition: border-color 0.15s ease, box-shadow 0.15s ease;
	}

	.catalog-card:hover {
		border-color: var(--dossier-crimson, #67140f);
		box-shadow: 0 2px 6px rgba(20, 19, 18, 0.08);
	}

	.card-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}

	.kind-badge {
		display: inline-flex;
		align-items: center;
		padding: 0.16rem 0.45rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.score-badge {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.68rem;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.card-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', serif;
		font-size: 0.98rem;
		font-weight: 700;
		color: #141312;
		word-break: break-word;
	}

	.card-id {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.7rem;
		color: var(--dossier-crimson, #67140f);
		word-break: break-all;
	}

	.card-summary {
		margin: 0;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.78rem;
		line-height: 1.4;
		color: #3a342e;
	}

	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.meta-chip {
		padding: 0.12rem 0.4rem;
		border: 1px solid rgba(26, 25, 23, 0.35);
		border-radius: 2px;
		background: #f4f1ea;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.66rem;
		color: #2f2a25;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.code-preview {
		margin: 0.15rem 0 0;
		padding: 0.45rem 0.55rem;
		background: #161412;
		color: #f4ecd8;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.66rem;
		line-height: 1.35;
		overflow: hidden;
		white-space: pre;
	}

	.card-footer {
		margin-top: auto;
		padding-top: 0.45rem;
		border-top: 1px solid rgba(26, 25, 23, 0.18);
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.7rem;
	}

	.source-tag {
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.inspect-link {
		font-weight: 700;
		color: var(--dossier-crimson, #67140f);
	}

	.catalog-page .detail-dialog {
		width: min(860px, calc(100vw - 2rem));
		max-height: calc(100vh - 2.5rem);
		margin: auto;
		padding: 0;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #faf8f3 !important;
		color: #141312 !important;
		overflow: hidden;
	}

	.catalog-page .detail-dialog[open] {
		display: flex;
		flex-direction: column;
	}

	.detail-dialog::backdrop {
		background: rgba(20, 19, 18, 0.58);
	}

	.catalog-page .dialog-header {
		flex: 0 0 auto;
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		padding: 1rem 1.25rem;
		background: #f4f1ea;
		border-bottom: 1px solid var(--dossier-hairline, #1a1917);
	}

	.dialog-header h2 {
		margin: 0.4rem 0 0.15rem;
		font-family: Georgia, 'Century Schoolbook', serif;
		font-size: 1.25rem;
		color: #141312 !important;
	}

	.dialog-id {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.75rem;
		color: var(--dossier-crimson, #67140f) !important;
	}

	.close-btn {
		width: 32px;
		height: 32px;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #faf8f3;
		color: #141312 !important;
		font-size: 1.25rem;
		line-height: 1;
		cursor: pointer;
	}

	.dialog-body {
		flex: 1 1 auto;
		overflow-y: auto;
		padding: 1rem 1.25rem 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		color: #141312 !important;
	}

	.dialog-summary {
		margin: 0;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.9rem;
		line-height: 1.45;
	}

	.detail-meta-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.55rem;
	}

	.detail-cell {
		padding: 0.5rem 0.65rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #ffffff;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.8rem;
		min-width: 0;
		word-break: break-word;
	}

	.detail-label {
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.dialog-section h3 {
		margin: 0 0 0.45rem;
		font-family: 'Cinzel', Georgia, serif;
		font-size: 0.85rem;
		letter-spacing: 0.04em;
	}

	.section-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.45rem;
	}

	.section-head h3 {
		margin: 0;
	}

	.head-right {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.preset-path {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.7rem;
		color: var(--dossier-text-muted-aa, #6b6150);
	}

	.catalog-page .code-block,
	.catalog-page .code-block code {
		margin: 0;
		background: #161412 !important;
		color: #f4ecd8 !important;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.75rem;
		line-height: 1.45;
	}

	.catalog-page .code-block {
		padding: 0.75rem 0.85rem;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		overflow-x: auto;
	}

	.wgsl-block {
		max-height: 340px;
		overflow: auto;
	}

	.table-wrap {
		overflow-x: auto;
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
	}

	.catalog-page .bindings-table {
		width: 100%;
		border-collapse: collapse;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.76rem;
		background: #ffffff !important;
		color: #141312 !important;
	}

	.catalog-page .bindings-table th,
	.catalog-page .bindings-table td {
		padding: 0.45rem 0.6rem;
		border-bottom: 1px solid rgba(26, 25, 23, 0.2);
		text-align: left;
		vertical-align: top;
		color: #141312 !important;
		background: #ffffff !important;
	}

	.catalog-page .bindings-table code {
		color: var(--dossier-crimson, #67140f) !important;
		background: #f4f1ea !important;
		padding: 0.08rem 0.3rem;
		border-radius: 2px;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.72rem;
	}

	.catalog-page .bindings-table th {
		background: #f4f1ea !important;
		border-bottom: 1px solid var(--dossier-hairline, #1a1917);
		font-weight: 700;
		color: #141312 !important;
	}

	.dialog-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid rgba(26, 25, 23, 0.2);
	}

	.copy-notice {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.76rem;
		font-weight: 600;
		color: #1e4627;
	}

	@media (max-width: 1080px) {
		.stats-strip {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}

	@media (max-width: 680px) {
		.stats-strip {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.filters-row,
		.detail-meta-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
