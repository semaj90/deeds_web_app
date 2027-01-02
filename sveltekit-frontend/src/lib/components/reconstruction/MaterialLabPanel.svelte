<script lang="ts">
	import {
		MATERIAL_DESCRIPTOR_BYTES_V1,
		N64_TMEM_BYTES_V1,
		PROCEDURAL_MATERIAL_BANK_V1,
		RENDER_MODES_V1,
		buildCi4LodPyramidV1,
		buildMaterialBankManifestV1,
		buildRetroPbrProceduralMaterialV1,
		decodeCi4ToRgbaV1,
		encodePixelPayloadSizeV1,
		generateMaterialIndicesV1,
		packMaterialDescriptor32bV1,
		specToDescriptorV1,
		type PixelEncodingKindV1,
		type ProceduralMaterialKindV1,
		type RenderModeIdV1
	} from '$lib/spatial/procedural-material-bank-v1.js';
	import {
		RETRO_PBR_MATERIAL_REVISION_V1,
		RETRO_PBR_PALETTE_BYTES_V1,
		planRetroPbrBudgetV1,
		unpackRetroPbrToMapsV1,
		type NormalV1
	} from '$lib/spatial/retro-pbr-material-texel-v1.js';

	const bankManifest = buildMaterialBankManifestV1();

	let selectedId = $state<ProceduralMaterialKindV1>('brick');
	let resolution = $state<16 | 32 | 64 | 128>(64);
	let encoding = $state<PixelEncodingKindV1>('4bpp');
	let seed = $state<number>(42);
	let renderMode = $state<RenderModeIdV1>('toon');
	let retroPbrTslPreview = $state(false);
	let retroPbrNormalStrength = $state(1.0);
	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let pbrAlbedoCanvas = $state<HTMLCanvasElement | null>(null);
	let pbrNormalCanvas = $state<HTMLCanvasElement | null>(null);
	let pbrRoughnessCanvas = $state<HTMLCanvasElement | null>(null);
	let pbrAoCanvas = $state<HTMLCanvasElement | null>(null);

	const retroPbrPayloadBytes = $derived(resolution * resolution * 2 + RETRO_PBR_PALETTE_BYTES_V1);
	const retroPbrGpuUploadBytes = $derived(resolution * resolution * 4 + RETRO_PBR_PALETTE_BYTES_V1);
	const retroPbrBudget = $derived(planRetroPbrBudgetV1(838_272, retroPbrPayloadBytes, 0));

	const selectedSpec = $derived(
		PROCEDURAL_MATERIAL_BANK_V1.find((m) => m.id === selectedId) ?? PROCEDURAL_MATERIAL_BANK_V1[6]!
	);

	const retroPbrPreviewData = $derived.by(() => {
		if (!retroPbrTslPreview) return null;
		const size = resolution;
		const count = size * size;
		const baseRoughness = selectedSpec.roughness / 255;
		const normals: NormalV1[] = new Array(count);
		const roughness = new Float32Array(count);
		const ao = new Float32Array(count);
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const i = y * size + x;
				const nx = Math.sin((x / size) * Math.PI * 4) * 0.25 * retroPbrNormalStrength;
				const ny = Math.cos((y / size) * Math.PI * 4) * 0.25 * retroPbrNormalStrength;
				const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
				normals[i] = [nx, ny, nz];
				roughness[i] = Math.min(1, Math.max(0, baseRoughness + (((x ^ y) & 3) - 1.5) * 0.05));
				ao[i] = Math.min(1, Math.max(0.2, 0.85 - ((x % 8 === 0 || y % 8 === 0) ? 0.35 : 0)));
			}
		}
		const built = buildRetroPbrProceduralMaterialV1(selectedSpec, size, { normals, roughness, ao }, seed);
		const maps = unpackRetroPbrToMapsV1(built.asset);
		return { asset: built.asset, angularErrorDegrees: built.angularErrorDegrees, maps };
	});
	const payloadStats = $derived(encodePixelPayloadSizeV1(resolution, encoding));
	const descriptorBytes = $derived(packMaterialDescriptor32bV1(specToDescriptorV1(selectedSpec, seed)));
	const descriptorHex = $derived(
		Array.from(descriptorBytes)
			.map((b) => b.toString(16).padStart(2, '0'))
			.join('')
	);
	const fitsTmem = $derived(payloadStats.packedBytes + payloadStats.paletteBytes <= N64_TMEM_BYTES_V1);
	const pyramidStats = $derived.by(() => {
		const idx128 = generateMaterialIndicesV1(selectedSpec.id, 128, seed);
		return buildCi4LodPyramidV1(idx128, selectedSpec.id).map((r) => ({
			size: r.size,
			lodTier: r.lodTier,
			packedBytes: r.packedBytes,
			fits: r.fitsN64Tmem4KiB
		}));
	});

	$effect(() => {
		if (!canvasEl) return;
		const size = resolution;
		const indices = generateMaterialIndicesV1(selectedSpec.id, size, seed);
		const rgba = decodeCi4ToRgbaV1(indices, selectedSpec.paletteHex);
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;
		canvasEl.width = size;
		canvasEl.height = size;
		const img = new ImageData(new Uint8ClampedArray(rgba), size, size);
		ctx.putImageData(img, 0, 0);
	});

	$effect(() => {
		const data = retroPbrPreviewData;
		if (!data) return;
		const pairs: Array<[HTMLCanvasElement | null, Uint8Array]> = [
			[pbrAlbedoCanvas, data.maps.albedoRgba],
			[pbrNormalCanvas, data.maps.normalRgba],
			[pbrRoughnessCanvas, data.maps.roughnessRgba],
			[pbrAoCanvas, data.maps.aoRgba]
		];
		for (const [el, bytes] of pairs) {
			if (!el) continue;
			const ctx = el.getContext('2d');
			if (!ctx) continue;
			el.width = data.maps.width;
			el.height = data.maps.height;
			ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes), data.maps.width, data.maps.height), 0, 0);
		}
	});
</script>

<section class="mt-4 rounded border border-slate-700 bg-slate-900 p-4 font-mono text-xs text-slate-100">
	<header class="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 pb-2">
		<div>
			<div class="text-[11px] uppercase tracking-widest text-sky-400">TEX-01 · TEX-05 · Material Lab (CHR3D / CI4)</div>
			<h2 class="text-sm font-bold" style="color: #f1f5f9;">
				{bankManifest.materialCount}-Material Procedural Bank · {bankManifest.totalPackedPixelBytes.toLocaleString()} B pixels + {bankManifest.totalPaletteBytes} B palettes
			</h2>
		</div>
		<div class="flex flex-wrap gap-1">
			{#each RENDER_MODES_V1 as mode (mode.id)}
				<button
					type="button"
					onclick={() => (renderMode = mode.id)}
					aria-pressed={renderMode === mode.id}
					class="rounded border px-2 py-0.5 text-[11px]"
					style={renderMode === mode.id
						? 'background: #38bdf8; color: #09101a; border-color: #7dd3fc; font-weight: 700;'
						: 'background: #141824; color: #cbd5e1; border-color: #334155;'}
				>
					{mode.label}
				</button>
			{/each}
		</div>
	</header>

	<div class="grid grid-cols-1 gap-4 md:grid-cols-3">
		<div>
			<div class="mb-1.5 text-[11px] uppercase tracking-wider text-slate-400">Asset Bank (CI4 4bpp)</div>
			<div class="grid grid-cols-3 gap-1.5">
				{#each PROCEDURAL_MATERIAL_BANK_V1 as mat (mat.id)}
					<button
						type="button"
						onclick={() => {
							selectedId = mat.id;
							resolution = mat.width;
							seed = mat.defaultSeed;
						}}
						aria-pressed={selectedId === mat.id}
						class="flex flex-col items-start gap-0.5 rounded border px-2 py-1.5 text-left text-[11px]"
						style={selectedId === mat.id
							? 'display:flex;flex-direction:column;align-items:flex-start;background:#1e293b;color:#f8fafc;border-color:#38bdf8;'
							: 'display:flex;flex-direction:column;align-items:flex-start;background:#0c0e16;color:#94a3b8;border-color:#334155;'}
					>
						<div class="w-full font-semibold">{mat.label}</div>
						<div class="text-[10px] text-slate-400">{mat.width}² · {(mat.width * mat.height) >> 1} B</div>
					</button>
				{/each}
			</div>

			<div class="mt-3 flex flex-wrap gap-1">
				{#each [16, 32, 64, 128] as const as r (r)}
					<button
						type="button"
						onclick={() => (resolution = r)}
						class="rounded border px-2 py-0.5 text-[11px]"
						style={resolution === r
							? 'background: #10b981; color: #052e16; border-color: #34d399; font-weight: 700;'
							: 'background: #0c0e16; color: #cbd5e1; border-color: #334155;'}
					>
						{r}²
					</button>
				{/each}
				{#each ['2bpp', '4bpp', '8bpp', 'rgba8'] as const as enc (enc)}
					<button
						type="button"
						onclick={() => (encoding = enc)}
						class="rounded border px-2 py-0.5 text-[11px]"
						style={encoding === enc
							? 'background: #f59e0b; color: #1f1404; border-color: #fbbf24; font-weight: 700;'
							: 'background: #0c0e16; color: #cbd5e1; border-color: #334155;'}
					>
						{enc}
					</button>
				{/each}
			</div>

			<label class="mt-3 flex items-center gap-2 text-[11px] text-slate-300">
				<span>Seed</span>
				<input
					type="number"
					min="0"
					max="65535"
					bind:value={seed}
					class="w-24 rounded border border-slate-600 bg-slate-950 px-2 py-0.5 text-slate-100"
				/>
			</label>

			<label class="mt-2 flex items-center gap-2 text-[11px] text-slate-300">
				<input
					type="checkbox"
					bind:checked={retroPbrTslPreview}
					data-testid="retro-pbr-tsl-toggle"
					class="accent-sky-400"
				/>
				<span>Opt-in Retro-PBR TSL preview (experimental; CI4 default)</span>
			</label>
		</div>

		<div class="flex flex-col items-center justify-center rounded border border-slate-700 bg-slate-950 p-3">
			<canvas
				bind:this={canvasEl}
				class="h-40 w-40 rounded border border-slate-600"
				style="image-rendering: pixelated;"
				aria-label="Procedural CI4 material tile preview"
			></canvas>
			<div class="mt-2 flex flex-wrap justify-center gap-1">
				{#each selectedSpec.paletteHex as swatch, idx (idx)}
					<span
						class="inline-block h-3.5 w-3.5 rounded-sm border border-slate-700"
						style="background: {swatch};"
						title="idx {idx}: {swatch}"
					></span>
				{/each}
			</div>
			<div class="mt-1.5 text-[10px] text-slate-400">
				{selectedSpec.label} · {resolution}×{resolution} · {encoding} · mode={renderMode} (transforms unchanged)
			</div>
		</div>

		<div class="space-y-2 rounded border border-slate-700 bg-slate-950 p-3 text-[11px]">
			<div class="flex justify-between">
				<span class="text-slate-400">Packed pixel payload</span>
				<span class="font-bold text-emerald-300">{payloadStats.packedBytes.toLocaleString()} B</span>
			</div>
			<div class="flex justify-between">
				<span class="text-slate-400">Palette overhead</span>
				<span class="text-slate-200">{payloadStats.paletteBytes} B</span>
			</div>
			<div class="flex justify-between">
				<span class="text-slate-400">RGBA8 decoded payload</span>
				<span class="text-slate-200">{payloadStats.rgbaBytes.toLocaleString()} B</span>
			</div>
			<div class="flex justify-between">
				<span class="text-slate-400">Savings vs RGBA8</span>
				<span class="font-bold text-sky-300">{payloadStats.reductionPct}%</span>
			</div>
			<div class="flex justify-between">
				<span class="text-slate-400">N64 4 KiB TMEM fit</span>
				<span class={fitsTmem ? 'text-emerald-300' : 'text-amber-300'}>
					{fitsTmem ? 'FITS' : 'STREAM TILES'}
				</span>
			</div>

			<div class="border-t border-slate-800 pt-2">
				<div class="mb-1 text-[10px] uppercase tracking-wider text-slate-400">SNES/N64 CI4 LOD Ladder (10,880 B total)</div>
				<div class="grid grid-cols-4 gap-1 text-center text-[10px]">
					{#each pyramidStats as r (r.lodTier)}
						<div class="rounded border border-slate-700 bg-slate-900 py-1">
							<div class="font-bold text-sky-300">{r.lodTier}</div>
							<div>{r.size}²</div>
							<div class={r.fits ? 'text-emerald-300' : 'text-amber-300'}>{r.packedBytes} B</div>
						</div>
					{/each}
				</div>
			</div>

			<div class="border-t border-slate-800 pt-2">
				<div class="mb-0.5 text-[10px] text-slate-400">
					MaterialDescriptor{MATERIAL_DESCRIPTOR_BYTES_V1}B_v1 (256 = 8 KiB)
				</div>
				<div class="break-all rounded border border-slate-800 bg-slate-900 p-1.5 text-[10px] text-amber-200">
					{descriptorHex}
				</div>
			</div>

			{#if retroPbrTslPreview}
				<div
					class="space-y-1.5 rounded border border-sky-700/60 bg-sky-950/30 p-2 text-[10px]"
					role="status"
					data-testid="retro-pbr-tsl-budget"
				>
					<div class="font-bold text-sky-300">{RETRO_PBR_MATERIAL_REVISION_V1}</div>
					<div class="flex justify-between">
						<span class="text-slate-300">Packed C/N/R/A + LUT</span>
						<span class="text-emerald-300">{retroPbrPayloadBytes.toLocaleString()} B</span>
					</div>
					<div class="flex justify-between">
						<span class="text-slate-300">Planned GPU upload</span>
						<span class="text-amber-200">{retroPbrGpuUploadBytes.toLocaleString()} B</span>
					</div>
					<div class="flex justify-between">
						<span class="text-slate-300">1 MiB hard-limit headroom</span>
						<span class={retroPbrBudget.withinTarget ? 'text-emerald-300' : 'text-rose-300'}>
							{retroPbrBudget.hardLimitRemaining.toLocaleString()} B ({retroPbrBudget.withinTarget ? 'FITS' : retroPbrBudget.withinHardLimit ? 'HARD-LIMIT ONLY' : 'OVER'})
						</span>
					</div>
					{#if retroPbrPreviewData}
						<label class="flex items-center justify-between gap-2 pt-1 text-slate-300">
							<span>Normal strength ({retroPbrNormalStrength.toFixed(2)})</span>
							<input
								type="range"
								min="0"
								max="2"
								step="0.1"
								bind:value={retroPbrNormalStrength}
								class="w-24 accent-sky-400"
							/>
						</label>
						<div class="flex justify-between text-slate-400">
							<span>Normal quant error (deg)</span>
							<span>
								mean {retroPbrPreviewData.angularErrorDegrees.mean.toFixed(2)}° · max {retroPbrPreviewData.angularErrorDegrees.max.toFixed(2)}°
							</span>
						</div>
						<div class="grid grid-cols-4 gap-1 pt-1 text-center" data-testid="retro-pbr-channel-strip">
							<div>
								<canvas bind:this={pbrAlbedoCanvas} class="mx-auto h-10 w-10 rounded border border-slate-700" style="image-rendering: pixelated;" aria-label="Retro-PBR Albedo"></canvas>
								<div class="mt-0.5 text-[9px] text-slate-400">Albedo</div>
							</div>
							<div>
								<canvas bind:this={pbrNormalCanvas} class="mx-auto h-10 w-10 rounded border border-slate-700" style="image-rendering: pixelated;" aria-label="Retro-PBR Normal"></canvas>
								<div class="mt-0.5 text-[9px] text-slate-400">Normal</div>
							</div>
							<div>
								<canvas bind:this={pbrRoughnessCanvas} class="mx-auto h-10 w-10 rounded border border-slate-700" style="image-rendering: pixelated;" aria-label="Retro-PBR Roughness"></canvas>
								<div class="mt-0.5 text-[9px] text-slate-400">Rough</div>
							</div>
							<div>
								<canvas bind:this={pbrAoCanvas} class="mx-auto h-10 w-10 rounded border border-slate-700" style="image-rendering: pixelated;" aria-label="Retro-PBR AO"></canvas>
								<div class="mt-0.5 text-[9px] text-slate-400">AO</div>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</section>
