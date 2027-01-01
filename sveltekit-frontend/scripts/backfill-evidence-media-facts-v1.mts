/**
 * Fills derived media facts on live image/video evidence from the hash-verified original bytes.
 * Only NULL columns and an absent `metadata.mediaFactsV1` key are written; the original object and
 * hash are never touched. Default is a rehearsal that ends in ROLLBACK; `--apply` commits.
 * `frame_count` is deliberately not written: it counts analysed frames, not frames in the file.
 *
 * Run from sveltekit-frontend: npx tsx scripts/backfill-evidence-media-facts-v1.mts [--apply]
 */
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import exifr from 'exifr';
import pg from 'pg';
import sharp from 'sharp';
import { loadRuntimeEnv } from '../src/lib/server/config/load-runtime-env.js';

const EXTRACTOR = 'atlas.evidence-media-facts.v1';
const MAX_BYTES = 200 * 1024 * 1024;

loadRuntimeEnv();
const apply = process.argv.includes('--apply');
const { getFileFromSeaweed } = await import('../src/lib/server/storage/seaweed.js');
const { detectVideoAndAudioStreamsV1 } = await import(
	'../src/lib/server/features/evidence/video/storyboard-manifest-contract-v1.js'
);
process.env.FFPROBE_PATH ||= path.resolve('..', 'tools', 'ffmpeg', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();
const report: Record<string, unknown>[] = [];

try {
	const { rows } = await client.query(
		`SELECT id, mime_type, hash, coalesce(file_path, file_url) AS location, video_codec, audio_codec, duration_seconds,
		        coalesce(metadata, '{}'::jsonb) ? 'mediaFactsV1' AS has_facts
		   FROM evidence
		  WHERE deleted_at IS NULL AND (mime_type LIKE 'image/%' OR mime_type LIKE 'video/%')
		  ORDER BY mime_type, id`
	);

	// Read and probe everything first, so the write transaction stays short.
	const updates: { id: string; hash: string; columns: Record<string, string | null>; facts: object }[] = [];
	for (const row of rows) {
		const note = (status: string, extra: object = {}) => report.push({ id: row.id.slice(0, 8), mime: row.mime_type, status, ...extra });
		const match = /^seaweed(?:fs)?:\/\/([^/]+)\/(.+)$/.exec(row.location ?? '');
		if (!match) { note('NO_OBJECT_LOCATION'); continue; }
		try {
			const bytes = Buffer.from(await getFileFromSeaweed({ bucket: match[1], objectKey: match[2], maximumBytes: MAX_BYTES }));
			const sha = createHash('sha256').update(bytes).digest('hex');
			if (sha !== String(row.hash ?? '').toLowerCase().replace(/^sha256:/, '')) { note('HASH_MISMATCH'); continue; }

			const columns: Record<string, string | null> = { video_codec: null, audio_codec: null, duration_seconds: null };
			let facts: object;
			if (row.mime_type.startsWith('video/')) {
				const dir = await mkdtemp(path.join(tmpdir(), 'media-facts-'));
				try {
					const file = path.join(dir, 'source');
					await writeFile(file, bytes);
					const probe = await detectVideoAndAudioStreamsV1(file, { timeoutMs: 60_000 });
					if (!probe.hasVideoStream) { note('NO_VIDEO_STREAM'); continue; }
					const video = probe.streams.find((s) => s.codecType === 'video');
					const audio = probe.streams.find((s) => s.codecType === 'audio');
					const duration = probe.durationSeconds > 0 ? probe.durationSeconds.toFixed(3) : null;
					columns.video_codec = probe.videoCodec;
					columns.audio_codec = audio?.codecName ?? null;
					columns.duration_seconds = duration;
					facts = { kind: 'video', width: probe.width, height: probe.height, frameRate: video?.frameRate ?? null, timeBase: video?.timeBase ?? null, durationSeconds: duration };
					if (row.duration_seconds && duration && Math.abs(Number(row.duration_seconds) - Number(duration)) > 0.1) {
						note('STORED_DURATION_DIFFERS', { stored: row.duration_seconds, measured: duration });
					}
				} finally {
					await rm(dir, { recursive: true, force: true });
				}
			} else {
				const image = await sharp(bytes).metadata();
				const exif = await exifr.parse(bytes, { pick: ['DateTimeOriginal', 'OffsetTimeOriginal', 'Make', 'Model', 'FocalLength', 'FocalLengthIn35mmFormat', 'GPSImgDirection'], reviveValues: false }).catch(() => undefined);
				const gps = await exifr.gps(bytes).catch(() => undefined);
				facts = {
					kind: 'image', width: image.width ?? null, height: image.height ?? null, orientation: image.orientation ?? null,
					// Camera-reported values: the clock and lens data are not verified.
					capturedAtCameraClock: exif?.DateTimeOriginal ?? null, utcOffset: exif?.OffsetTimeOriginal ?? null,
					cameraMake: exif?.Make ?? null, cameraModel: exif?.Model ?? null,
					focalLengthMm: exif?.FocalLength ?? null, focalLength35mm: exif?.FocalLengthIn35mmFormat ?? null,
					headingDeg: exif?.GPSImgDirection ?? null, hasGps: Boolean(gps)
				};
			}
			updates.push({ id: row.id, hash: row.hash, columns, facts: { extractor: EXTRACTOR, sourceSha256: sha, ...facts } });
			note(row.has_facts ? 'ALREADY_HAS_FACTS' : 'MEASURED', { facts });
		} catch (error) {
			note('FAILED', { error: (error as Error).message.slice(0, 120) });
		}
	}

	await client.query('BEGIN');
	let written = 0;
	for (const u of updates) {
		// The hash predicate refuses the write if the source changed after it was read.
		const result = await client.query(
			`UPDATE evidence SET
			    video_codec = coalesce(video_codec, $3),
			    audio_codec = coalesce(audio_codec, $4),
			    duration_seconds = coalesce(duration_seconds, $5::numeric),
			    metadata = CASE WHEN coalesce(metadata, '{}'::jsonb) ? 'mediaFactsV1' THEN metadata
			                    ELSE coalesce(metadata, '{}'::jsonb) || jsonb_build_object('mediaFactsV1', $6::jsonb) END
			  WHERE id = $1 AND hash = $2 AND deleted_at IS NULL
			    AND (NOT coalesce(metadata, '{}'::jsonb) ? 'mediaFactsV1'
			      OR (video_codec IS NULL AND $3::text IS NOT NULL)
			      OR (audio_codec IS NULL AND $4::text IS NOT NULL)
			      OR (duration_seconds IS NULL AND $5::numeric IS NOT NULL))`,
			[u.id, u.hash, u.columns.video_codec, u.columns.audio_codec, u.columns.duration_seconds, JSON.stringify(u.facts)]
		);
		written += result.rowCount ?? 0;
	}
	const readback = await client.query(
		`SELECT count(*) FILTER (WHERE metadata ? 'mediaFactsV1') AS with_facts,
		        count(*) FILTER (WHERE mime_type LIKE 'video/%' AND duration_seconds IS NULL) AS videos_without_duration,
		        count(*) AS media
		   FROM evidence WHERE deleted_at IS NULL AND (mime_type LIKE 'image/%' OR mime_type LIKE 'video/%')`
	);
	await client.query(apply ? 'COMMIT' : 'ROLLBACK');
	for (const line of report) console.log(JSON.stringify(line));
	console.log(JSON.stringify({ mode: apply ? 'APPLIED' : 'REHEARSAL_ROLLED_BACK', media: rows.length, measured: updates.length, rowsWritten: written, readback: readback.rows[0] }));
} catch (error) {
	await client.query('ROLLBACK').catch(() => undefined);
	throw error;
} finally {
	client.release();
	await pool.end();
}
