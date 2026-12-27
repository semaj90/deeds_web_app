// @vitest-environment node
/**
 * Opt-in: a video with a rotation tag must yield detector boxes in the coordinates of the picture
 * as it is played. Real ffmpeg, ffprobe, frame extraction, sharp and box scaling; storage,
 * database and detector are fakes. Run with ATLAS_VIDEO_ROTATION_FFMPEG_DIR=<folder holding
 * ffmpeg.exe and ffprobe.exe>.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const tools = vi.hoisted(() => {
	const dir = process.env.ATLAS_VIDEO_ROTATION_FFMPEG_DIR?.trim();
	if (!dir) return null;
	const suffix = process.platform === 'win32' ? '.exe' : '';
	const ffmpeg = `${dir}/ffmpeg${suffix}`;
	const ffprobe = `${dir}/ffprobe${suffix}`;
	process.env.FFMPEG_PATH = ffmpeg;
	process.env.FFPROBE_PATH = ffprobe;
	return { ffmpeg, ffprobe };
});

vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('../video-ingest-service.js', () => ({ ensureCaseOwned: vi.fn() }));

import { VisionService } from '$lib/server/evidence/video/vision-service.js';
import { processCanonicalVideoAnalysisV1 } from '../durable-video-analysis-v1.js';
import { detectVideoAndAudioStreamsV1 } from '../storyboard-manifest-contract-v1.js';

type Dependencies = NonNullable<Parameters<typeof processCanonicalVideoAnalysisV1>[1]>;
type Box = [number, number, number, number];
type Picture = { width: number; height: number; box: Box };

const CODED = { width: 640, height: 360 };

/** Size of an image and the bounding box of its bright pixels (the drawn landmark). */
async function findLandmark(image: Buffer): Promise<Picture> {
	const { data, info } = await sharp(image).greyscale().raw().toBuffer({ resolveWithObject: true });
	let [x1, y1, x2, y2] = [info.width, info.height, 0, 0];
	for (let y = 0; y < info.height; y += 1) {
		for (let x = 0; x < info.width; x += 1) {
			if (data[(y * info.width + x) * info.channels] < 128) continue;
			x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x + 1); y2 = Math.max(y2, y + 1);
		}
	}
	if (x2 <= x1 || y2 <= y1) throw new Error('LANDMARK_NOT_FOUND');
	return { width: info.width, height: info.height, box: [x1, y1, x2, y2] };
}

function largestOffset(actual: Box, expected: Box): number {
	return Math.max(...actual.map((value, index) => Math.abs(value - expected[index])));
}

describe.skipIf(!tools)('rotated video frame coordinates', () => {
	let folder = '';
	const ffmpeg = (args: string[]) => execFileSync(tools!.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args]);

	beforeAll(() => {
		folder = mkdtempSync(join(tmpdir(), 'atlas-video-rotation-'));
		ffmpeg(['-f', 'lavfi', '-i', `color=black:s=${CODED.width}x${CODED.height}:r=10:d=3`,
			'-vf', 'drawbox=x=40:y=30:w=160:h=80:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
			join(folder, 'coded.mp4')]);
	});
	afterAll(async () => {
		if (folder) await rm(folder, { recursive: true, force: true });
	});

	/** Tags the clip, reads what a player would show, then runs the worker stage on it. */
	async function analyze(rotation: number, probe: Dependencies['probe'] = detectVideoAndAudioStreamsV1) {
		const video = join(folder, `rotated-${rotation}.mp4`);
		ffmpeg(['-y', '-display_rotation:v:0', String(rotation), '-i', join(folder, 'coded.mp4'), '-c', 'copy', video]);
		const stillPath = join(folder, `still-${rotation}.png`);
		ffmpeg(['-y', '-i', video, '-frames:v', '1', stillPath]);
		const played = await findLandmark(readFileSync(stillPath));

		const bytes = readFileSync(video);
		const sizes = new Map<string, number>();
		let persisted: Parameters<Dependencies['persist']>[0] | undefined;
		const rows = { from: () => ({ where: () => ({ limit: async () => [{ id: 'evidence' }] }) }) };
		const fakes: Partial<Dependencies> = {
			database: { select: () => rows } as never,
			ensureCaseOwned: async () => {},
			modelDir: null,
			audioEmbeddingsEnabled: false,
			probe,
			extractFrames: (source, options) => new VisionService().extractFrames(source, { ...options, scaleWidth: options.scaleWidth ?? 768 }),
			frameDimensions: async (buffer) => {
				const { width, height } = await sharp(buffer).metadata();
				return { width: width!, height: height! };
			},
			uploadArtifact: async (_bucket, key, body) => { sizes.set(key, body.byteLength); },
			statArtifact: async (_bucket, key) => ({ size: sizes.get(key)! }),
			loadDetector: async () => ({
				modelRevision: 'landmark-fake',
				analyze: async (buffer) => ({ objects: [{ class: 'landmark', confidence: 0.9, bbox: (await findLandmark(buffer)).box }] }),
			}),
			persist: async (input) => {
				persisted = input;
				return { evidenceRowCount: 1, frameFindingCount: input.frames.length, transcriptRowCount: 0,
					transcriptSegmentCount: 0, skimTileCount: 0, skimSampleCount: 0, canonicalRecordCount: 1, vectorCount: 0 };
			},
		};
		await processCanonicalVideoAnalysisV1({
			evidenceId: 'b6cdd941-8d37-4b2f-97dc-80bd37d5b183', caseId: '0b52c31f-ff93-4c6e-823a-b4e95fb5a050',
			analysisJobId: '6248eeb0-9b3c-48d8-8d98-4531c5fe10b8', uploadedBy: 7, fileName: 'rotation.mp4', bytes,
			sourceRevision: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
		}, fakes as Dependencies);
		return { played, probe: persisted!.probe, frames: persisted!.frames };
	}

	it.each([
		{ rotation: 0, turned: false },
		{ rotation: 90, turned: true },
		{ rotation: -90, turned: true },
		{ rotation: 180, turned: false },
	])('places boxes on the played picture for rotation $rotation', async ({ rotation, turned }) => {
		const { played, probe, frames } = await analyze(rotation);
		const size = turned ? { width: CODED.height, height: CODED.width } : CODED;
		expect({ width: played.width, height: played.height }).toEqual(size);
		expect({ width: probe.width, height: probe.height }).toEqual(size);
		expect(frames.length).toBeGreaterThan(1);
		for (const frame of frames) {
			expect({ width: frame.width, height: frame.height }).toEqual(size);
			expect(frame.artifact.height! > frame.artifact.width!).toBe(turned);
			expect(frame.objects).toHaveLength(1);
			expect(largestOffset(frame.objects[0].bbox, played.box)).toBeLessThanOrEqual(3);
		}
	}, 120_000);

	it('would misplace the box if the coded size were used (the check can fail)', async () => {
		const coded: Dependencies['probe'] = async (path) => ({
			...(await detectVideoAndAudioStreamsV1(path)), width: CODED.width, height: CODED.height,
		});
		const { played, frames } = await analyze(90, coded);
		expect(largestOffset(frames[0].objects[0].bbox, played.box)).toBeGreaterThan(50);
	}, 120_000);
});
