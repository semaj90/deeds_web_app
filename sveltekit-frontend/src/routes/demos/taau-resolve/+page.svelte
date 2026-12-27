<script lang="ts">
	import { onMount } from 'svelte';
	import { runTaauWebGpuCanaryV1, type TaauWebGpuRunResultV1 } from '$lib/webgpu/taau-webgpu-runner-v1.js';

	let result = $state<TaauWebGpuRunResultV1 | null>(null);
	let running = $state(false);
	let currCanvas: HTMLCanvasElement | undefined = $state();
	let resolvedCanvas: HTMLCanvasElement | undefined = $state();

	async function runCanary() {
		running = true;
		try {
			result = await runTaauWebGpuCanaryV1({
				renderWidth: 64,
				renderHeight: 64,
				displayWidth: 128,
				displayHeight: 128,
				frames: 8,
			});
		} finally {
			running = false;
		}
	}

	$effect(() => {
		if (!result?.currRgba || !currCanvas) return;
		currCanvas.width = result.renderWidth;
		currCanvas.height = result.renderHeight;
		const ctx = currCanvas.getContext('2d');
		if (ctx) {
			ctx.putImageData(
				new ImageData(new Uint8ClampedArray(result.currRgba), result.renderWidth, result.renderHeight),
				0,
				0
			);
		}
	});

	$effect(() => {
		if (!result?.resolvedRgba || !resolvedCanvas) return;
		resolvedCanvas.width = result.displayWidth;
		resolvedCanvas.height = result.displayHeight;
		const ctx = resolvedCanvas.getContext('2d');
		if (ctx) {
			ctx.putImageData(
				new ImageData(new Uint8ClampedArray(result.resolvedRgba), result.displayWidth, result.displayHeight),
				0,
				0
			);
		}
	});

	onMount(() => {
		void runCanary();
	});
</script>

<main class="keep-dark-shell min-h-screen bg-[#0c0e16] p-6 font-mono text-slate-200">
	<div class="mx-auto max-w-5xl space-y-6">
		<header class="border border-slate-700 bg-slate-900/80 p-4">
			<p class="text-xs uppercase tracking-widest text-amber-400">
				WEBGPU · WGSL 5-STAGE COMPUTE · HALTON(2,3) JITTER · REVERSED-Z
			</p>
			<h1 class="mt-1 text-xl font-bold text-white">
				TAAU Resolve Live WebGPU Canary (64×64 → 128×128)
			</h1>
		</header>

		<div class="flex items-center gap-3">
			<button
				type="button"
				onclick={() => void runCanary()}
				disabled={running}
				class="border border-sky-500 bg-sky-950 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900 disabled:opacity-50"
			>
				{running ? 'Running 8 Frames...' : 'Re-run 8-Frame WebGPU Pass'}
			</button>

			{#if result}
				<span
					class="border px-3 py-1.5 text-xs font-bold {result.status === 'PASS'
						? 'border-emerald-500 bg-emerald-950 text-emerald-300'
						: result.status === 'NO_WEBGPU'
							? 'border-amber-500 bg-amber-950 text-amber-300'
							: 'border-rose-500 bg-rose-950 text-rose-300'}"
				>
					STATUS: {result.status}
				</span>
			{/if}
		</div>

		{#if result}
			<section class="grid gap-4 md:grid-cols-2">
				<div class="border border-slate-700 bg-slate-900/70 p-4">
					<h2 class="mb-2 text-sm font-semibold text-slate-100">
						Input Render Frame ({result.renderWidth}×{result.renderHeight})
					</h2>
					<canvas
						bind:this={currCanvas}
						class="h-64 w-64 border border-slate-600 [image-rendering:pixelated]"
					></canvas>
				</div>
				<div class="border border-slate-700 bg-slate-900/70 p-4">
					<h2 class="mb-2 text-sm font-semibold text-slate-100">
						TAAU Resolved Output ({result.displayWidth}×{result.displayHeight})
					</h2>
					<canvas
						bind:this={resolvedCanvas}
						class="h-64 w-64 border border-emerald-700 [image-rendering:pixelated]"
					></canvas>
				</div>
			</section>

			<section class="border border-slate-700 bg-slate-900/70 p-4 text-xs">
				<h2 class="mb-2 text-sm font-semibold text-white">Readback Telemetry</h2>
				<div class="grid gap-2 sm:grid-cols-3">
					<div>Backend: <span class="text-sky-300">{result.backend}</span></div>
					<div>Adapter: <span class="text-sky-300">{result.adapterName}</span></div>
					<div>Frames: <span class="text-sky-300">{result.framesRun}</span></div>
					<div>Elapsed: <span class="text-sky-300">{result.elapsedMs} ms</span></div>
					<div>Non-zero px: <span class="text-emerald-300">{result.nonZeroPixels}/{result.totalDisplayPixels}</span></div>
					<div>Mean luma diff: <span class="text-emerald-300">{result.meanLumaDiff}</span></div>
					<div>Max channel diff: <span class="text-amber-300">{result.maxChannelDiff}</span></div>
				</div>
				{#if result.error}
					<p class="mt-3 border border-rose-700 bg-rose-950/60 p-2 text-rose-200">{result.error}</p>
				{/if}
			</section>
		{/if}
	</div>
</main>
