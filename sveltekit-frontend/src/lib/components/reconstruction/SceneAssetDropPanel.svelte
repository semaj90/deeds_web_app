<script lang="ts">
	import { loadSceneAssetObjectV1 } from './scene-asset-loader-three-v1.js';
	import {
		readSceneAssetFileV1,
		type SceneLocalAssetV1
	} from './scene-asset-drop-v1.js';

	let { onload }: { onload: (asset: SceneLocalAssetV1, object: Awaited<ReturnType<typeof loadSceneAssetObjectV1>>) => void } = $props();
	let busy = $state(false);
	let dragging = $state(false);
	let status = $state('Drop a GLB, OBJ or FBX mesh here. SPZ is handled by the splat panel.');
	let error = $state('');

	async function loadFiles(files: File[]) {
		if (busy) return;
		busy = true;
		error = '';
		for (const file of files) {
			try {
				const asset = await readSceneAssetFileV1(file);
				if (asset.format === 'spz') throw new Error('SPZ needs the WebGPU splat renderer.');
				const loaded = await loadSceneAssetObjectV1({ format: asset.format, bytes: asset.bytes });
				onload(asset, loaded);
				status = `${asset.name} · ${asset.byteLength.toLocaleString()} bytes · ${asset.sha256.slice(0, 19)}…`;
				if (loaded.blockedUrls.length) status += ` · blocked ${loaded.blockedUrls.length} external file reference(s)`;
			} catch (cause) {
				error = `${file.name}: ${cause instanceof Error ? cause.message : String(cause)}`;
			}
		}
		busy = false;
	}

	function pick(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (files.length) void loadFiles(files);
	}

	function drop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		void loadFiles(Array.from(event.dataTransfer?.files ?? []));
	}
</script>

<section class="asset-drop" data-testid="scene-local-asset-drop">
	<h3>Mesh asset drop</h3>
	<label
		class:dragging
		ondragover={(event) => { event.preventDefault(); dragging = true; }}
		ondragleave={() => (dragging = false)}
		ondrop={drop}
	>
		<span>{busy ? 'Loading mesh…' : 'Drop GLB, OBJ or FBX here'}</span>
		<small>Local files · 64 MiB cap · external file references blocked</small>
		<input type="file" accept=".glb,.obj,.fbx,.spz" multiple onchange={pick} disabled={busy} />
	</label>
	<p role="status">{status}</p>
	{#if error}<p role="alert" class="error">{error}</p>{/if}
</section>

<style>
	.asset-drop { display:grid; gap:8px; padding:10px; border:1px solid #cfc7b9; background:#faf8f3; }
	h3,p { margin:0; }
	h3 { font:700 12px ui-monospace,monospace; text-transform:uppercase; }
	label { display:grid; gap:4px; padding:12px; border:1px dashed #766348; background:#fffdf8; cursor:pointer; }
	label.dragging { border-color:#9b2721; background:#fff3e9; }
	label span { font-weight:700; font-size:12px; }
	small,p { color:#625e57; font-size:10px; }
	label input { max-width:100%; font-size:11px; }
	.error { color:#9b241f; }
</style>
