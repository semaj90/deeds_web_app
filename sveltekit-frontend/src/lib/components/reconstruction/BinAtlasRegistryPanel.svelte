<script lang="ts">
	import { onMount } from 'svelte';
	import BspTraversalCard from './BspTraversalCard.svelte';
	import LegalDemonstrativesShowcase from './LegalDemonstrativesShowcase.svelte';
	import {
		classifyAssetBudgetV1,
		packTileIndexGridV1,
		tileCellToByteRangeV1,
		type TileAtlasGeometryV1
	} from '$lib/reconstruction/asset-budget-router-v1.js';
	import type {
		AssetRegistryBucketRefV1,
		AssetRegistryEntryRowV1,
		AssetRegistryResponseV1
	} from '$lib/reconstruction/asset-registry-types-v1.js';

	interface Props {
		initialOpen?: boolean;
	}

	let { initialOpen = true }: Props = $props();

	const REGISTRY_KINDS = ['all', 'image', 'shader', 'model_3d', 'primitive', 'blueprint', 'bin_tile'] as const;
	type FilterKind = (typeof REGISTRY_KINDS)[number];

	const ROUTER_PRESETS: ReadonlyArray<{ label: string; prompt: string; rawTris: number }> = [
		{ label: 'Jester (5,704t)', prompt: 'half angel half demon jester character', rawTris: 5704 },
		{ label: 'Oak Tree', prompt: 'oak tree canopy foliage alpha leaves', rawTris: 0 },
		{ label: 'Sedan', prompt: 'low poly red sedan car 4 doors 2 wheels windshield', rawTris: 0 },
		{ label: 'Bedroom', prompt: 'cutaway bedroom interior floor wall staircase bed', rawTris: 0 },
		{ label: 'Fire / Rain FX', prompt: 'fire flame ember smoke rain wet shader wgsl', rawTris: 0 }
	];

	let isOpen = $state(true);
	$effect(() => {
		isOpen = initialOpen;
	});

	let loading = $state(false);
	let errorText = $state<string | null>(null);
	let activeKind = $state<FilterKind>('all');
	let buckets = $state<AssetRegistryBucketRefV1[]>([]);
	let allEntries = $state<AssetRegistryEntryRowV1[]>([]);
	let countsByKind = $state<Record<string, number>>({});
	let totalCount = $state(0);
	let selectedBucketId = $state<string>('');
	let selectedCell = $state<{ row: number; col: number } | null>({ row: 0, col: 0 });
	let hasLoaded = $state(false);

	let routerPrompt = $state('half angel half demon jester character');
	let routerRawTris = $state(5704);

	const activeBucket = $derived.by((): AssetRegistryBucketRefV1 | null => {
		if (buckets.length === 0) return null;
		return buckets.find((b) => b.bucketId === selectedBucketId) ?? buckets[0] ?? null;
	});

	const atlasGeom = $derived.by((): TileAtlasGeometryV1 | null => {
		const b = activeBucket;
		if (!b || b.gridRows <= 0 || b.gridCols <= 0 || !b.strideBytes || b.strideBytes <= 0) return null;
		return { gridRows: b.gridRows, gridCols: b.gridCols, strideBytes: b.strideBytes };
	});

	const bucketEntries = $derived.by(() => {
		const b = activeBucket;
		if (!b) return [];
		return allEntries.filter(
			(e) => e.bucketId === b.bucketId && e.atlasRow !== null && e.atlasCol !== null
		);
	});

	const entryByCellKey = $derived.by(() => {
		const map = new Map<string, AssetRegistryEntryRowV1>();
		for (const e of bucketEntries) {
			if (e.atlasRow !== null && e.atlasCol !== null) {
				map.set(`${e.atlasRow}:${e.atlasCol}`, e);
			}
		}
		return map;
	});

	const hexGrid = $derived.by((): string[][] => {
		if (!atlasGeom) return [];
		return packTileIndexGridV1(atlasGeom, bucketEntries);
	});

	const selectedCellDetail = $derived.by(() => {
		if (!selectedCell || !atlasGeom) return null;
		const { row, col } = selectedCell;
		if (row < 0 || col < 0 || row >= atlasGeom.gridRows || col >= atlasGeom.gridCols) return null;
		const range = tileCellToByteRangeV1(atlasGeom, row, col);
		const entry = entryByCellKey.get(`${row}:${col}`) ?? null;
		return { row, col, ...range, entry };
	});

	const filteredEntries = $derived.by(() => {
		if (activeKind === 'all') return allEntries;
		return allEntries.filter((e) => e.assetKind === activeKind);
	});

	const budgetDecision = $derived.by(() =>
		classifyAssetBudgetV1({
			prompt: routerPrompt,
			rawTris: Number.isFinite(routerRawTris) && routerRawTris > 0 ? Math.round(routerRawTris) : 0
		})
	);

	const blenderCliSnippet = $derived(
		`py -3.13 scripts/blender/build-lod-chain-v1.py --input path/to/root.obj --out-dir .tmp/blender-lod/out --near ${budgetDecision.lodNearTris} --mid ${budgetDecision.lodMidTris} --far ${budgetDecision.lodFarTris} --far-merge-dist 0.002`
	);

	function formatBytes(n: number): string {
		if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(2)} MB`;
		if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
		return `${n} B`;
	}

	async function loadRegistry(): Promise<void> {
		loading = true;
		errorText = null;
		try {
			const res = await fetch('/api/reconstruction/asset-registry?limit=200');
			const data = (await res.json()) as AssetRegistryResponseV1;
			if (!res.ok || !data.ok) {
				errorText = data.error ?? `HTTP ${res.status}`;
				return;
			}
			buckets = data.buckets ?? [];
			allEntries = data.entries ?? [];
			countsByKind = data.countsByKind ?? {};
			totalCount = data.total ?? allEntries.length;
			if (!selectedBucketId && buckets.length > 0) {
				selectedBucketId = buckets[0]!.bucketId;
			}
			hasLoaded = true;
		} catch (err) {
			errorText = err instanceof Error ? err.message : 'Failed to load PG18 asset registry.';
		} finally {
			loading = false;
		}
	}

	function applyPreset(preset: { prompt: string; rawTris: number }): void {
		routerPrompt = preset.prompt;
		routerRawTris = preset.rawTris;
	}

	onMount(() => {
		void loadRegistry();
	});
</script>

<section class="bin-atlas-panel" aria-labelledby="bin-atlas-heading">
	<header class="panel-header">
		<div class="header-copy">
			<span class="eyebrow">PG 18.7 · INDEXED TILE ATLAS &amp; 3-TIER LOD ROUTER</span>
			<h2 id="bin-atlas-heading">Bin Atlas Registry &amp; Naive Bayes Budget Router</h2>
			<p class="subtitle">
				Read-only <code>(bucket_id, atlas_row, atlas_col)</code> byte-range map from
				<code>GET /api/reconstruction/asset-registry</code> paired with CPU-only
				<code>NEAR / MID / FAR</code> decimation routing.
			</p>
		</div>
		<div class="header-actions">
			<button type="button" class="hdr-btn" onclick={() => void loadRegistry()} disabled={loading}>
				{loading ? 'Loading…' : 'Refresh PG18'}
			</button>
			<button
				type="button"
				class="hdr-btn hdr-btn-ghost"
				onclick={() => (isOpen = !isOpen)}
				aria-expanded={isOpen}
			>
				{isOpen ? 'Collapse' : 'Expand'}
			</button>
		</div>
	</header>

	{#if isOpen}
		<div class="panel-body">
			{#if errorText}
				<div class="error-strip" role="alert">
					<strong>Registry read failed:</strong> {errorText}
				</div>
			{/if}

			<div class="top-grid">
				<!-- Left: NES-style indexed hex tile-atlas grid -->
				<div class="card">
					<div class="card-head">
						<div>
							<h3>Tile-Atlas Hex Map</h3>
							{#if activeBucket}
								<p class="meta-line">
									<code>{activeBucket.bucketId}</code> · {activeBucket.gridRows}×{activeBucket.gridCols}
									{#if activeBucket.tileWidthPx && activeBucket.tileHeightPx}
										· {activeBucket.tileWidthPx}×{activeBucket.tileHeightPx}px
									{/if}
									{#if activeBucket.strideBytes}
										· stride {formatBytes(activeBucket.strideBytes)}
									{/if}
								</p>
							{/if}
						</div>
						<span class="count-pill">{bucketEntries.length} mapped</span>
					</div>

					{#if buckets.length > 1}
						<label class="bucket-select">
							<span>Bucket</span>
							<select bind:value={selectedBucketId}>
								{#each buckets as b (b.bucketId)}
									<option value={b.bucketId}>{b.bucketId} ({b.gridRows}×{b.gridCols})</option>
								{/each}
							</select>
						</label>
					{/if}

					{#if hexGrid.length > 0}
						<div class="atlas-grid-wrap">
							<div
								class="hex-grid"
								style:grid-template-columns={`repeat(${hexGrid[0]?.length ?? 4}, minmax(0, 1fr))`}
								role="grid"
								aria-label="Indexed tile atlas hex cells"
							>
								{#each hexGrid as rowCells, rIdx (rIdx)}
									{#each rowCells as hexCode, cIdx (`${rIdx}:${cIdx}`)}
										{@const cellEntry = entryByCellKey.get(`${rIdx}:${cIdx}`)}
										{@const isSelected = selectedCell?.row === rIdx && selectedCell?.col === cIdx}
										<button
											type="button"
											class="hex-cell"
											class:occupied={Boolean(cellEntry)}
											class:selected={isSelected}
											title={cellEntry
												? `${cellEntry.entryKey} (${rIdx},${cIdx})`
												: `Empty slot (${rIdx},${cIdx})`}
											onclick={() => (selectedCell = { row: rIdx, col: cIdx })}
										>
											<span class="hex-code">{hexCode}</span>
											<span class="hex-rc">{rIdx},{cIdx}</span>
										</button>
									{/each}
								{/each}
							</div>
						</div>
					{:else if hasLoaded}
						<p class="empty-note">No indexed tile-atlas bucket rows returned.</p>
					{/if}

					{#if selectedCellDetail}
						<div class="cell-inspector">
							<div class="inspector-top">
								<span class="inspector-idx">0x{selectedCellDetail.hexIndex}</span>
								<span class="inspector-pos">
									row {selectedCellDetail.row}, col {selectedCellDetail.col} · bytes
									{selectedCellDetail.byteOffset}..{selectedCellDetail.byteOffset + selectedCellDetail.byteLength}
								</span>
							</div>
							{#if selectedCellDetail.entry}
								{@const e = selectedCellDetail.entry}
								<div class="inspector-title">{e.label}</div>
								<div class="inspector-key"><code>{e.entryKey}</code></div>
								<div class="chip-row">
									<span class="chip">{e.assetKind}</span>
									<span class="chip">{e.format}</span>
									<span class="chip">{e.renderer}</span>
									<span class="chip">{formatBytes(e.byteLength)}</span>
									{#if e.widthPx && e.heightPx}
										<span class="chip">{e.widthPx}×{e.heightPx}px</span>
									{/if}
									<span class="chip chip-warn">
										{e.metadata?.packedUploaded === true ? 'Uploaded' : 'In-browser CanvasTexture'}
									</span>
								</div>
								<div class="sha-line" title={e.sha256}>
									SHA-256: <code>{e.sha256.slice(0, 20)}…</code>
									{#if e.ontologyConceptId}
										· <code>{e.ontologyConceptId}</code>
									{/if}
								</div>
							{:else}
								<div class="inspector-empty">
									Free cell slot ({formatBytes(selectedCellDetail.byteLength)} reserved stride).
								</div>
							{/if}
						</div>
					{/if}
				</div>

				<!-- Right: Naive Bayes Budget & 3-tier LOD Router -->
				<div class="card">
					<div class="card-head">
						<div>
							<h3>Naive Bayes Budget &amp; LOD Router</h3>
							<p class="meta-line">
								CPU-only softmax classifier → <code>NEAR / MID / FAR</code> targets &amp; Blender 5.0.1 ratio
							</p>
						</div>
						<span class="strategy-pill">{budgetDecision.strategy}</span>
					</div>

					<div class="preset-row">
						{#each ROUTER_PRESETS as preset (preset.label)}
							<button type="button" class="preset-btn" onclick={() => applyPreset(preset)}>
								{preset.label}
							</button>
						{/each}
					</div>

					<div class="router-inputs">
						<label class="field field-grow">
							<span>Asset prompt</span>
							<input type="text" bind:value={routerPrompt} placeholder="e.g. oak tree, sedan, jester..." />
						</label>
						<label class="field field-tris">
							<span>Raw tris</span>
							<input type="number" min="0" step="100" bind:value={routerRawTris} />
						</label>
					</div>

					<div class="decision-summary">
						<span class="decision-class">{budgetDecision.assetClass}</span>
						<span class="decision-meta">
							p = {(budgetDecision.probability * 100).toFixed(1)}% ·
							{budgetDecision.texturePx}px ·
							{budgetDecision.renderer}
							{#if budgetDecision.alphaCutout} · alpha-cutout{/if}
						</span>
					</div>

					{#if budgetDecision.matchedTokens.length > 0}
						<div class="chip-row">
							<span class="chip-label">Matched:</span>
							{#each budgetDecision.matchedTokens as tok (tok)}
								<span class="chip">{tok}</span>
							{/each}
						</div>
					{/if}

					<div class="lod-strip">
						<div class="lod-card lod-near">
							<span class="lod-label">NEAR · lod0</span>
							<strong class="lod-tris">{budgetDecision.lodNearTris.toLocaleString()}</strong>
							<span class="lod-sub">0m · ratio {budgetDecision.decimateRatioNear}</span>
						</div>
						<div class="lod-card">
							<span class="lod-label">MID · lod1</span>
							<strong class="lod-tris">{budgetDecision.lodMidTris.toLocaleString()}</strong>
							<span class="lod-sub">12m · ratio {budgetDecision.decimateRatioMid}</span>
						</div>
						<div class="lod-card">
							<span class="lod-label">FAR · lod2</span>
							<strong class="lod-tris">{budgetDecision.lodFarTris.toLocaleString()}</strong>
							<span class="lod-sub">28m · ratio {budgetDecision.decimateRatioFar}</span>
						</div>
					</div>

					<pre class="cli-box"><code>{blenderCliSnippet}</code></pre>
					<p class="room-note">
						Room cutaway preview already lives in the modal above when inspecting
						<code>pa:space.room.bedroom</code> (reusing <code>four-bedroom-house-three-v1.ts</code>).
					</p>
				</div>
			</div>

			<BspTraversalCard />

			<LegalDemonstrativesShowcase />

			<!-- Bottom: PG18 kind filter strip + indexed entry ledger -->
			<div class="card ledger-card">
				<div class="ledger-head">
					<h3>PG 18.7 Registered Assets ({totalCount})</h3>
					<div class="kind-pills" role="tablist" aria-label="Filter registry by kind">
						{#each REGISTRY_KINDS as kind (kind)}
							{@const count = kind === 'all' ? totalCount : (countsByKind[kind] ?? 0)}
							<button
								type="button"
								class="kind-pill"
								class:active={activeKind === kind}
								onclick={() => (activeKind = kind)}
							>
								{kind} ({count})
							</button>
						{/each}
					</div>
				</div>

				<div class="table-wrap">
					<table class="reg-table">
						<thead>
							<tr>
								<th>Entry Key</th>
								<th>Kind</th>
								<th>Format</th>
								<th>Renderer</th>
								<th>Cell</th>
								<th>Size</th>
								<th>Geometry / Px</th>
								<th>SHA-256</th>
							</tr>
						</thead>
						<tbody>
							{#each filteredEntries as row (row.entryKey)}
								<tr>
									<td>
										<code class="entry-code">{row.entryKey}</code>
										<div class="row-label">{row.label}</div>
									</td>
									<td><span class="chip">{row.assetKind}</span></td>
									<td><code>{row.format}</code></td>
									<td>{row.renderer}</td>
									<td>
										{#if row.atlasRow !== null && row.atlasCol !== null}
											<button
												type="button"
												class="cell-jump"
												onclick={() => {
													if (row.bucketId) selectedBucketId = row.bucketId;
													selectedCell = { row: row.atlasRow!, col: row.atlasCol! };
												}}
											>
												({row.atlasRow},{row.atlasCol})
											</button>
										{:else}
											<span class="muted">—</span>
										{/if}
									</td>
									<td>{formatBytes(row.byteLength)}</td>
									<td>
										{#if row.triCount}
											{row.triCount.toLocaleString()}t
										{:else if row.widthPx && row.heightPx}
											{row.widthPx}×{row.heightPx}
										{:else}
											<span class="muted">—</span>
										{/if}
									</td>
									<td><code title={row.sha256}>{row.sha256.slice(0, 10)}…</code></td>
								</tr>
							{:else}
								<tr>
									<td colspan="8" class="empty-td">
										{loading ? 'Querying PostgreSQL 18.7…' : 'No matching asset registry rows.'}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	{/if}
</section>

<style>
	.bin-atlas-panel {
		margin-top: 1.5rem;
		border: 1px solid #1a1917;
		background: #faf8f3;
		color: #1a1917;
	}

	.bin-atlas-panel .panel-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		padding: 1rem 1.25rem;
		background: #161412 !important;
		background-color: #161412 !important;
		color: #faf8f3 !important;
		border-bottom: 3px solid #67140f !important;
	}

	.header-copy .eyebrow {
		display: block;
		font-size: 0.68rem;
		letter-spacing: 0.14em;
		font-weight: 700;
		color: #e6c6b8 !important;
		margin-bottom: 0.25rem;
	}

	.panel-header h2 {
		margin: 0;
		font-size: 1.2rem;
		font-weight: 700;
		color: #faf8f3 !important;
	}

	.panel-header .subtitle {
		margin: 0.25rem 0 0;
		font-size: 0.8rem;
		color: #d6d0c4 !important;
	}

	.panel-header code {
		color: #f4e6d8 !important;
		background: rgba(255, 255, 255, 0.08);
		padding: 0.05rem 0.28rem;
		font-size: 0.75rem;
	}

	.header-actions {
		display: flex;
		gap: 0.5rem;
		flex-shrink: 0;
	}

	.bin-atlas-panel .hdr-btn {
		padding: 0.4rem 0.75rem;
		font-size: 0.76rem;
		font-weight: 600;
		border: 1px solid #faf8f3 !important;
		background: #67140f !important;
		background-color: #67140f !important;
		color: #faf8f3 !important;
		cursor: pointer;
	}

	.bin-atlas-panel .hdr-btn-ghost {
		background: #24201c !important;
		background-color: #24201c !important;
		border-color: #9e9688 !important;
		color: #faf8f3 !important;
	}

	.hdr-btn:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.panel-body {
		padding: 1rem 1.25rem 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.error-strip {
		padding: 0.65rem 0.85rem;
		border: 1px solid #67140f;
		background: #f9ebe9;
		color: #4f0e0a;
		font-size: 0.82rem;
	}

	.top-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
		gap: 1rem;
	}

	@media (max-width: 960px) {
		.top-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	.card {
		border: 1px solid #1a1917;
		background: #ffffff;
		padding: 0.9rem 1rem;
		min-width: 0;
		color: #1a1917;
	}

	.card-head,
	.ledger-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
		margin-bottom: 0.75rem;
		flex-wrap: wrap;
	}

	.card h3 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 700;
		color: #1a1917 !important;
	}

	.meta-line {
		margin: 0.2rem 0 0;
		font-size: 0.75rem;
		color: #4e4942;
	}

	.count-pill,
	.strategy-pill {
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		padding: 0.2rem 0.5rem;
		background: #161412;
		color: #faf8f3 !important;
		border: 1px solid #1a1917;
	}

	.bucket-select {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.78rem;
		margin-bottom: 0.6rem;
	}

	.bucket-select select {
		padding: 0.25rem 0.4rem;
		border: 1px solid #1a1917;
		background: #faf8f3;
		color: #1a1917;
	}

	.atlas-grid-wrap {
		background: #161412;
		padding: 0.6rem;
		border: 1px solid #1a1917;
	}

	.hex-grid {
		display: grid;
		gap: 0.35rem;
	}

	.bin-atlas-panel .hex-cell {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 0.55rem 0.25rem;
		border: 1px solid #3c3731 !important;
		background: #221f1c !important;
		background-color: #221f1c !important;
		color: #9e9688 !important;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		cursor: pointer;
	}

	.bin-atlas-panel .hex-cell.occupied {
		background: #efe7d6 !important;
		background-color: #efe7d6 !important;
		border-color: #c8ad7f !important;
		color: #1a1917 !important;
	}

	.bin-atlas-panel .hex-cell.selected {
		background: #67140f !important;
		background-color: #67140f !important;
		border-color: #faf8f3 !important;
		color: #faf8f3 !important;
	}

	.hex-code {
		font-size: 1rem;
		font-weight: 700;
		line-height: 1.1;
	}

	.hex-rc {
		font-size: 0.62rem;
		opacity: 0.8;
		margin-top: 0.15rem;
	}

	.cell-inspector {
		margin-top: 0.7rem;
		padding: 0.65rem 0.75rem;
		border: 1px solid #c9c1b2;
		background: #faf8f3;
		font-size: 0.78rem;
	}

	.inspector-top {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-bottom: 0.25rem;
	}

	.inspector-idx {
		font-family: ui-monospace, monospace;
		font-weight: 700;
		color: #67140f;
	}

	.inspector-pos {
		font-family: ui-monospace, monospace;
		font-size: 0.72rem;
		color: #4e4942;
	}

	.inspector-title {
		font-weight: 700;
		color: #1a1917;
	}

	.inspector-key,
	.sha-line {
		margin-top: 0.2rem;
		font-size: 0.72rem;
		color: #4e4942;
		word-break: break-all;
	}

	.inspector-empty,
	.empty-note {
		color: #60594f;
		font-style: italic;
	}

	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin-top: 0.45rem;
		align-items: center;
	}

	.chip-label {
		font-size: 0.7rem;
		font-weight: 700;
		color: #4e4942;
	}

	.chip {
		display: inline-block;
		padding: 0.12rem 0.4rem;
		font-size: 0.68rem;
		border: 1px solid #c9c1b2;
		background: #efe7d6;
		color: #1a1917;
		font-family: ui-monospace, monospace;
	}

	.chip-warn {
		border-color: #9e6b24;
		background: #fbf2de;
		color: #5c3d0e;
	}

	.preset-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-bottom: 0.65rem;
	}

	.preset-btn {
		padding: 0.25rem 0.5rem;
		font-size: 0.7rem;
		border: 1px solid #1a1917;
		background: #faf8f3;
		color: #1a1917;
		cursor: pointer;
	}

	.preset-btn:hover {
		background: #efe7d6;
	}

	.router-inputs {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.72rem;
		font-weight: 700;
		color: #3a352f;
	}

	.field-grow {
		flex: 1 1 220px;
	}

	.field-tris {
		width: 105px;
	}

	.field input {
		padding: 0.38rem 0.5rem;
		border: 1px solid #1a1917;
		background: #faf8f3;
		color: #1a1917;
		font-size: 0.8rem;
	}

	.decision-summary {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin-top: 0.65rem;
		flex-wrap: wrap;
	}

	.decision-class {
		font-size: 1rem;
		font-weight: 700;
		color: #67140f;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.decision-meta {
		font-size: 0.76rem;
		color: #4e4942;
		font-family: ui-monospace, monospace;
	}

	.lod-strip {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.5rem;
		margin-top: 0.65rem;
	}

	.lod-card {
		border: 1px solid #1a1917;
		background: #faf8f3;
		padding: 0.55rem 0.6rem;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.lod-near {
		background: #161412;
		color: #faf8f3 !important;
		border-bottom: 3px solid #d4a64a;
	}

	.lod-label {
		font-size: 0.65rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		opacity: 0.85;
	}

	.lod-tris {
		font-size: 1.25rem;
		line-height: 1.1;
		font-family: ui-monospace, monospace;
	}

	.lod-near .lod-label,
	.lod-near .lod-tris,
	.lod-near .lod-sub {
		color: #faf8f3 !important;
	}

	.lod-sub {
		font-size: 0.68rem;
		font-family: ui-monospace, monospace;
		color: #4e4942;
	}

	.cli-box {
		margin: 0.65rem 0 0;
		padding: 0.5rem 0.65rem;
		background: #161412 !important;
		color: #f4e6d8 !important;
		font-size: 0.69rem;
		white-space: pre-wrap;
		word-break: break-word;
		border: 1px solid #1a1917;
	}

	.cli-box code {
		color: #f4e6d8 !important;
	}

	.room-note {
		margin: 0.45rem 0 0;
		font-size: 0.72rem;
		color: #4e4942;
	}

	.kind-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.bin-atlas-panel .kind-pill {
		padding: 0.22rem 0.5rem;
		font-size: 0.7rem;
		border: 1px solid #1a1917 !important;
		background: #faf8f3 !important;
		color: #1a1917 !important;
		cursor: pointer;
	}

	.bin-atlas-panel .kind-pill.active {
		background: #161412 !important;
		background-color: #161412 !important;
		color: #faf8f3 !important;
		border-bottom: 2px solid #67140f !important;
	}

	.table-wrap {
		overflow-x: auto;
		max-height: 310px;
		overflow-y: auto;
		border: 1px solid #c9c1b2;
	}

	.reg-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.74rem;
	}

	.reg-table th {
		position: sticky;
		top: 0;
		background: #161412;
		color: #faf8f3 !important;
		text-align: left;
		padding: 0.45rem 0.55rem;
		font-weight: 600;
		font-size: 0.7rem;
		letter-spacing: 0.04em;
	}

	.reg-table td {
		padding: 0.4rem 0.55rem;
		border-bottom: 1px solid #e2dacb;
		vertical-align: top;
		color: #1a1917;
	}

	.entry-code {
		font-size: 0.7rem;
		font-weight: 700;
		color: #1a1917;
	}

	.row-label {
		font-size: 0.69rem;
		color: #5b554c;
	}

	.cell-jump {
		padding: 0.1rem 0.35rem;
		border: 1px solid #67140f;
		background: #efe7d6;
		color: #67140f;
		font-family: ui-monospace, monospace;
		font-size: 0.68rem;
		cursor: pointer;
	}

	.muted {
		color: #8b8378;
	}

	.empty-td {
		text-align: center;
		padding: 1rem;
		color: #60594f;
	}
</style>
