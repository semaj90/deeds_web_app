// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Tables per flow, from tasks.md section 13e of `courtroom-upload-story-pipeline`. `evidence` itself is shared. */
const EVIDENCE_TABLES =
	/\b(analysis_jobs|analysis_job_events|evidence_(?:frames|analysis_cache|transcript_segments|media_assets|multimodal_vectors)|analysisJobs|analysisJobEvents|evidence(?:Frames|AnalysisCache|TranscriptSegments|MediaAssets|MultimodalVectors))\b/;
const SCENE_TABLES =
	/\b(scene_(?:markers|assets|asset_files|document_revisions|events|event_outbox)|courtroom_(?:models|animations)|video_reconstruction_\w+|scene(?:Markers|Assets|AssetFiles|DocumentRevisions|Events|EventOutbox)|courtroom(?:Models|Animations))\b/;

/** Files that may name tables of both flows, with the reason. Add a named owner here, not a silent join. */
const NAMED_OWNERS: Record<string, string> = {
	'src/lib/server/atlas/taxonomy/feature-taxonomy-v1.ts': 'feature catalogue: lists table names, runs no queries'
};

const mixesFlows = (code: string) => {
	const text = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
	return EVIDENCE_TABLES.test(text) && SCENE_TABLES.test(text);
};

function* sources(dir: string): Generator<string> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) yield* sources(path);
		else if (entry.name.endsWith('.ts') && !/\.(spec|test|d)\.ts$/.test(entry.name)) yield path;
	}
}

describe('evidence and scene tables stay in separate modules', () => {
	it('detects a module that uses both flows and ignores comments', () => {
		expect(mixesFlows('db.select().from(evidenceFrames); db.insert(sceneMarkers)')).toBe(true);
		expect(mixesFlows('sql`INSERT INTO scene_events SELECT * FROM analysis_jobs`')).toBe(true);
		expect(mixesFlows('// analysis_jobs\ndb.insert(sceneMarkers)')).toBe(false);
	});

	it('finds no server module or route that uses both outside a named owner', () => {
		const files = ['src/lib/server', 'src/routes'].flatMap((dir) => [...sources(dir)]);
		expect(files.length).toBeGreaterThan(500);
		const mixed = files
			.map((path) => relative('.', path).replaceAll('\\', '/'))
			// Drizzle declares every table, so the schema barrel names both by design.
			.filter((path) => !path.startsWith('src/lib/server/db/'))
			.filter((path) => mixesFlows(readFileSync(path, 'utf8')));
		expect(mixed.filter((path) => !(path in NAMED_OWNERS))).toEqual([]);
	}, 60_000);
});
