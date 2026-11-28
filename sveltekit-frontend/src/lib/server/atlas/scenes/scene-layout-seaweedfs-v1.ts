/**
 * Deterministic `layout.json` Scene Manifest, PS1 Ordering-Table Replay,
 * and SeaweedFS S3 (`atlas-artifacts`) Snapshot/Restore Helpers (v1).
 *
 * Uses SeaweedFS S3 (`createSeaweedColdObjectStore` / `ColdObjectStorePort`),
 * never MinIO stubs. Does not invoke Blender or mutate PG18 directly.
 */
import { createHash } from 'node:crypto';
import type { ColdObjectStorePort } from '@deeds/parent-atlas';
import { z } from 'zod';

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
const Quat4Schema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

export const SceneLayoutManifestV1Schema = z.object({
	case_id: z.string().min(1),
	revision_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
	render_policy: z.enum(['tekken_3d_hybrid', 'full_3d', 'impostor_only']).default('tekken_3d_hybrid'),
	background: z.object({
		type: z.enum(['spz_or_impostor', 'glb', 'none']),
		asset_key: z.string().min(1),
	}),
	static_evidence: z.array(z.object({
		id: z.string().min(1),
		asset_key: z.string().min(1),
		pos: Vec3Schema,
		quat: Quat4Schema,
		scale: Vec3Schema,
		lut_byte: z.number().int().min(0).max(255),
	})).default([]),
	video_tracks: z.array(z.object({
		t_ms: z.number().int().nonnegative(),
		actor_id: z.string().min(1),
		pos: Vec3Schema,
		yaw_rad: z.number(),
		speaker_id: z.string().optional(),
		source_frame: z.string().min(1),
	})).default([]),
	camera: z.object({
		pos: Vec3Schema,
		target: Vec3Schema,
		fov: z.number().min(10).max(150),
	}),
	environment: z.object({
		moon: z.object({
			start_az_el: z.tuple([z.number(), z.number()]),
			end_az_el: z.tuple([z.number(), z.number()]),
			duration_ms: z.number().int().positive(),
			color: z.string().min(1),
			intensity: z.number().nonnegative(),
		}).optional(),
	}).optional(),
	splines: z.array(z.object({
		id: z.string().min(1),
		asset_key: z.string().min(1),
		points: z.array(Vec3Schema).min(2),
		t_start_ms: z.number().int().nonnegative(),
		t_end_ms: z.number().int().nonnegative(),
		headlights: z.boolean().default(false),
	})).optional(),
	destructibles: z.array(z.object({
		id: z.string().min(1),
		intact_key: z.string().min(1),
		shards_key: z.string().min(1),
		trigger_id: z.string().min(1),
		t_break_ms: z.number().int().nonnegative().optional(),
	})).optional(),
	triggers: z.array(z.object({
		id: z.string().min(1),
		shape: z.enum(['box', 'sphere', 'ray']),
		pos: Vec3Schema,
		size: Vec3Schema,
		on_enter: z.string().min(1),
	})).optional(),
});

export type SceneLayoutManifestV1 = z.infer<typeof SceneLayoutManifestV1Schema>;

export function canonicalizeSceneLayoutV1(input: SceneLayoutManifestV1): SceneLayoutManifestV1 & { revision_sha256: string } {
	const parsed = SceneLayoutManifestV1Schema.parse(input);
	const { revision_sha256: _ignored, ...withoutRev } = parsed;
	const digest = 'sha256:' + createHash('sha256').update(JSON.stringify(withoutRev)).digest('hex');
	return { ...withoutRev, revision_sha256: digest };
}

export interface OrderingTablePacketV1 {
	t_ms: number;
	layerBucket: number;
	id: string;
	kind: 'background' | 'static_evidence' | 'video_track' | 'spline';
}

export function buildPs1OrderingTablePacketsV1(layout: SceneLayoutManifestV1): OrderingTablePacketV1[] {
	const packets: OrderingTablePacketV1[] = [
		{ t_ms: 0, layerBucket: 0, id: 'background', kind: 'background' },
		...layout.static_evidence.map((ev) => ({ t_ms: 0, layerBucket: 1, id: ev.id, kind: 'static_evidence' as const })),
		...layout.video_tracks.map((tr, idx) => ({ t_ms: tr.t_ms, layerBucket: 2, id: `${tr.actor_id}#${idx}`, kind: 'video_track' as const })),
		...(layout.splines ?? []).map((sp) => ({ t_ms: sp.t_start_ms, layerBucket: 2, id: sp.id, kind: 'spline' as const })),
	];
	packets.sort((a, b) => (a.t_ms - b.t_ms) || (a.layerBucket - b.layerBucket) || a.id.localeCompare(b.id));
	return packets;
}

export async function saveSceneLayoutToSeaweedV1(args: {
	store: ColdObjectStorePort;
	bucket?: string;
	layout: SceneLayoutManifestV1;
}) {
	const bucket = args.bucket ?? 'atlas-artifacts';
	const canonical = canonicalizeSceneLayoutV1(args.layout);
	const hex = canonical.revision_sha256.replace('sha256:', '');
	const objectKey = `cases/${canonical.case_id}/revisions/${hex}/layout.json`;
	const bytes = new TextEncoder().encode(JSON.stringify(canonical, null, 2) + '\n');
	await args.store.putObject({
		bucket,
		objectKey,
		bytes,
		contentType: 'application/json',
		metadata: { 'revision-sha256': canonical.revision_sha256, 'case-id': canonical.case_id },
	});
	return { bucket, objectKey, revisionSha256: canonical.revision_sha256, bytesWritten: bytes.byteLength };
}

export async function snapshotTurboVecIndexToSeaweedV1(args: {
	store: ColdObjectStorePort;
	bucket?: string;
	indexBytes: Uint8Array;
	idMapJson: string;
}) {
	const bucket = args.bucket ?? 'atlas-artifacts';
	const indexSha256 = createHash('sha256').update(args.indexBytes).digest('hex');
	const prefix = `indexes/turbovec/${indexSha256}`;
	await args.store.putObject({
		bucket,
		objectKey: `${prefix}/index.bin`,
		bytes: args.indexBytes,
		contentType: 'application/octet-stream',
		metadata: { 'index-sha256': `sha256:${indexSha256}` },
	});
	await args.store.putObject({
		bucket,
		objectKey: `${prefix}/id_map.json`,
		bytes: new TextEncoder().encode(args.idMapJson),
		contentType: 'application/json',
		metadata: { 'index-sha256': `sha256:${indexSha256}` },
	});
	return { bucket, prefix, indexSha256: `sha256:${indexSha256}` };
}

export async function restoreTurboVecIndexFromSeaweedV1(args: {
	store: ColdObjectStorePort;
	bucket?: string;
	expectedSha256: string;
	maximumBytes?: number;
}) {
	const bucket = args.bucket ?? 'atlas-artifacts';
	const maximumBytes = args.maximumBytes ?? 256 * 1024 * 1024;
	const hex = args.expectedSha256.replace('sha256:', '');
	const prefix = `indexes/turbovec/${hex}`;
	const idxBytes = await args.store.getObject({ bucket, objectKey: `${prefix}/index.bin`, maximumBytes });
	const mapBytes = await args.store.getObject({ bucket, objectKey: `${prefix}/id_map.json`, maximumBytes: 16 * 1024 * 1024 });
	const actualHex = createHash('sha256').update(idxBytes).digest('hex');
	if (actualHex !== hex) {
		throw new Error(`TURBOVEC_SEAWEED_SHA256_MISMATCH expected=${hex} actual=${actualHex}`);
	}
	return {
		indexBytes: idxBytes,
		idMapJson: new TextDecoder().decode(mapBytes),
		indexSha256: `sha256:${actualHex}`,
	};
}
