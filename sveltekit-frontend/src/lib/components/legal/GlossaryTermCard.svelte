<script lang="ts">
	type GlossaryTerm = {
		id: string;
		term: string;
		definition: string;
		category?: string | null;
		jurisdiction?: string | null;
		relatedTerms?: string[];
		sources?: string[];
	};

	let {
		term,
		selected = false,
		variant = 'dark',
		onSelect,
	}: {
		term: GlossaryTerm;
		selected?: boolean;
		variant?: 'dark' | 'light';
		onSelect?: (id: string) => void;
	} = $props();

	const categoryLabels: Record<string, string> = {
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
</script>

<button
	type="button"
	class="gtc-card"
	class:gtc-light={variant === 'light'}
	class:gtc-dark={variant === 'dark'}
	class:gtc-selected={selected}
	onclick={() => onSelect?.(term.id)}
>
	<div class="gtc-top">
		<div class="gtc-text">
			<p class="gtc-title">{term.term}</p>
			<p class="gtc-def">{term.definition}</p>
		</div>
		<span class="gtc-badge">
			{categoryLabels[term.category ?? 'general'] ?? term.category ?? 'General'}
		</span>
	</div>

	<div class="gtc-meta">
		<span>{term.jurisdiction ?? 'Federal/State'}</span>
		<span aria-hidden="true">·</span>
		<span>{term.relatedTerms?.length ?? 0} related</span>
		<span aria-hidden="true">·</span>
		<span>{term.sources?.length ?? 0} sources</span>
	</div>
</button>

<style>
	.gtc-card {
		display: block;
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
		overflow: hidden;
		text-align: left;
		padding: 0.75rem 0.85rem;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}

	/* Editorial cream dossier card (default light) */
	.gtc-light {
		background: #FAF8F3;
		border: 1px solid #1A1917;
		color: #141312;
	}
	.gtc-light:hover {
		background: #F4F1EA;
		border-color: #67140F;
	}
	.gtc-light.gtc-selected {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}

	/* Dark surface variant (kept flat 2px, no shadow) */
	.gtc-dark {
		background: #22201D;
		border: 1px solid rgba(201, 168, 106, 0.35);
		color: #FAF8F3;
	}
	.gtc-dark:hover {
		background: #2A2723;
		border-color: #C9A86A;
	}
	.gtc-dark.gtc-selected {
		background: #1A1917;
		border-color: #C9A86A;
		color: #FAF8F3;
	}

	.gtc-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.gtc-text {
		flex: 1;
		min-width: 0;
	}

	.gtc-title {
		margin: 0;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.88rem;
		font-weight: 700;
		line-height: 1.25;
		color: inherit;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.gtc-def {
		margin: 0.3rem 0 0;
		font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
		font-size: 0.74rem;
		line-height: 1.45;
		color: #483D36;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.gtc-selected .gtc-def,
	.gtc-dark .gtc-def {
		color: #D8D1C2;
	}

	.gtc-badge {
		flex-shrink: 0;
		padding: 0.125rem 0.375rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #141312;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.58rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		line-height: 1.3;
	}
	.gtc-selected .gtc-badge,
	.gtc-dark .gtc-badge {
		border-color: rgba(201, 168, 106, 0.55);
		background: #2A2723;
		color: #C9A86A;
	}

	.gtc-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem;
		margin-top: 0.5rem;
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 0.625rem;
		color: #6B6150;
	}
	.gtc-selected .gtc-meta,
	.gtc-dark .gtc-meta {
		color: #C9A86A;
	}
</style>
