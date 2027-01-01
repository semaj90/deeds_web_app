// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSceneAudioFilterArgsV1, sceneAudioTrackSchemaV1, type SceneAudioTrackV1 } from './scene-audio-track-v1.js';

const FFMPEG = process.env.FFMPEG_PATH || 'C:/Users/james/.stacher/ffmpeg.exe';
const FFPROBE = join(dirname(FFMPEG), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');

const track: SceneAudioTrackV1 = {
	ref: 'tone',
	sha256: `sha256:${'0'.repeat(64)}`,
	inMs: 250,
	outMs: 1250,
	offsetMs: 500,
	gain: 0.5,
	fadeInMs: 100,
	fadeOutMs: 200
};

describe('sceneAudioTrackSchemaV1', () => {
	it.each([
		['out before in', { outMs: 250 }],
		['fades longer than the clip', { fadeInMs: 900 }],
		['combined fades longer than the clip', { fadeInMs: 600, fadeOutMs: 500 }],
		['negative gain', { gain: -1 }],
		['bad digest', { sha256: 'abc' }],
		['unknown key', { path: 'x.wav' }]
	])('rejects %s', (_name, change) => {
		expect(sceneAudioTrackSchemaV1.safeParse({ ...track, ...change }).success).toBe(false);
	});
});

describe('buildSceneAudioFilterArgsV1', () => {
	it('trims, scales, fades, delays and cuts to the video length', () => {
		expect(buildSceneAudioFilterArgsV1({ tracks: [track], durationMs: 2000 })).toEqual([
			'-filter_complex',
			'[1:a]atrim=start=0.250:end=1.250,asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=0.5,' +
				'afade=t=in:st=0:d=0.100,afade=t=out:st=0.800:d=0.200,adelay=500:all=1,asetpts=N/SR/TB[a0];anullsrc=channel_layout=stereo:sample_rate=48000:d=2.000[silence];[a0][silence]amix=inputs=2:duration=longest:normalize=0,atrim=end=2.000[aout]',
			'-map',
			'[aout]'
		]);
	});

	it('mixes several tracks without lowering their level and keeps the ref out of the filter', () => {
		const [, filter] = buildSceneAudioFilterArgsV1({ tracks: [track, { ...track, ref: "';[x]" }], durationMs: 2000 });
		expect(filter).toContain('[a0][a1][silence]amix=inputs=3:duration=longest:normalize=0,');
		expect(filter).not.toContain("';[x]");
	});

	it('refuses an empty list or a clip that starts after the video ends', () => {
		expect(() => buildSceneAudioFilterArgsV1({ tracks: [], durationMs: 2000 })).toThrow();
		expect(() => buildSceneAudioFilterArgsV1({ tracks: [track], durationMs: 500 })).toThrow('SCENE_AUDIO_OFFSET_PAST_END');
	});
});

describe.skipIf(!existsSync(FFMPEG) || !existsSync(FFPROBE))('real FFmpeg mux', () => {
	it('produces audio of the video length with the clip at its offset', () => {
		const dir = mkdtempSync(join(tmpdir(), 'scene-audio-spec-'));
		try {
			const tone = join(dir, 'tone.wav');
			const output = join(dir, 'out.mp4');
			execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', tone]);
			execFileSync(FFMPEG, [
				'-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x32:r=30:d=2', '-i', tone,
				...buildSceneAudioFilterArgsV1({ tracks: [track], durationMs: 2000 }),
				'-map', '0:v', '-c:v', 'mpeg4', '-c:a', 'aac', output
			]);
			const { streams } = JSON.parse(
				execFileSync(FFPROBE, ['-v', 'error', '-show_streams', '-of', 'json', output]).toString()
			) as { streams: { codec_type: string; codec_name: string; duration: string; channels?: number; sample_rate?: string }[] };
			const audio = streams.find((s) => s.codec_type === 'audio')!;
			expect(audio).toMatchObject({ codec_name: 'aac', channels: 2, sample_rate: '48000' });
			expect(Number(audio.duration)).toBeCloseTo(2, 1);
			expect(streams.some((s) => s.codec_type === 'video')).toBe(true);

			// Silence runs to the 0.5 s offset, then again from the 1.5 s end of the clip.
			const log = spawnSync(FFMPEG, ['-i', output, '-af', 'silencedetect=n=-50dB:d=0.2', '-f', 'null', '-']).stderr.toString();
			const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
			const starts = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
			expect(ends[0]).toBeCloseTo(0.5, 1);
			expect(starts[1]).toBeCloseTo(1.5, 1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe.skipIf(!existsSync(FFMPEG) || !existsSync(FFPROBE))('real FFmpeg two-track mix', () => {
	it('places both clips on the timeline with silence between them', () => {
		const dir = mkdtempSync(join(tmpdir(), 'scene-audio-spec-'));
		try {
			const low = join(dir, 'low.wav');
			const high = join(dir, 'high.wav');
			const output = join(dir, 'out.mp4');
			execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', low]);
			execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', high]);
			const base = { ...track, inMs: 0, outMs: 500, gain: 1, fadeInMs: 0, fadeOutMs: 0 };
			execFileSync(FFMPEG, [
				'-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x32:r=30:d=2', '-i', low, '-i', high,
				...buildSceneAudioFilterArgsV1({ tracks: [{ ...base, offsetMs: 0 }, { ...base, offsetMs: 1200 }], durationMs: 2000 }),
				'-map', '0:v', '-c:v', 'mpeg4', '-c:a', 'aac', output
			]);
			const duration = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=duration', '-of', 'csv=p=0', output]);
			expect(Number(duration.toString())).toBeCloseTo(2, 1);
			const log = spawnSync(FFMPEG, ['-i', output, '-af', 'silencedetect=n=-50dB:d=0.2', '-f', 'null', '-']).stderr.toString();
			const starts = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
			const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
			expect(starts[0]).toBeCloseTo(0.5, 1);
			expect(ends[0]).toBeCloseTo(1.2, 1);
			expect(starts[1]).toBeCloseTo(1.7, 1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
