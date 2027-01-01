/**
 * Audio track references for a scene export, and the FFmpeg arguments that mix them.
 * Pure: no files are opened here. The caller resolves each `ref` to a path, checks its
 * `sha256`, and adds one `-i` per track in the same order as the tracks.
 */
import { z } from 'zod';

const ms = z.number().int().min(0).max(3_600_000);

export const sceneAudioTrackSchemaV1 = z
	.object({
		/** A name for the media, never used as a path or placed in the filter. */
		ref: z.string().min(1).max(200),
		sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
		/** In and out points within the source file. */
		inMs: ms,
		outMs: ms,
		/** Where the clip starts on the video timeline. */
		offsetMs: ms,
		/** Linear amplitude: 1 leaves the source level unchanged. */
		gain: z.number().min(0).max(4),
		fadeInMs: ms,
		fadeOutMs: ms
	})
	.strict()
	.refine((t) => t.outMs > t.inMs, { message: 'outMs must be after inMs', path: ['outMs'] })
	.refine((t) => t.fadeInMs + t.fadeOutMs <= t.outMs - t.inMs, {
		message: 'fades are longer than the clip',
		path: ['fadeOutMs']
	});

export type SceneAudioTrackV1 = z.infer<typeof sceneAudioTrackSchemaV1>;

export const SCENE_AUDIO_MAX_TRACKS_V1 = 8;
export const SCENE_AUDIO_MAX_FILE_BYTES_V1 = 25 * 1024 * 1024;
export const SCENE_AUDIO_MAX_TOTAL_BYTES_V1 = 50 * 1024 * 1024;

/** What the audio editor hands the page. `files[i]` is the media of `tracks[i]`. */
export type SceneAudioSelectionV1 = {
	tracks: SceneAudioTrackV1[];
	files: File[];
	errors: string[];
	/** False while files are still being read, or while there are errors. */
	ready: boolean;
};

/** The multipart body of an export with audio: `frames`, `tracks` (JSON), then one `audio` per track. */
export function buildSceneExportFormV1(frames: Blob, tracks: readonly SceneAudioTrackV1[], files: readonly Blob[]): FormData {
	if (tracks.length !== files.length) throw new Error('SCENE_AUDIO_FILE_COUNT');
	const form = new FormData();
	form.append('frames', frames, 'frames.mjpeg');
	form.append('tracks', JSON.stringify(tracks));
	files.forEach((file, i) => form.append('audio', file, `audio-${i}`));
	return form;
}

const seconds = (value: number) => (value / 1000).toFixed(3);

/**
 * Returns the `-filter_complex` and audio `-map` arguments. The mix is exactly
 * `durationMs` long: padded with silence, or cut.
 */
export function buildSceneAudioFilterArgsV1(input: {
	tracks: readonly SceneAudioTrackV1[];
	durationMs: number;
	/** FFmpeg input index of the first audio file; the video is usually input 0. */
	firstInputIndex?: number;
}): string[] {
	const tracks = z.array(sceneAudioTrackSchemaV1).min(1).max(SCENE_AUDIO_MAX_TRACKS_V1).parse(input.tracks);
	const durationMs = ms.min(1).parse(input.durationMs);
	const first = z.number().int().min(0).parse(input.firstInputIndex ?? 1);

	const chains = tracks.map((track, i) => {
		if (track.offsetMs >= durationMs) throw new Error('SCENE_AUDIO_OFFSET_PAST_END');
		const length = track.outMs - track.inMs;
		const filters = [
			`atrim=start=${seconds(track.inMs)}:end=${seconds(track.outMs)}`,
			'asetpts=PTS-STARTPTS',
			'aresample=48000',
			'aformat=channel_layouts=stereo',
			`volume=${track.gain}`,
			// Fades are relative to the clip, so they come before the delay.
			...(track.fadeInMs ? [`afade=t=in:st=0:d=${seconds(track.fadeInMs)}`] : []),
			...(track.fadeOutMs ? [`afade=t=out:st=${seconds(length - track.fadeOutMs)}:d=${seconds(track.fadeOutMs)}`] : []),
			`adelay=${track.offsetMs}:all=1`,
			// Renumber the samples: without this FFmpeg can put the delay's silence after the clip.
			'asetpts=N/SR/TB'
		];
		return `[${first + i}:a]${filters.join(',')}[a${i}]`;
	});

	const labels = tracks.map((_, i) => `[a${i}]`).join('');
	// Length comes from a finite silent track mixed in with the clips. `apad` hung some FFmpeg
	// builds and left the audio short on others.
	chains.push(`anullsrc=channel_layout=stereo:sample_rate=48000:d=${seconds(durationMs)}[silence]`);
	chains.push(
		`${labels}[silence]amix=inputs=${tracks.length + 1}:duration=longest:normalize=0,atrim=end=${seconds(durationMs)}[aout]`
	);
	return ['-filter_complex', chains.join(';'), '-map', '[aout]'];
}
