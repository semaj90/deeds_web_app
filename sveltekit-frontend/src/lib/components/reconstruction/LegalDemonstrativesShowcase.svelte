<script lang="ts">
	import CatalogMiniPreview3D from './CatalogMiniPreview3D.svelte';
	import {
		LEGAL_DEMONSTRATIVE_PRIMITIVES_V1,
		type PrimitiveSpecV1
	} from '$lib/reconstruction/legal-demonstrative-primitives-v1.js';
	import type { CatalogHitViewV1 } from '$lib/reconstruction/catalog-search-view-v1.js';

	let selectedId = $state<string>('pa:space.room.living_kitchen');
	let previewMode = $state<'legal' | 'jester-far'>('legal');

	const activeSpec = $derived<PrimitiveSpecV1>(
		LEGAL_DEMONSTRATIVE_PRIMITIVES_V1.find((p) => p.id === selectedId) ?? LEGAL_DEMONSTRATIVE_PRIMITIVES_V1[0]!
	);

	const activeHit = $derived<CatalogHitViewV1>({
		id: activeSpec.id,
		kind: 'ontology',
		label: activeSpec.label,
		summary: activeSpec.family,
		source: 'legal-demonstrative-primitives-v1',
		score: 10,
		meta: { fre107: activeSpec.fre107 }
	});
</script>

<div class="legal-showcase" aria-label="8-Family Legal Demonstrative Primitive Matrix">
	<div class="showcase-head">
		<div>
			<h3>8-Family Legal Demonstrative Primitives ({LEGAL_DEMONSTRATIVE_PRIMITIVES_V1.length} grounded specs)</h3>
			<p class="showcase-sub">
				Every spec guarantees <code>y₀ = 0</code> (or two-pass support snap), FRE 107 layer badge, metric sliders, true <code>OrthographicCamera</code> 2D Plan, and dynamic LOD manifests.
			</p>
		</div>
		<button
			type="button"
			class="fam-btn jester-btn"
			class:active={previewMode === 'jester-far'}
			onclick={() => (previewMode = previewMode === 'jester-far' ? 'legal' : 'jester-far')}
		>
			{previewMode === 'jester-far' ? 'Back to 8-Family Specs' : 'Inspect Jester Voxel LOD2 (218t)'}
		</button>
	</div>

	<div class="family-pills">
		{#each LEGAL_DEMONSTRATIVE_PRIMITIVES_V1 as spec (spec.id)}
			<button
				type="button"
				class="fam-btn"
				class:active={previewMode === 'legal' && selectedId === spec.id}
				onclick={() => {
					previewMode = 'legal';
					selectedId = spec.id;
				}}
			>
				<span class="fam-tag">{spec.family}</span>
				<span class="fam-name">{spec.label}</span>
				<span class="fam-fre fre-{spec.fre107}">{spec.fre107}</span>
			</button>
		{/each}
	</div>

	{#if previewMode === 'jester-far'}
		{#key 'jester-far-preview'}
			<CatalogMiniPreview3D
				hit={{
					id: 'jester-lod2-far',
					kind: 'blueprint',
					label: 'Jester Voxel Remesh LOD2',
					summary: 'Watertight FAR silhouette (218t)',
					source: 'blender-5.0.1-remesh-voxel',
					score: 10,
					meta: {}
				}}
				initialBundledId="jester-lod2-far"
			/>
		{/key}
	{:else}
		{#key activeSpec.id}
			<CatalogMiniPreview3D hit={activeHit} />
		{/key}
	{/if}
</div>

<style>
	.legal-showcase {
		border: 1px solid #1a1917;
		background: #ffffff;
		padding: 0.9rem 1rem;
		color: #1a1917;
	}

	.showcase-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
		flex-wrap: wrap;
		margin-bottom: 0.65rem;
	}

	.legal-showcase h3 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 700;
		color: #1a1917 !important;
	}

	.showcase-sub {
		margin: 0.2rem 0 0;
		font-size: 0.74rem;
		color: #4e4942;
	}

	.family-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-bottom: 0.7rem;
	}

	.legal-showcase .fam-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.24rem 0.48rem;
		font-size: 0.68rem;
		border: 1px solid #1a1917 !important;
		background: #faf8f3 !important;
		color: #1a1917 !important;
		cursor: pointer;
	}

	.legal-showcase .fam-btn.active {
		background: #161412 !important;
		background-color: #161412 !important;
		color: #faf8f3 !important;
		border-bottom: 2px solid #67140f !important;
	}

	.legal-showcase .jester-btn {
		background: #efe7d6 !important;
		font-weight: 700;
	}

	.fam-tag {
		font-family: ui-monospace, monospace;
		font-size: 0.62rem;
		opacity: 0.8;
	}

	.fam-fre {
		font-family: ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		padding: 0.05rem 0.26rem;
		background: #2e4d34;
		color: #eef7ef !important;
	}

	.fre-MOVING {
		background: #1d4e78;
		color: #e8f3fc !important;
	}

	.fre-ILLUSTRATIVE {
		background: #7c4a10;
		color: #fdf2dc !important;
	}
</style>
