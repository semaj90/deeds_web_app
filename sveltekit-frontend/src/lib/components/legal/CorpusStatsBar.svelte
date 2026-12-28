<script lang="ts">
	import Icon from '$lib/components/ui/Icon.svelte';

	type CorpusStats = {
		documents: number;
		nodes: number;
		chunks: number;
		embeddings: number;
	};

	type StatCard = {
		label: string;
		value: number;
		icon: string;
		toneClass?: string;
	};

	let {
		stats,
		cards = [],
	}: {
		stats?: CorpusStats;
		cards?: StatCard[];
	} = $props();

	const YORHA_ICON_MAP: Record<string, string> = {
		'library-big': 'yorha-law-book',
		'book-open': 'yorha-law-book',
		'folder-tree': 'yorha-network',
		network: 'yorha-network',
		blocks: 'yorha-evidence',
		layers: 'yorha-evidence',
		'file-text': 'yorha-evidence',
		database: 'yorha-integrity',
		'shield-check': 'yorha-integrity',
		scale: 'yorha-citation',
	};

	function resolveYorhaIcon(icon: string): string | null {
		if (icon.startsWith('yorha-')) return icon;
		return YORHA_ICON_MAP[icon] ?? null;
	}

	function resolveMonogram(label: string): string {
		const cleaned = label.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
		return cleaned.slice(0, 3) || 'IDX';
	}

	const resolvedCards = $derived.by(() => {
		if (cards.length > 0) return cards;
		if (!stats) return [];

		return [
			{ label: 'Documents', value: stats.documents, icon: 'yorha-law-book' },
			{ label: 'Nodes', value: stats.nodes, icon: 'yorha-network' },
			{ label: 'Chunks', value: stats.chunks, icon: 'yorha-evidence' },
			{ label: 'Embeddings', value: stats.embeddings, icon: 'yorha-integrity' },
		];
	});
</script>

<section class="csb-grid" aria-label="Corpus statistics">
	{#each resolvedCards as card}
		{@const yorhaIcon = resolveYorhaIcon(card.icon)}
		<article class="csb-card">
			<div class="csb-icon-box" aria-hidden="true">
				{#if yorhaIcon}
					<Icon name={yorhaIcon} size={18} />
				{:else}
					<span class="csb-monogram">{resolveMonogram(card.label)}</span>
				{/if}
			</div>
			<div class="csb-body">
				<p class="csb-label">{card.label}</p>
				<p class="csb-value">{card.value.toLocaleString()}</p>
			</div>
		</article>
	{/each}
</section>

<style>
	.csb-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.75rem;
		min-width: 0;
		max-width: 100%;
	}
	@media (max-width: 1024px) {
		.csb-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 520px) {
		.csb-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	.csb-card {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
		overflow: hidden;
		box-sizing: border-box;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		padding: 0.75rem 0.9rem;
		box-shadow: none;
		color: #141312;
	}

	.csb-icon-box {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		background: #F4F1EA;
		border: 1px solid #1A1917;
		border-radius: 2px;
		color: #1A1917;
		box-shadow: none;
	}

	.csb-monogram {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		color: #1A1917;
	}

	.csb-body {
		min-width: 0;
	}

	.csb-label {
		margin: 0;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.14em;
		color: #6B6150;
		line-height: 1.2;
	}

	.csb-value {
		margin: 0.25rem 0 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 1.45rem;
		font-weight: 700;
		color: #141312;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
</style>
