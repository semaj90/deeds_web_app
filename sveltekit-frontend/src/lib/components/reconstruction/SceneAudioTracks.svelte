<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		SCENE_AUDIO_MAX_FILE_BYTES_V1,
		SCENE_AUDIO_MAX_TOTAL_BYTES_V1,
		SCENE_AUDIO_MAX_TRACKS_V1,
		type SceneAudioSelectionV1,
		type SceneAudioTrackV1
	} from '$lib/reconstruction/scene-audio-track-v1.js';

	interface AudioTrackEditorV1 {
		id: string;
		file: File;
		url: string;
		/** Kept in milliseconds, so a frame rate change does not move the clip. */
		startMs: number;
		inMs: number;
		outMs: number;
		gain: number;
		fadeInMs: number;
		fadeOutMs: number;
		sha256: string;
		metadataReady: boolean;
	}

	let {
		frame,
		fps,
		frameCount,
		onchange
	}: {
		frame: number;
		fps: number;
		frameCount: number;
		onchange: (selection: SceneAudioSelectionV1) => void;
	} = $props();
	let tracks = $state<AudioTrackEditorV1[]>([]);
	let errorMessage = $state('');
	let busy = $state(false);

	function publish(): void {
		const errors: string[] = [];
		const total = tracks.reduce((sum, track) => sum + track.file.size, 0);
		if (tracks.length > SCENE_AUDIO_MAX_TRACKS_V1) errors.push(`Use at most ${SCENE_AUDIO_MAX_TRACKS_V1} audio tracks.`);
		if (tracks.some((track) => track.file.size > SCENE_AUDIO_MAX_FILE_BYTES_V1) || total > SCENE_AUDIO_MAX_TOTAL_BYTES_V1) {
			errors.push('Audio files exceed the 25 MB per-file or 50 MB total export limit.');
		}
		if (tracks.some((track) => !track.metadataReady || !track.sha256 || track.outMs <= track.inMs)) {
			errors.push('Wait for each audio file to finish loading and choose a valid in/out range.');
		}
		if (tracks.some((track) => track.fadeInMs + track.fadeOutMs > track.outMs - track.inMs)) {
			errors.push('Fade in and fade out must fit inside each audio clip.');
		}
		const wireTracks: SceneAudioTrackV1[] = tracks.map((track) => ({
			ref: track.file.name,
			sha256: track.sha256,
			inMs: track.inMs,
			outMs: track.outMs,
			offsetMs: track.startMs,
			gain: track.gain,
			fadeInMs: track.fadeInMs,
			fadeOutMs: track.fadeOutMs
		}));
		onchange({ tracks: wireTracks, files: tracks.map((track) => track.file), errors, ready: !busy && errors.length === 0 });
	}

	async function digest(file: File): Promise<string> {
		const bytes = await file.arrayBuffer();
		const hash = await crypto.subtle.digest('SHA-256', bytes);
		return `sha256:${Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, '0')).join('')}`;
	}

	async function addFiles(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (tracks.length + files.length > SCENE_AUDIO_MAX_TRACKS_V1) {
			errorMessage = `Use at most ${SCENE_AUDIO_MAX_TRACKS_V1} audio tracks.`;
			return;
		}
		const invalid = files.find((file) => !file.type.startsWith('audio/') && !/\.(wav|mp3|m4a|aac|ogg|flac)$/i.test(file.name));
		if (invalid) {
			errorMessage = `${invalid.name} is not a supported audio file.`;
			return;
		}
		const total = [...tracks.map((track) => track.file.size), ...files.map((file) => file.size)].reduce((a, b) => a + b, 0);
		if (files.some((file) => file.size > SCENE_AUDIO_MAX_FILE_BYTES_V1) || total > SCENE_AUDIO_MAX_TOTAL_BYTES_V1) {
			errorMessage = 'Audio files exceed the 25 MB per-file or 50 MB total export limit.';
			return;
		}
		busy = true;
		publish();
		for (const file of files) {
			const url = URL.createObjectURL(file);
			try {
				const sha256 = await digest(file);
				tracks.push({ id: crypto.randomUUID(), file, url, startMs: Math.round((frame * 1000) / fps), inMs: 0, outMs: 0,
					gain: 1, fadeInMs: 0, fadeOutMs: 0, sha256, metadataReady: false });
				errorMessage = '';
			} catch {
				URL.revokeObjectURL(url);
				errorMessage = `Could not checksum ${file.name}.`;
			}
		}
		busy = false;
		publish();
	}

	function updateTrack(id: string, patch: Partial<AudioTrackEditorV1>): void {
		tracks = tracks.map((track) => track.id === id ? { ...track, ...patch } : track);
		publish();
	}

	function updateSeconds(id: string, field: 'inMs' | 'outMs' | 'fadeInMs' | 'fadeOutMs', value: string): void {
		const parsed = Number(value);
		updateTrack(id, { [field]: Math.max(0, Math.round((Number.isFinite(parsed) ? parsed : 0) * 1000)) });
	}

	function loadedMetadata(id: string, event: Event): void {
		const audio = event.currentTarget as HTMLAudioElement;
		const duration = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0;
		const track = tracks.find((item) => item.id === id);
		if (!track) return;
		updateTrack(id, { outMs: track.outMs || duration, metadataReady: duration > 0 });
	}

	function removeTrack(id: string): void {
		const track = tracks.find((item) => item.id === id);
		if (track) URL.revokeObjectURL(track.url);
		tracks = tracks.filter((item) => item.id !== id);
		publish();
	}

	onDestroy(() => tracks.forEach((track) => URL.revokeObjectURL(track.url)));
</script>

<section class="se-card audio-card" data-testid="scene-audio-tracks">
	<div class="audio-heading">
		<div><p class="audio-kicker">LOCAL MEDIA</p><h2>Audio tracks</h2></div>
		<label class="audio-add">Add audio<input type="file" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac" multiple onchange={addFiles} /></label>
	</div>
	<p class="audio-note">Audio is hashed in the browser, kept in this session, and mixed into MP4 export. The edit project file does not store the audio bytes.</p>
	{#if errorMessage}<p role="alert" class="audio-error">{errorMessage}</p>{/if}
	{#if tracks.length === 0}
		<p class="audio-empty">Add audio to place clips on the scene timeline.</p>
	{:else}
		<ul>
			{#each tracks as track (track.id)}
				<li>
					<div class="audio-track-top"><strong>{track.file.name}</strong><button type="button" onclick={() => removeTrack(track.id)}>Remove</button></div>
					<audio src={track.url} controls preload="metadata" onloadedmetadata={(event) => loadedMetadata(track.id, event)}></audio>
					<div class="audio-controls">
						<label>Start frame<input type="number" min="0" max={frameCount - 1} value={Math.round((track.startMs * fps) / 1000)} onchange={(event) => { const input = event.currentTarget as HTMLInputElement; updateTrack(track.id, { startMs: Math.round((Math.max(0, Math.min(frameCount - 1, Number(input.value) || 0)) * 1000) / fps) }); }} /></label>
						<label>In (s)<input type="number" min="0" step="0.01" value={track.inMs / 1000} onchange={(event) => updateSeconds(track.id, 'inMs', (event.currentTarget as HTMLInputElement).value)} /></label>
						<label>Out (s)<input type="number" min="0" step="0.01" value={track.outMs / 1000} onchange={(event) => updateSeconds(track.id, 'outMs', (event.currentTarget as HTMLInputElement).value)} /></label>
						<label>Fade in (s)<input type="number" min="0" step="0.01" value={track.fadeInMs / 1000} onchange={(event) => updateSeconds(track.id, 'fadeInMs', (event.currentTarget as HTMLInputElement).value)} /></label>
						<label>Fade out (s)<input type="number" min="0" step="0.01" value={track.fadeOutMs / 1000} onchange={(event) => updateSeconds(track.id, 'fadeOutMs', (event.currentTarget as HTMLInputElement).value)} /></label>
						<label>Gain<input type="range" min="0" max="2" step="0.05" value={track.gain} oninput={(event) => { const input = event.currentTarget as HTMLInputElement; updateTrack(track.id, { gain: input.valueAsNumber }); }} /></label>
					</div>
					<p class="audio-offset">Timeline start {(track.startMs / 1000).toFixed(2)} s · gain {track.gain.toFixed(2)} · fades {(track.fadeInMs / 1000).toFixed(2)} / {(track.fadeOutMs / 1000).toFixed(2)} s · {track.metadataReady ? 'checksum ready' : 'reading metadata'}</p>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.audio-heading { display:flex; align-items:center; justify-content:space-between; gap:10px; }
	.audio-kicker { margin:0 0 3px; color:#79551e; font:600 10px/1.2 ui-monospace,monospace; letter-spacing:.12em; }
	.audio-heading h2 { margin:0; font:600 18px/1.2 Georgia,serif; }
	.audio-add { position:relative; cursor:pointer; padding:7px 10px; border:1px solid #1a1917; background:#f3d471; font:600 11px ui-monospace,monospace; }
	.audio-add input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
	.audio-note,.audio-empty,.audio-offset { color:#625e57; font-size:11px; }
	.audio-error { color:#9b241f; font-size:12px; }
	ul { display:grid; gap:8px; list-style:none; margin:10px 0 0; padding:0; }
	li { padding:9px; border:1px solid #d7d0c2; background:#fffdf8; }
	.audio-track-top { display:flex; justify-content:space-between; gap:8px; font-size:12px; }
	.audio-track-top button { border:0; background:transparent; color:#8a2823; cursor:pointer; font:600 10px ui-monospace,monospace; }
	audio { width:100%; height:32px; margin:6px 0; }
	.audio-controls { display:grid; grid-template-columns:repeat(6,minmax(70px,1fr)); gap:7px; }
	.audio-controls label { display:grid; gap:3px; color:#625e57; font:10px ui-monospace,monospace; }
	.audio-controls input[type='number'] { box-sizing:border-box; width:100%; min-width:0; padding:4px; border:1px solid #d7d0c2; background:#fff; }
	.audio-offset { margin:5px 0 0; }
	@media (max-width:600px) { .audio-controls { grid-template-columns:repeat(2,minmax(70px,1fr)); } }
</style>
