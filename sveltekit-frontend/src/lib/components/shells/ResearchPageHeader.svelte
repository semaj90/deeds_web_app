<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		subtitle?: string;
		meta?: Snippet;
		tabs?: Snippet;
		actions?: Snippet;
	}

	let { title, subtitle = '', meta, tabs, actions }: Props = $props();
</script>

<div class="rph-stack">
	<header class="rph-card">
		<div class="rph-heading">
			<h1 class="rph-title">{title}</h1>
			{#if subtitle}
				<p class="rph-subtitle">{subtitle}</p>
			{/if}
		</div>
		{#if meta}
			<div class="rph-meta">
				{@render meta()}
			</div>
		{/if}
	</header>

	{#if tabs || actions}
		<div class="rph-toolbar">
			<div class="rph-tabs">
				{#if tabs}{@render tabs()}{/if}
			</div>
			<div class="rph-actions">
				{#if actions}{@render actions()}{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.rph-stack {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		margin-bottom: 1rem;
	}

	.rph-card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 1.125rem 1.375rem;
		border-radius: 0.75rem;
		background: var(--t-surface, #fffdf9);
		border: 1px solid var(--t-border, rgba(35, 29, 22, 0.12));
		box-shadow: 0 1px 2px rgba(24, 18, 12, 0.04);
	}

	.rph-heading {
		min-width: 0;
	}

	.rph-title {
		margin: 0;
		font-size: 1.625rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1.15;
		color: var(--t-text, #1c1814);
	}

	.rph-subtitle {
		margin: 0.25rem 0 0;
		font-size: 0.8125rem;
		color: var(--t-text-muted, rgba(28, 24, 20, 0.65));
	}

	.rph-meta {
		text-align: right;
		font-size: 0.75rem;
		line-height: 1.5;
		color: var(--t-text-muted, rgba(28, 24, 20, 0.7));
	}

	.rph-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	.rph-tabs {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		flex-wrap: wrap;
	}

	.rph-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
</style>
