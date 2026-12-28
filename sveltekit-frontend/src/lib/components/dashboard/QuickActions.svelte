<!--
  QuickActions Component - YoRHa Detective Style
  Quick action buttons panel with icons

  Usage:
    <QuickActions
      actions={[
        { id: 'new-case', icon: 'gavel', label: 'New Case', onClick: () => goto('/cases/new') },
        { id: 'upload', icon: 'upload', label: 'Upload Evidence', onClick: () => goto('/evidence') }
      ]}
    />
-->
<script lang="ts">
	import Icon from '$lib/components/ui/Icon.svelte';
	import Button from '$lib/components/ui/Button.svelte';

	export interface QuickAction {
		id: string;
		icon: string;
		label: string;
		description?: string;
		variant?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
		disabled?: boolean;
		onClick: () => void;
	}

	interface Props {
		actions?: QuickAction[];
		title?: string;
		layout?: 'grid' | 'list';
		compact?: boolean;
	}

	let {
		actions = [],
		title = 'Quick Actions',
		layout = 'grid',
		compact = false
	}: Props = $props();

	function getVariantClass(variant: QuickAction['variant']): string {
		switch (variant) {
			case 'primary': return 'action-primary';
			case 'success': return 'action-success';
			case 'warning': return 'action-warning';
			case 'danger': return 'action-danger';
			default: return 'action-default';
		}
	}
</script>

<div class="quick-actions-box">
	<div class="actions-header">
		<div class="actions-title-wrapper">
			<span class="title-icon-wrap" aria-hidden="true">
				<Icon name="yorha-ai-assistant" size={16} />
			</span>
			<h3 class="actions-title">{title}</h3>
		</div>
	</div>

	<div class="actions-content {layout === 'grid' ? 'actions-grid' : 'actions-list'} {compact ? 'actions-compact' : ''}">
		{#each actions as action (action.id)}
			<button
				type="button"
				class="action-button {getVariantClass(action.variant)}"
				onclick={action.onClick}
				disabled={action.disabled}
			>
				<div class="action-icon-wrapper" aria-hidden="true">
					<Icon name={action.icon} size={18} />
				</div>
				<div class="action-content">
					<div class="action-label">{action.label}</div>
					{#if action.description && !compact}
						<div class="action-description">{action.description}</div>
					{/if}
				</div>
				<span class="action-arrow" aria-hidden="true" style="font-size: 0.95rem; line-height: 1;">
					›
				</span>
			</button>
		{/each}

		{#if actions.length === 0}
			<div class="no-actions">
				<span class="no-actions-icon" aria-hidden="true">
					<Icon name="yorha-warning" size={28} />
				</span>
				<p class="no-actions-text">No quick actions available</p>
			</div>
		{/if}
	</div>
</div>

<style>
	.quick-actions-box {
		display: flex;
		flex-direction: column;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		overflow: hidden;
		color: #141312;
	}

	.actions-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.65rem 1rem;
		border-bottom: 1px solid #1A1917;
		background: #F4F1EA;
	}

	.actions-title-wrapper {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.title-icon-wrap {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: #67140F;
		flex-shrink: 0;
	}

	.actions-title {
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.85rem;
		font-weight: 700;
		color: #141312;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		margin: 0;
	}

	.actions-content {
		padding: 0.75rem;
	}

	.actions-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 0.6rem;
	}

	.actions-list {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.actions-compact .action-button {
		padding: 0.65rem 0.75rem;
	}

	.action-button {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding: 0.85rem;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
		transition: background-color 0.14s ease, border-color 0.14s ease;
		text-align: left;
		width: 100%;
		font-family: inherit;
		color: #141312;
	}

	.action-button:hover:not(:disabled) {
		background: #F4F1EA;
		border-color: #67140F;
	}

	.action-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.action-icon-wrapper {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.15rem;
		height: 2.15rem;
		background: #F4F1EA;
		border: 1px solid #1A1917;
		border-radius: 2px;
		color: #141312;
		flex-shrink: 0;
	}

	.action-content {
		flex: 1;
		min-width: 0;
	}

	.action-label {
		font-size: 0.82rem;
		font-weight: 700;
		color: #141312;
		margin-bottom: 0.1rem;
	}

	.action-description {
		font-size: 0.73rem;
		color: #483D36;
		line-height: 1.3;
	}

	.action-arrow {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: #483D36;
		flex-shrink: 0;
	}

	.action-button:hover:not(:disabled) .action-arrow {
		color: #67140F;
	}

	/* Variant styles */
	.action-primary .action-icon-wrapper {
		background: #1A1917;
		border-color: #1A1917;
		color: #FAF8F3;
	}

	.action-success .action-icon-wrapper {
		background: #E1F5EC;
		border-color: #166534;
		color: #166534;
	}

	.action-warning .action-icon-wrapper {
		background: #FFF3CC;
		border-color: #8A5A00;
		color: #8A5A00;
	}

	.action-danger .action-icon-wrapper {
		background: #FAECEB;
		border-color: #67140F;
		color: #67140F;
	}

	.no-actions {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 2rem 1rem;
		text-align: center;
	}

	.no-actions-icon {
		display: inline-flex;
		color: #6B6150;
		margin-bottom: 0.65rem;
	}

	.no-actions-text {
		font-size: 0.85rem;
		color: #483D36;
		margin: 0;
	}
</style>
