// @vitest-environment node
/**
 * Opt-in end-to-end run of one real video through the job runner and the real Python scripts,
 * in scratch folders, with the search load as a dry run.
 * Set ATLAS_VIDEO_E2E_SOURCE to a video file and ATLAS_VIDEO_E2E_DIR to an empty scratch folder.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	createCodingVideoJobV1,
	listCodingVideoJobsV1,
	whenCodingVideoJobsIdleV1,
} from './coding-video-jobs-v1';

const source = process.env.ATLAS_VIDEO_E2E_SOURCE;
const scratch = process.env.ATLAS_VIDEO_E2E_DIR;

describe.skipIf(!source || !scratch)('coding video job, real scripts', () => {
	it('files, transcribes, reads keyframes and checks the search load', async () => {
		process.env.ATLAS_VIDEO_WORK_DIR = join(scratch!, 'work');
		process.env.ATLAS_VIDEO_LIBRARY_ROOT = join(scratch!, 'library');
		process.env.ATLAS_VIDEO_INDEX_APPLY = 'false';
		const staged = join(scratch!, 'library', '_uploads', 'staged.webm');
		await mkdir(join(scratch!, 'library', '_uploads'), { recursive: true });
		await copyFile(source!, staged);
		const hash = createHash('sha256');
		for await (const chunk of createReadStream(staged)) hash.update(chunk as Buffer);

		await createCodingVideoJobV1({
			stagedPath: staged,
			videoSha256: `sha256:${hash.digest('hex')}`,
			fileName: source!.split(/[\\/]/).at(-1)!,
			keyframes: true,
			ocr: true,
		});
		await whenCodingVideoJobsIdleV1();

		const [job] = await listCodingVideoJobsV1();
		console.log(JSON.stringify(job, null, 2));
		expect(job!.status).toBe('done');
		expect(job!.steps.map((step) => step.status)).toEqual(['done', 'done', 'done', 'done']);
		const [packets] = await readdir(join(scratch!, 'work', 'packets')).then((names) => names.filter((n) => n.endsWith('.jsonl') && n !== 'run-log.jsonl'));
		expect((await readFile(join(scratch!, 'work', 'packets', packets!), 'utf8')).length).toBeGreaterThan(500);
	}, 900_000);
});
