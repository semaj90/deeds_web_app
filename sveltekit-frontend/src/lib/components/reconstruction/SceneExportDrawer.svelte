<script lang="ts">
	import { Checkbox, Dialog } from 'bits-ui';
	import {
		defaultRenderSettingsV1,
		resolveRenderSettingsV1,
		type RenderCapabilitiesV1,
		type RenderSettingsV1
	} from '$lib/reconstruction/scene-render-contract-v1.js';

	let {
		open = $bindable(false),
		settings = $bindable(defaultRenderSettingsV1()),
		capabilities = { rayTraceUnavailable: null, taauUnavailable: null, taauAcceptsRayFrames: false },
		disabled = false,
		note = '',
		status = '',
		onpreview,
		onexport
	}: {
		open?: boolean;
		settings?: RenderSettingsV1;
		capabilities?: RenderCapabilitiesV1;
		disabled?: boolean;
		/** Measured render-time note for the ray traced path. */
		note?: string;
		status?: string;
		onpreview?: () => void;
		onexport: () => void;
	} = $props();

	const effective = $derived(resolveRenderSettingsV1(settings, capabilities));
</script>

	{#snippet toggle(id: string, text: string, checked: boolean, set: (value: boolean) => void, off: boolean)}
		<div class="option">
			<Checkbox.Root {id} bind:checked={() => checked, set} disabled={off} class="scene-export-check">
				{#snippet children({ checked: on })}
					<span aria-hidden="true">{on ? '✓' : ''}</span>
				{/snippet}
			</Checkbox.Root>
			<label for={id}>{text}</label>
		</div>
	{/snippet}

<Dialog.Root bind:open>
	<Dialog.Trigger class="trigger" {disabled}>Export options</Dialog.Trigger>
	<Dialog.Portal>
		<Dialog.Overlay class="scene-export-overlay" />
		<Dialog.Content class="scene-export-sheet">
			<header>
				<Dialog.Title level={2}>Export video</Dialog.Title>
				<Dialog.Close aria-label="Close export options">×</Dialog.Close>
			</header>
			<Dialog.Description>Demonstrative reconstruction — not original footage.</Dialog.Description>

			{@render toggle('scene-export-n64', 'N64 textures', settings.n64Textures, (v) => (settings.n64Textures = v), disabled)}
			{@render toggle('scene-export-taau', 'TAAU upscale', settings.taauUpscale, (v) => (settings.taauUpscale = v), disabled)}
			{@render toggle('scene-export-ray-traced', 'Ray traced (slower)', settings.rayTraced, (v) => (settings.rayTraced = v), disabled)}

			{#each effective.fallbacks as fallback (fallback.feature)}
				<p data-testid="render-fallback">{fallback.feature} will not run: {fallback.reason}</p>
			{/each}
			{#if effective.applied.rayTraced}
				<fieldset {disabled}>
					<legend>Ray tracing</legend>
					{@render toggle('scene-export-shadows', 'Shadows', settings.shadows, (v) => (settings.shadows = v), disabled)}
					{@render toggle('scene-export-ao', 'Ambient occlusion', settings.ambientOcclusion, (v) => (settings.ambientOcclusion = v), disabled)}
					{#if settings.ambientOcclusion}
						<label>AO radius <input type="range" min="0.1" max="10" step="0.1" bind:value={settings.aoRadius} /> {settings.aoRadius}</label>
						<label>AO samples <input type="range" min="1" max="32" bind:value={settings.aoSamples} /> {settings.aoSamples}</label>
					{/if}
					<label>Samples per pixel <input type="range" min="1" max="64" bind:value={settings.samplesPerPixel} /> {settings.samplesPerPixel}</label>
					<label>Bounces <input type="range" min="1" max="8" bind:value={settings.bounces} /> {settings.bounces}</label>
				</fieldset>
				{#if note}<p>{note}</p>{/if}
			{/if}

			{#if onpreview}
				<button type="button" disabled={disabled || !effective.applied.taauUpscale} onclick={onpreview}>Upscale preview</button>
			{/if}
			<button type="button" {disabled} onclick={onexport}>Export MP4</button>
			<p role="status">{status}</p>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	:global(.scene-export-overlay) {
		position: fixed;
		inset: 0;
		z-index: 60;
		background: rgb(0 0 0 / 0.45);
	}
	:global(.scene-export-sheet) {
		position: fixed;
		inset: 0 0 0 auto;
		z-index: 61;
		width: min(20rem, 100vw);
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 1rem;
		overflow-y: auto;
		background: #14161a;
		color: #e8e6e1;
		border-left: 1px solid #333842;
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		border: 1px solid #333842;
	}
	header,
	.option {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	header {
		justify-content: space-between;
	}
	:global(.scene-export-check) {
		width: 1.25rem;
		height: 1.25rem;
		display: inline-grid;
		place-items: center;
		border: 1px solid #8a909c;
		border-radius: 3px;
		background: transparent;
		color: inherit;
	}
</style>
