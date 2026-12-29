<script lang="ts">
	import {
		CUSTOM_SHADERS_V1,
		type CrimeSceneModelPacketV1
	} from '$lib/reconstruction/crime-scene-reconstruction-helpers-v1.js';
	import {
		WORLD_SCENE_ENVIRONMENT_IDS_V1,
		type WorldSceneEnvironmentIdV1
	} from '$lib/reconstruction/world-scene-taxonomy-v1.js';

	type StarterName = 'oak_tree_ultra_low' | 'sedan_140t' | 'fox_low_poly';
	type SourceMode = 'static' | 'pg';

	interface CatalogSummary {
		source: string;
		primitiveCount: number;
		starters: Array<{
			name: string;
			domain: string;
			estimatedTris: number;
			triBudget: number;
		}>;
	}

	let sourceMode = $state<SourceMode>('pg');
	let starterName = $state<StarterName>('sedan_140t');
	let worldEnvId = $state<WorldSceneEnvironmentIdV1>('gas_station');
	let customShader = $state<string>('retro-n64');

	let isLoadingCatalog = $state(false);
	let isCompiling = $state(false);
	let panelError = $state<string | null>(null);
	let catalogSummary = $state<CatalogSummary | null>(null);
	let packet = $state<CrimeSceneModelPacketV1 | null>(null);

	async function loadCatalog() {
		isLoadingCatalog = true;
		panelError = null;
		try {
			const res = await fetch(`/api/reconstruction/asset-blueprint?source=${sourceMode}`);
			const body = (await res.json()) as {
				ok?: boolean;
				source?: string;
				primitives?: unknown[];
				starters?: Array<{ name: string; domain: string; estimatedTris: number; triBudget: number }>;
				error?: string | null;
			};
			if (!body.ok) {
				panelError = body.error ?? 'Failed to load asset blueprint catalog.';
				return;
			}
			catalogSummary = {
				source: body.source ?? sourceMode,
				primitiveCount: Array.isArray(body.primitives) ? body.primitives.length : 0,
				starters: Array.isArray(body.starters) ? body.starters : []
			};
		} catch (err) {
			panelError = err instanceof Error ? err.message : 'Unable to reach asset-blueprint API.';
		} finally {
			isLoadingCatalog = false;
		}
	}

	async function compilePacket() {
		isCompiling = true;
		panelError = null;
		try {
			const res = await fetch('/api/reconstruction/model-packet', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					starterName,
					worldEnvId,
					shaders: {
						customShader: customShader === 'none' ? null : customShader
					}
				})
			});
			const body = (await res.json()) as {
				ok?: boolean;
				packet?: CrimeSceneModelPacketV1 | null;
				error?: string | null;
			};
			if (!body.ok || !body.packet) {
				packet = null;
				panelError = body.error ?? 'Model packet compilation failed.';
				return;
			}
			packet = body.packet;
		} catch (err) {
			packet = null;
			panelError = err instanceof Error ? err.message : 'Unable to reach model-packet API.';
		} finally {
			isCompiling = false;
		}
	}

	function downloadPacket() {
		if (!packet) return;
		const blob = new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `model-packet-${starterName}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<section class="af-card" data-testid="asset-factory-panel">
	<h2>
		Asset Factory &amp; Packet
		<a class="af-head-link" href="/demos/catalog-search">Catalog →</a>
	</h2>

	<div class="af-grid">
		<label class="af-field">
			<span>Source</span>
			<select bind:value={sourceMode}>
				<option value="pg">PG 18.7</option>
				<option value="static">Static</option>
			</select>
		</label>

		<label class="af-field">
			<span>Blueprint</span>
			<select bind:value={starterName}>
				<option value="sedan_140t">sedan_140t</option>
				<option value="oak_tree_ultra_low">oak_tree_ultra_low</option>
				<option value="fox_low_poly">fox_low_poly</option>
			</select>
		</label>

		<label class="af-field">
			<span>Environment</span>
			<select bind:value={worldEnvId}>
				{#each WORLD_SCENE_ENVIRONMENT_IDS_V1 as envId (envId)}
					<option value={envId}>{envId}</option>
				{/each}
			</select>
		</label>

		<label class="af-field">
			<span>Custom Shader</span>
			<select bind:value={customShader}>
				{#each CUSTOM_SHADERS_V1 as sid (sid)}
					<option value={sid}>{sid}</option>
				{/each}
				<option value="none">None</option>
			</select>
		</label>
	</div>

	<div class="af-actions">
		<button type="button" class="af-btn" onclick={loadCatalog} disabled={isLoadingCatalog}>
			{isLoadingCatalog ? 'Loading...' : 'Load Catalog'}
		</button>
		<button type="button" class="af-btn af-primary" onclick={compilePacket} disabled={isCompiling}>
			{isCompiling ? 'Compiling...' : 'Compile Packet'}
		</button>
		<button type="button" class="af-btn" onclick={downloadPacket} disabled={!packet}>
			JSON
		</button>
	</div>

	{#if panelError}
		<p class="af-error" role="alert">{panelError}</p>
	{/if}

	{#if catalogSummary}
		<p class="af-summary" data-testid="af-catalog-summary">
			<strong>{catalogSummary.source.toUpperCase()}</strong>: {catalogSummary.primitiveCount} primitives ·
			{catalogSummary.starters.length} blueprints
			{#if catalogSummary.starters.length > 0}
				({catalogSummary.starters.map((s) => `${s.name} ${s.estimatedTris}/${s.triBudget}t`).join(', ')})
			{/if}
		</p>
	{/if}

	{#if packet}
		<dl class="af-metrics" data-testid="af-packet-summary">
			<div>
				<dt>Packet SHA-256</dt>
				<dd><code>{packet.packetHash.slice(0, 14)}…</code></dd>
			</div>
			<div>
				<dt>BSP Tier</dt>
				<dd>{packet.model.bspTier}</dd>
			</div>
			<div class="af-wide">
				<dt>Ontology Concept</dt>
				<dd><code>{packet.environment.ontologyConceptId}</code></dd>
			</div>
			<div>
				<dt>Linked Tuples</dt>
				<dd>{packet.linkedTuples.length}</dd>
			</div>
			<div>
				<dt>KV Chain</dt>
				<dd>{packet.domainKvList.length} nodes</dd>
			</div>
			<div>
				<dt>Tris / Budget</dt>
				<dd>{packet.model.estimatedTris}/{packet.model.triBudget}</dd>
			</div>
			<div>
				<dt>Shader</dt>
				<dd>{packet.shaders.customShader ?? packet.shaders.originalPrimitiveShader}</dd>
			</div>
		</dl>
	{/if}
</section>

<style>
	.af-card {
		padding: 12px;
		background: #faf8f3;
		border: 1px solid #1a1917;
		border-radius: 2px;
		color: #141312;
	}

	.af-card h2 {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin: 0 0 10px;
		padding: 4px 8px;
		background: #1a1917;
		color: #faf8f3 !important;
		-webkit-text-fill-color: #faf8f3 !important;
		border-radius: 2px;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 11px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-weight: 700;
	}

	.af-card .af-head-link {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 10px;
		color: #ffe59a !important;
		-webkit-text-fill-color: #ffe59a !important;
		text-decoration: none;
		letter-spacing: 0.04em;
	}

	.af-head-link:hover {
		text-decoration: underline;
	}

	.af-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}

	.af-field {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 9px;
		text-transform: uppercase;
		color: #6b6150;
	}

	.af-field select {
		width: 100%;
		padding: 4px 6px;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #ffffff;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11px;
		text-transform: none;
	}

	.af-actions {
		display: flex;
		gap: 6px;
		margin-top: 8px;
	}

	.af-btn {
		flex: 1;
		padding: 5px 8px;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #f4f1ea;
		color: #141312;
		font-size: 11px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}

	.af-btn:hover:not(:disabled) {
		background: #ffffff;
		border-color: #67140f;
		color: #67140f;
	}

	.af-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.af-primary {
		background: #67140f !important;
		border-color: #1a1917 !important;
		color: #faf8f3 !important;
	}

	.af-primary:hover:not(:disabled) {
		background: #7d1b14 !important;
		color: #ffe59a !important;
	}

	.af-error {
		margin: 8px 0 0;
		padding: 5px 8px;
		border: 1px solid #67140f;
		border-radius: 2px;
		background: #faeceb;
		color: #67140f;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 10px;
	}

	.af-summary {
		margin: 8px 0 0;
		padding: 5px 8px;
		border-left: 3px solid #67140f;
		background: #f4f1ea;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 10px;
		line-height: 1.4;
		color: #141312;
	}

	.af-metrics {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 5px;
		margin: 8px 0 0;
	}

	.af-metrics div {
		padding: 5px 7px;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #f4f1ea;
		min-width: 0;
	}

	.af-metrics .af-wide {
		grid-column: 1 / -1;
	}

	.af-metrics dt {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 9px;
		text-transform: uppercase;
		color: #6b6150;
	}

	.af-metrics dd {
		margin: 2px 0 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 11px;
		font-weight: 700;
		color: #141312;
		word-break: break-all;
	}
</style>
