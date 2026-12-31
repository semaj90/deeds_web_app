<script lang="ts">
	import {
		buildCi4LodPyramidV1,
		decodeCi4ToRgbaV1,
		generateMaterialIndicesV1,
		hexPaletteToRgbaBytesV1,
		unpackCi4IndicesV1,
		type ProceduralMaterialSpecV1
	} from '$lib/spatial/procedural-material-bank-v1.js';
	import { sha256BytesHexSync } from '$lib/reconstruction/sha256-sync-v1.js';

	let { material }: { material: ProceduralMaterialSpecV1 } = $props();
	let canvas = $state<HTMLCanvasElement>();
	let level = $state(0);
	const rungs = $derived(buildCi4LodPyramidV1(
		generateMaterialIndicesV1(material.id, 128, material.defaultSeed), material.id
	));
	const selected = $derived(rungs[level]!);

	$effect(() => {
		const context = canvas?.getContext('2d');
		if (!context) return;
		const pixels = decodeCi4ToRgbaV1(unpackCi4IndicesV1(selected.packedBlob, selected.size), material.paletteHex);
		context.putImageData(new ImageData(new Uint8ClampedArray(pixels), selected.size, selected.size), 0, 0);
	});

	function download() {
		const palette = hexPaletteToRgbaBytesV1(material.paletteHex);
		const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
		const pack = {
			schema: 'atlas.procedural-ci4-lod-pack.v1',
			source: 'procedural-material-bank-v1',
			id: 'texture:' + material.id,
			seed: material.defaultSeed,
			pixelFormat: 'CI4',
			indexOrder: 'low nibble first, row-major',
			palette: { format: 'RGBA8', hex: hex(palette), sha256: sha256BytesHexSync(palette) },
			lods: rungs.map((rung) => ({
				level: rung.lodTier,
				width: rung.size,
				height: rung.size,
				packedBytes: rung.packedBytes,
				packedHex: hex(rung.packedBlob),
				sha256: rung.sha256
			}))
		};
		const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = material.id + '-ci4-lods.json';
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
</script>

<section class="texture-preview" aria-label="Texture LOD preview">
	<canvas bind:this={canvas} width={selected.size} height={selected.size} aria-label={material.label + ' texture'}></canvas>
	<div class="texture-controls">
		<label>
			Texture resolution
			<select bind:value={level}>
				{#each rungs as rung, i (rung.lodTier)}
					<option value={i}>{rung.size} × {rung.size}</option>
				{/each}
			</select>
		</label>
		<output>{selected.packedBytes.toLocaleString()} B packed · shared 64 B RGBA8 palette</output>
		<button type="button" onclick={download}>Download CI4 LOD pack</button>
	</div>
</section>

<style>
	.texture-preview { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; }
	canvas { width: min(100%, 192px); height: auto; aspect-ratio: 1; image-rendering: pixelated; display: block; }
	.texture-controls { display: grid; gap: 0.55rem; justify-items: start; }
	label { display: grid; gap: 0.25rem; }
	button, select { padding: 0.35rem 0.55rem; border: 1px solid currentColor; background: transparent; color: inherit; }
</style>
