<script lang="ts">
	import type { Object3D } from 'three';
	import { CACHE_BUDGET_BYTES_V1 } from '$lib/splat/nes-lod-budget-v1.js';
	import { buildSceneLodReportV1, type SceneLodObjectReportV1 } from '$lib/reconstruction/scene-lod-report-v1.js';

	interface Props {
		/** Hold this in `$state.raw`: Three.js objects must not be deep-proxied. */
		objects: ReadonlyArray<{ id: string; object: Object3D; label?: string; distanceMeters?: number }>;
		/** Bump after objects are mutated in place to measure again. */
		revision?: number;
		budgetBytes?: number;
	}

	let { objects, revision = 0, budgetBytes = CACHE_BUDGET_BYTES_V1.L2_WORKER_SAFE_BYTES }: Props = $props();

	const TIERS = ['NEAR', 'MID', 'FAR'] as const;
	type Tier = (typeof TIERS)[number];

	const uid = $props.id();
	let manual = $state(0);
	let defaultDistance = $state(5);

	const result = $derived.by(() => {
		void revision;
		void manual;
		try {
			const report = buildSceneLodReportV1(
				objects.map((o) => ({ id: o.id, object: o.object, distanceMeters: o.distanceMeters ?? defaultDistance })),
				budgetBytes
			);
			return { report, error: '' };
		} catch (error) {
			return { report: null, error: error instanceof Error ? error.message : String(error) };
		}
	});

	/** Geometry scaled by the triangle ratio, texture by the square of the edge ratio. Nothing is rebuilt. */
	function estimateBytes(row: SceneLodObjectReportV1, tier: Tier): number {
		const { triangleKeepRatio, textureEdge } = row.targets[tier];
		const { geometryBytes, textureBytes, maxTextureEdge } = row.measured;
		const edgeRatio = maxTextureEdge ? textureEdge / maxTextureEdge : 1;
		return Math.round(geometryBytes * triangleKeepRatio + textureBytes * edgeRatio ** 2);
	}

	const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
	const mib = (bytes: number) => `${(bytes / 1048576).toFixed(2)} MiB`;
	const labelOf = (id: string) => objects.find((o) => o.id === id)?.label ?? id;
</script>

<section class="slp" aria-labelledby="{uid}-title">
	<h2 id="{uid}-title">Level of detail</h2>
	<p class="slp-hint">
		Report only: no mesh is decimated and no texture is resized. Source triangles and geometry bytes are measured from
		the buffers. Texture bytes are an estimate of upload size. Tier figures are targets and estimates.
	</p>
	<div class="slp-controls">
		<label>
			Distance for objects without one (m)
			<input type="number" min="0" step="1" bind:value={defaultDistance} />
		</label>
		<button type="button" onclick={() => manual++}>Measure again</button>
	</div>

	{#if result.error}
		<p class="slp-error" role="alert">{result.error}</p>
	{:else if !result.report?.objects.length}
		<p class="slp-hint">No scene objects to measure.</p>
	{:else}
		{@const rows = result.report.objects}
		{@const unmeasured = sum(rows.map((r) => r.measured.unmeasuredTextures))}
		<table data-testid="slp-totals">
			<caption>Scene totals, memory budget {mib(budgetBytes)}</caption>
			<thead>
				<tr><th>Level</th><th>Triangles</th><th>Largest texture edge</th><th>Memory</th><th>Within budget</th></tr>
			</thead>
			<tbody>
				<tr>
					<th>Source (measured)</th>
					<td>{sum(rows.map((r) => r.measured.triangles)).toLocaleString()}</td>
					<td>{Math.max(...rows.map((r) => r.measured.maxTextureEdge))} px</td>
					<td>{mib(sum(rows.map((r) => r.measured.geometryBytes + r.measured.textureBytes)))} (est.)</td>
					<td>{sum(rows.map((r) => r.measured.geometryBytes + r.measured.textureBytes)) <= budgetBytes ? 'yes' : 'no'}</td>
				</tr>
				{#each TIERS as tier (tier)}
					{@const bytes = sum(rows.map((r) => estimateBytes(r, tier)))}
					<tr>
						<th>{tier} (target)</th>
						<td>{sum(rows.map((r) => r.targets[tier].targetTriangles)).toLocaleString()}</td>
						<td>{Math.max(...rows.map((r) => r.targets[tier].textureEdge))} px</td>
						<td>{mib(bytes)} (est.)</td>
						<td>{bytes <= budgetBytes ? 'yes' : 'no'} (est.)</td>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if unmeasured}
			<p class="slp-error">{unmeasured} texture(s) have no readable size and are not counted.</p>
		{/if}

		<ul>
			{#each rows as row (row.id)}
				<li>
					<details>
						<summary>{labelOf(row.id)}: planned {row.plannedTier}{row.demotedForBudget ? ' (demoted for budget)' : ''}</summary>
						<p>
							Measured: {row.measured.triangles.toLocaleString()} triangles, {mib(row.measured.geometryBytes)} geometry,
							{row.measured.textureCount} texture(s), {mib(row.measured.textureBytes)} texture (est.), max edge
							{row.measured.maxTextureEdge} px.
						</p>
						{#each TIERS as tier (tier)}
							{@const target = row.targets[tier]}
							<p>
								{tier}: {target.targetTriangles.toLocaleString()} triangles
								({Math.round(target.triangleKeepRatio * 100)}% kept), texture {target.textureEdge} px,
								{mib(estimateBytes(row, tier))} est.{target.fitsWithoutChange ? ' Source already fits.' : ''}
							</p>
						{/each}
					</details>
				</li>
			{/each}
		</ul>
		<p class="slp-hint">
			Planned levels come from the budget planner, which uses fixed per-level size estimates, not the measured bytes.
		</p>
	{/if}
</section>

<style>
	.slp {
		display: grid;
		gap: 0.5rem;
		padding: 0.75rem;
		border: 1px solid currentColor;
		border-radius: 6px;
		overflow-x: auto;
	}
	h2 {
		margin: 0;
		font-size: 1rem;
	}
	p {
		margin: 0;
		font-size: 0.85rem;
	}
	.slp-hint {
		font-size: 0.8rem;
		opacity: 0.8;
	}
	.slp-error {
		color: #b3261e;
	}
	.slp-controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
		font-size: 0.85rem;
	}
	.slp-controls input {
		width: 5rem;
	}
	table {
		border-collapse: collapse;
		font-size: 0.8rem;
	}
	caption {
		text-align: left;
	}
	th,
	td {
		padding: 0.2rem 0.5rem;
		border: 1px solid rgb(127 127 127 / 0.45);
		text-align: left;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
</style>
