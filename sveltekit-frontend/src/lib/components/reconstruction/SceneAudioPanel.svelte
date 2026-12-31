<script lang="ts">
	import {
		SCENE_AUDIO_MAX_FILE_BYTES_V1,
		SCENE_AUDIO_MAX_TOTAL_BYTES_V1,
		SCENE_AUDIO_MAX_TRACKS_V1,
		sceneAudioTrackSchemaV1,
		type SceneAudioSelectionV1,
		type SceneAudioTrackV1
	} from '$lib/reconstruction/scene-audio-track-v1.js';
	import { sha256BytesHexSync } from '$lib/reconstruction/sha256-sync-v1.js';

	let {
		durationMs = 8000,
		disabled = false,
		onchange
	}: {
		/** Length of the video timeline. */
		durationMs?: number;
		disabled?: boolean;
		/** Called after every change with everything the export needs. */
		onchange: (selection: SceneAudioSelectionV1) => void;
	} = $props();

	type Field = 'offsetMs' | 'inMs' | 'outMs' | 'gain' | 'fadeInMs' | 'fadeOutMs';
	type Row = { id: number; file: File; track: SceneAudioTrackV1 };

	const FIELDS: { key: Field; label: string; step: number }[] = [
		{ key: 'offsetMs', label: 'Start (s)', step: 0.1 },
		{ key: 'inMs', label: 'In (s)', step: 0.1 },
		{ key: 'outMs', label: 'Out (s)', step: 0.1 },
		{ key: 'gain', label: 'Gain (1 = source)', step: 0.05 },
		{ key: 'fadeInMs', label: 'Fade in (s)', step: 0.1 },
		{ key: 'fadeOutMs', label: 'Fade out (s)', step: 0.1 }
	];

	let rows = $state<Row[]>([]);
	let pending = $state(0);
	let rejected = $state<string[]>([]);
	let dragging = $state(false);
	let nextId = 0;

	function problem(track: SceneAudioTrackV1): string | null {
		const parsed = sceneAudioTrackSchemaV1.safeParse(track);
		if (!parsed.success) return parsed.error.issues[0].message;
		return track.offsetMs < durationMs ? null : 'starts after the video ends';
	}

	const errors = $derived(
		rows.flatMap((row) => {
			const message = problem(row.track);
			return message ? [`${row.file.name}: ${message}`] : [];
		})
	);

	function emit() {
		onchange({
			tracks: rows.map((row) => ({ ...row.track })),
			files: rows.map((row) => row.file),
			errors: [...errors],
			ready: pending === 0 && errors.length === 0
		});
	}

	async function digest(file: File): Promise<string> {
		const bytes = await file.arrayBuffer();
		// `crypto.subtle` exists only on HTTPS and localhost.
		if (!globalThis.crypto?.subtle) return `sha256:${sha256BytesHexSync(new Uint8Array(bytes))}`;
		const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
		return `sha256:${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`;
	}

	/** Source length, or the video length when the browser cannot read it. */
	function sourceMs(file: File): Promise<number> {
		return new Promise((resolve) => {
			const url = URL.createObjectURL(file);
			const audio = new Audio();
			const done = (value: number) => {
				URL.revokeObjectURL(url);
				resolve(Number.isFinite(value) && value > 0 ? Math.round(value) : durationMs);
			};
			audio.onloadedmetadata = () => done(audio.duration * 1000);
			audio.onerror = () => done(durationMs);
			audio.src = url;
		});
	}

	async function add(list: FileList | null | undefined) {
		if (disabled || !list?.length) return;
		rejected = [];
		let count = rows.length + pending;
		let total = rows.reduce((sum, row) => sum + row.file.size, 0);
		const accepted: File[] = [];
		for (const file of Array.from(list)) {
			if (count >= SCENE_AUDIO_MAX_TRACKS_V1) rejected.push(`${file.name}: track limit reached`);
			else if (file.size > SCENE_AUDIO_MAX_FILE_BYTES_V1 || total + file.size > SCENE_AUDIO_MAX_TOTAL_BYTES_V1) {
				rejected.push(`${file.name}: too large`);
			} else {
				accepted.push(file);
				count += 1;
				total += file.size;
			}
		}
		pending += accepted.length;
		emit();
		for (const file of accepted) {
			try {
				const [sha256, length] = await Promise.all([digest(file), sourceMs(file)]);
				rows.push({
					id: nextId++,
					file,
					track: {
						ref: file.name.slice(0, 200) || 'audio',
						sha256,
						inMs: 0,
						outMs: Math.min(length, durationMs),
						offsetMs: 0,
						gain: 1,
						fadeInMs: 0,
						fadeOutMs: 0
					}
				});
			} catch {
				rejected.push(`${file.name}: could not be read`);
			} finally {
				pending -= 1;
				emit();
			}
		}
	}

	function setField(row: Row, key: Field, value: number) {
		if (!Number.isFinite(value)) return;
		row.track[key] = key === 'gain' ? value : Math.round(value * 1000);
		emit();
	}

	function remove(id: number) {
		rows = rows.filter((row) => row.id !== id);
		emit();
	}

	function ondrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		void add(event.dataTransfer?.files);
	}

	function ondragover(event: DragEvent) {
		event.preventDefault();
		dragging = !disabled;
	}
</script>

<section class="audio-panel" aria-labelledby="scene-audio-title" data-testid="scene-audio-panel">
	<h2 id="scene-audio-title">Audio tracks</h2>

	<label class="drop" class:dragging {ondrop} {ondragover} ondragleave={() => (dragging = false)}>
		<span>Drop audio files here, or choose files (WAV, MP3, M4A, AAC, OGG, FLAC)</span>
		<input
			type="file"
			accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac"
			multiple
			{disabled}
			onchange={(event) => {
				const input = event.currentTarget as HTMLInputElement;
				void add(input.files);
				input.value = '';
			}}
		/>
	</label>

	{#if pending}<p role="status">Reading {pending} file{pending === 1 ? '' : 's'}…</p>{/if}
	{#if rejected.length || errors.length}
		<ul class="errors" role="alert">
			{#each [...rejected, ...errors] as message, i (i)}<li>{message}</li>{/each}
		</ul>
	{/if}

	{#each rows as row (row.id)}
		<fieldset {disabled}>
			<legend>{row.file.name}</legend>
			{#each FIELDS as field (field.key)}
				<label>
					{field.label}
					<input
						type="number"
						min="0"
						max={field.key === 'gain' ? 4 : undefined}
						step={field.step}
						value={field.key === 'gain' ? row.track.gain : row.track[field.key] / 1000}
						onchange={(event) => setField(row, field.key, (event.currentTarget as HTMLInputElement).valueAsNumber)}
					/>
				</label>
			{/each}
			<button type="button" onclick={() => remove(row.id)}>Remove</button>
		</fieldset>
	{/each}
</section>

<style>
	.audio-panel { display:grid; gap:8px; }
	h2 { margin:0; font:600 18px/1.2 Georgia,serif; }
	.drop { display:grid; gap:6px; padding:14px; border:1px dashed #a89f8c; background:#fffdf8; color:#49443c; font-size:12px; cursor:pointer; }
	.drop.dragging { border-color:#79551e; background:#f4edd7; }
	p { margin:0; font-size:12px; }
	.errors { margin:0; padding-left:16px; color:#8a2b1f; font-size:12px; }
	fieldset { display:flex; flex-wrap:wrap; align-items:flex-end; gap:8px; margin:0; padding:9px; border:1px solid #d7d0c2; background:#fffdf8; }
	legend { padding:0 4px; font:600 11px/1.4 ui-monospace,monospace; }
	fieldset label { display:grid; gap:2px; color:#625e57; font:11px/1.4 ui-monospace,monospace; }
	fieldset input { width:96px; padding:3px 5px; border:1px solid #c9c1af; }
	button { padding:4px 8px; border:1px solid #c9c1af; background:#ece7dc; font-size:11px; cursor:pointer; }
</style>
