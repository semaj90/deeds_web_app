<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		RECONSTRUCTION_LABEL,
		RENDER_LIMITS,
		createDemoRoomScene,
		primaryRays,
		renderScene,
		toRgbaBytes,
		type RenderOptions
	} from '$lib/webgpu/mbvh4-raytracer-v1.js';
	import { Mbvh4WebGpuEngine } from '$lib/webgpu/mbvh4-webgpu-engine.js';

	const WIDTH = 240;
	const HEIGHT = 180;
	const { scene, camera } = createDemoRoomScene();

	let canvas = $state<HTMLCanvasElement>();
	let mode = $state<RenderOptions['mode']>('raytrace');
	let samples = $state(8);
	let bounces = $state(3);
	let seed = $state(1);
	let backend = $state<'cpu' | 'webgpu'>('cpu');
	let fallback = $state('');
	let rendering = $state(false);
	let status = $state('Idle');
	let controller: AbortController | null = null;

	function draw(pixels: Float32Array) {
		canvas?.getContext('2d')?.putImageData(new ImageData(toRgbaBytes(pixels), WIDTH, HEIGHT), 0, 0);
	}

	async function render() {
		controller?.abort();
		const current = new AbortController();
		controller = current;
		rendering = true;
		const started = performance.now();
		fallback = '';
		let primary = 'CPU';
		try {
			let primaryHits: RenderOptions['primaryHits'];
			if (backend === 'webgpu' && mode === 'raytrace') {
				status = 'Tracing primary rays';
				const rays = primaryRays(camera, WIDTH, HEIGHT).map((dir) => ({
					origin: camera.position,
					dir,
					tMin: 0,
					tMax: 1e30
				}));
				const trace = await Mbvh4WebGpuEngine.getInstance().traceTriangles(scene, rays);
				if (controller !== current) return;
				current.signal.throwIfAborted();
				primaryHits = trace.hits;
				if (trace.backend === 'webgpu') primary = 'WebGPU';
				else fallback = `WebGPU not used (${trace.fallbackReason}). Rendered on the CPU.`;
			}
			const result = await renderScene(scene, camera, {
				mode,
				width: WIDTH,
				height: HEIGHT,
				samples,
				maxBounces: bounces,
				seed,
				primaryHits,
				signal: current.signal,
				onRow: (row, pixels) => {
					status = `Row ${row} of ${HEIGHT}`;
					if (row % 4 === 0 || row === HEIGHT) draw(pixels);
				}
			});
			status = `Done in ${((performance.now() - started) / 1000).toFixed(1)} s (${result.samples} spp, ${result.maxBounces} bounces, primary rays: ${primary})`;
		} catch (error) {
			if (controller !== current) return;
			status = current.signal.aborted
				? 'Cancelled'
				: `Failed: ${error instanceof Error ? error.message : String(error)}`;
		} finally {
			if (controller === current) rendering = false;
		}
	}

	onDestroy(() => {
		controller?.abort();
		controller = null;
	});
</script>

<svelte:head><title>Raytracer demo</title></svelte:head>

<main>
	<h1>Raytracer and path tracer</h1>
	<p>
		Synthetic room, {scene.materialIds.length} triangles, {scene.nodes.length} MBVH4 nodes. The CPU is
		the default. The WebGPU option traces only the primary rays of the raytrace mode; shading, shadow
		rays and path tracing stay on the CPU.
	</p>

	<div class="controls">
		<label>
			Mode
			<select bind:value={mode} disabled={rendering}>
				<option value="raytrace">Raytrace</option>
				<option value="pathtrace">Path trace</option>
			</select>
		</label>
		<label>
			Primary rays
			<select bind:value={backend} disabled={rendering || mode !== 'raytrace'}>
				<option value="cpu">CPU</option>
				<option value="webgpu">WebGPU</option>
			</select>
		</label>
		<label>
			Samples
			<input
				type="number"
				min="1"
				max={RENDER_LIMITS.maxSamples}
				bind:value={samples}
				disabled={rendering || mode === 'raytrace'}
			/>
		</label>
		<label>
			Bounces
			<input
				type="number"
				min="0"
				max={RENDER_LIMITS.maxBounces}
				bind:value={bounces}
				disabled={rendering || mode === 'raytrace'}
			/>
		</label>
		<label>
			Seed
			<input type="number" min="0" bind:value={seed} disabled={rendering || mode === 'raytrace'} />
		</label>
		<button type="button" onclick={render} disabled={rendering}>Render</button>
		<button type="button" onclick={() => controller?.abort()} disabled={!rendering}>Cancel</button>
	</div>

	<figure>
		<canvas bind:this={canvas} width={WIDTH} height={HEIGHT} aria-label={RECONSTRUCTION_LABEL}></canvas>
		<figcaption>{RECONSTRUCTION_LABEL}</figcaption>
	</figure>
	<p role="status">{status}</p>
	{#if fallback}
		<p role="alert">{fallback}</p>
	{/if}
</main>

<style>
	main {
		max-width: 52rem;
		margin: 0 auto;
		padding: 1rem;
		/* This route's light background otherwise gets the theme's near-white text. */
		color: #2b2620;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 0.75rem;
	}
	.controls label {
		display: grid;
		gap: 0.25rem;
	}
	/* The app theme paints labels and captions pale; the disclosure caption must stay readable. */
	.controls label,
	figcaption {
		color: inherit;
		opacity: 1;
	}
	input {
		width: 6rem;
	}
	figure {
		margin: 1rem 0;
	}
	canvas {
		width: 100%;
		aspect-ratio: 4 / 3;
		background: #000;
		image-rendering: pixelated;
	}
</style>
