/**
 * Durable marker move. One Drizzle transaction writes the marker, its scene event and the
 * outbox row, or nothing. The database db is injected so tests can use a scratch database.
 *
 * Idempotency: scene_events.command_id is unique. A repeated commandId with the same
 * marker returns the committed result (replayed: true) and writes nothing.
 * Concurrency: the UPDATE is guarded by expectedRevision; zero rows means a conflict.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { sceneEventOutbox, sceneEvents, sceneMarkers } from '../db/schema/scene-markers.js';
import { evidence } from '../db/schema-postgres.js';
import { readCurrentDepthSha256V1 } from '../evidence/depth-artifact-manifest-v1.js';
import { normalizeSha256 } from '../features/evidence/evidence-revision-v1.js';
import { anchorRowValues, type MarkerAnchor } from './marker-anchor-v1.js';
import { evaluateMarkerAnchorV1, type MarkerAnchorStateV1, type MeshAssetRefV1, type VideoFrameRefV1 } from '../scene/marker-anchor-binding-v1.js';

/** Raised when a marker would reference evidence that is not active in the same case. */
export class EvidenceNotInCaseError extends Error {
	constructor() {
		super('EVIDENCE_NOT_IN_CASE');
	}
}

export class MarkerSourceMismatchError extends Error {
	constructor() {
		super('This marker needs the current source revision (and a decoded frame for video). Reopen the exhibit and place the marker again.');
	}
}

function objectRecord(value: unknown): Record<string, unknown> | null {
	if (typeof value === 'string') {
		try { value = JSON.parse(value); } catch { return null; }
	}
	return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Frames the current video analysis sampled from this file revision. Sample times, not decoder PTS. */
function analyzedFrames(aiAnalysis: unknown, sourceRevision: string) {
	const video = objectRecord(objectRecord(aiAnalysis)?.videoAnalysis);
	if (video?.schema !== 'atlas.video-analysis.v1' || video.sourceRevision !== sourceRevision ||
		typeof video.analysisRevision !== 'string' || !Array.isArray(video.frames)) return [];
	return video.frames.flatMap((value: unknown) => {
		const frame = objectRecord(value);
		return frame && frame.sourceRevision === sourceRevision && frame.analysisRevision === video.analysisRevision &&
			typeof frame.frameIndex === 'number' && typeof frame.timestampMs === 'number'
			? [{ frameIndex: frame.frameIndex, framePtsUs: Math.round(frame.timestampMs * 1000) }] : [];
	});
}

/** IMAGE_UV on a still image takes no frame; on video it needs an analyzed frame of the same source revision. */
function assertImageAnchorSource(
	source: { hash: string | null; mimeType: string | null; fileType: string | null; aiAnalysis: unknown },
	cmd: Pick<CreateMarkerCommand, 'sourceRevision' | 'sourceSha256' | 'position' | 'videoFrame'>,
	anchor: Extract<MarkerAnchor, { kind: 'IMAGE_UV' }>
) {
	const hash = normalizeSha256(source.hash);
	const mimeType = (source.mimeType || source.fileType || '').toLowerCase();
	const frame = cmd.videoFrame;
	const mediaMatches = mimeType.startsWith('image/') ? !frame
		: mimeType.startsWith('video/') && frame?.sourceRevision === cmd.sourceRevision;
	if (!hash || !mediaMatches || cmd.sourceRevision !== hash || cmd.sourceSha256 !== hash ||
		cmd.position.x !== anchor.u || cmd.position.y !== anchor.v || cmd.position.z !== 0) {
		throw new MarkerSourceMismatchError();
	}
	if (frame && evaluateMarkerAnchorV1(
		{ anchor, sourceRevision: hash, videoFrame: frame },
		{ mediaKind: 'VIDEO', currentSourceRevision: hash, frames: analyzedFrames(source.aiAnalysis, hash) }
	).state !== 'CURRENT') throw new MarkerSourceMismatchError();
}

/** A marker placed on a relief must reference the depth map stored now, not one that was since replaced. */
async function assertDepthBinding(
	tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
	cmd: Pick<CreateMarkerCommand, 'evidenceId' | 'anchor' | 'sourceRevision' | 'depthSha256'>
) {
	if (!cmd.depthSha256) return;
	if (cmd.anchor?.kind !== 'IMAGE_UV' || !cmd.sourceRevision) throw new MarkerDepthMismatchError();
	if (await readCurrentDepthSha256V1(tx, cmd.evidenceId, cmd.sourceRevision) !== cmd.depthSha256) throw new MarkerDepthMismatchError();
}

/** Subclass so the routes' existing 422 handling covers it. */
export class MarkerDepthMismatchError extends MarkerSourceMismatchError {
	constructor() {
		super();
		this.message = 'The stored depth map changed or is unavailable. Reopen the exhibit and place the marker again.';
		this.name = 'MarkerDepthMismatchError';
	}
}

/** Raised when a mesh asset reference does not match a stored asset of the same case. */
export class MeshAssetMismatchError extends Error {
	constructor() {
		super('The mesh asset reference does not match a stored asset of this case.');
		this.name = 'MeshAssetMismatchError';
	}
}

async function assertMeshAsset(
	tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
	caseId: string,
	anchor: MarkerAnchor | null | undefined,
	meshAsset: MeshAssetRefV1
) {
	if (anchor?.kind !== 'MESH_SURFACE') throw new MeshAssetMismatchError();
	const result = await tx.execute(sql`
		SELECT 1 FROM scene_assets
		WHERE asset_id = ${meshAsset.assetId} AND case_id = ${caseId} AND sha256 = ${meshAsset.assetSha256}
		FOR SHARE`);
	const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows;
	if (!rows?.length) throw new MeshAssetMismatchError();
}

/** The asset is the case's own, but it has no such triangle. A subclass, so the routes answer 422. */
export class MarkerMeshGeometryError extends MeshAssetMismatchError {
	constructor(public readonly code: 'MARKER_MESH_ID_NOT_IN_ASSET' | 'MARKER_TRIANGLE_INDEX_OUT_OF_RANGE') {
		super();
		this.message = code === 'MARKER_MESH_ID_NOT_IN_ASSET'
			? 'The model has no mesh with this id. Place the marker on the model again.'
			: 'The mesh has no triangle with this number. Place the marker on the model again.';
		this.name = 'MarkerMeshGeometryError';
	}
}

export type MarkerWriterDeps = {
	/** Triangle count per mesh id of a stored GLB; null when the case has no such asset. */
	meshTriangles?: (ref: MeshAssetRefV1 & { caseId: string }) => Promise<ReadonlyMap<string, number> | null>;
};

const storedMeshTriangles: NonNullable<MarkerWriterDeps['meshTriangles']> = async (ref) =>
	(await import('../scene/mesh-asset-triangles-v1.js')).loadMeshTriangleCountsV1(ref);

/**
 * Checks the anchor against the file before the transaction opens, so storage is never read
 * while rows are locked. Returns the failure instead of throwing: a replayed command writes
 * nothing and must still replay.
 */
async function meshGeometryProblem(
	cmd: Pick<CreateMarkerCommand, 'caseId' | 'anchor' | 'meshAsset'>,
	deps: MarkerWriterDeps
): Promise<unknown> {
	const { anchor, meshAsset } = cmd;
	if (!meshAsset || anchor?.kind !== 'MESH_SURFACE') return null; // assertMeshAsset refuses the wrong anchor kind
	try {
		const counts = await (deps.meshTriangles ?? storedMeshTriangles)({ caseId: cmd.caseId, ...meshAsset });
		if (!counts) return new MeshAssetMismatchError();
		const triangles = counts.get(anchor.meshId);
		if (triangles === undefined) return new MarkerMeshGeometryError('MARKER_MESH_ID_NOT_IN_ASSET');
		return anchor.triangleIndex < triangles ? null : new MarkerMeshGeometryError('MARKER_TRIANGLE_INDEX_OUT_OF_RANGE');
	} catch (err) {
		return err;
	}
}

function sameMeshAsset(a: MeshAssetRefV1 | null | undefined, b: MeshAssetRefV1 | null | undefined): boolean {
	return (a?.assetId ?? null) === (b?.assetId ?? null) && (a?.assetSha256 ?? null) === (b?.assetSha256 ?? null);
}

function sameVideoFrame(a: VideoFrameRefV1 | null | undefined, b: VideoFrameRefV1 | null | undefined): boolean {
	return (a?.sourceRevision ?? null) === (b?.sourceRevision ?? null) &&
		(a?.frameIndex ?? null) === (b?.frameIndex ?? null) && (a?.framePtsUs ?? null) === (b?.framePtsUs ?? null);
}

function sameAnchor(a: MarkerAnchor | null, b: MarkerAnchor | null): boolean {
	if (a === null || b === null) return a === b;
	if (a.kind === 'IMAGE_UV' && b.kind === 'IMAGE_UV') return a.u === b.u && a.v === b.v;
	if (a.kind === 'MESH_SURFACE' && b.kind === 'MESH_SURFACE') {
		return a.meshId === b.meshId && a.triangleIndex === b.triangleIndex &&
			a.barycentric.every((weight, index) => weight === b.barycentric[index]);
	}
	return false;
}

export type MarkerPosition = { x: number; y: number; z: number };

export type MoveMarkerCommand = {
	caseId: string;
	sceneKey: string;
	markerId: string;
	evidenceId: string;
	commandId: string;
	expectedRevision: number;
	position: MarkerPosition;
	/** If provided, update the source anchor atomically with the displayed position. */
	anchor?: MarkerAnchor | null;
	/** Stored asset behind a MESH_SURFACE anchor; verified against scene_assets for this case. */
	meshAsset?: MeshAssetRefV1 | null;
	/** Decoded frame behind an IMAGE_UV anchor on video. Client-reported; not checked against the file. */
	videoFrame?: VideoFrameRefV1 | null;
	sourceRevision?: string | null;
	sourceSha256?: string | null;
	/** Depth map digest the user was looking at; a stale one is refused. */
	depthSha256?: string | null;
	userId: number;
};

export type MoveMarkerResult = {
	markerId: string;
	revision: number;
	position: MarkerPosition;
	replayed: boolean;
};

export class MarkerNotFoundError extends Error {
	constructor() {
		super('MARKER_NOT_FOUND');
		this.name = 'MarkerNotFoundError';
	}
}

export class MarkerConflictError extends Error {
	constructor(public readonly currentRevision: number | null) {
		super('MARKER_CONFLICT');
		this.name = 'MarkerConflictError';
	}
}

export class EvidenceMismatchError extends Error {
	constructor() {
		super('EVIDENCE_MISMATCH');
		this.name = 'EvidenceMismatchError';
	}
}

export class CommandReuseError extends Error {
	constructor() {
		super('COMMAND_ID_REUSED_FOR_DIFFERENT_TARGET');
		this.name = 'CommandReuseError';
	}
}

export type CreateMarkerCommand = {
	caseId: string;
	sceneKey: string;
	markerId: string;
	evidenceId: string;
	commandId: string;
	position: MarkerPosition;
	label: string | null;
	userId: number;
	/** Optional anchor (MARK-01). Stored as DRAFT; review status is never set here. */
	anchor?: MarkerAnchor | null;
	/** Stored asset behind a MESH_SURFACE anchor; verified against scene_assets for this case. */
	meshAsset?: MeshAssetRefV1 | null;
	/** Decoded frame behind an IMAGE_UV anchor on video. Client-reported; not checked against the file. */
	videoFrame?: VideoFrameRefV1 | null;
	sourceRevision?: string | null;
	sourceSha256?: string | null;
	depthSha256?: string | null;
};

/**
 * Creates a marker in one transaction with its MARKER_CREATED event and outbox row.
 * The client supplies markerId (UUID) and commandId; a repeated commandId replays.
 */
export async function createMarker(
	db: TransactionalDb,
	cmd: CreateMarkerCommand,
	deps: MarkerWriterDeps = {}
): Promise<MoveMarkerResult> {
	const meshProblem = await meshGeometryProblem(cmd, deps);
	const run = () =>
		db.transaction(async (tx) => {
			const [prior] = await tx
				.select()
				.from(sceneEvents)
				.where(eq(sceneEvents.commandId, cmd.commandId))
				.limit(1);
			if (prior) {
				// A replay must match every field of the original create, not just the identifiers.
				// Compared against the committed event payload, not the marker's current row (a later move is legitimate).
				const stored = prior.payload as {
					position?: MarkerPosition;
					evidenceId?: string;
					label?: string | null;
					anchor?: MarkerAnchor | null;
					meshAsset?: MeshAssetRefV1 | null;
					videoFrame?: VideoFrameRefV1 | null;
					sourceRevision?: string | null;
					sourceSha256?: string | null;
					depthSha256?: string | null;
				};
				const sameIdentity = prior.eventType === 'MARKER_CREATED' &&
					prior.markerId === cmd.markerId && prior.caseId === cmd.caseId && prior.sceneKey === cmd.sceneKey;
				const sameFields =
					typeof stored.evidenceId === 'string' &&
					stored.evidenceId === cmd.evidenceId &&
					(stored.label ?? null) === (cmd.label ?? null) &&
					!!stored.position &&
					stored.position.x === cmd.position.x &&
					stored.position.y === cmd.position.y &&
					stored.position.z === cmd.position.z &&
					// Events written before MARK-01 carry no anchor fields; treat them as null.
					sameAnchor(stored.anchor ?? null, cmd.anchor ?? null) &&
					sameMeshAsset(stored.meshAsset, cmd.meshAsset) &&
					sameVideoFrame(stored.videoFrame, cmd.videoFrame) &&
					(stored.sourceRevision ?? null) === (cmd.sourceRevision ?? null) &&
					(stored.sourceSha256 ?? null) === (cmd.sourceSha256 ?? null) &&
					(stored.depthSha256 ?? null) === (cmd.depthSha256 ?? null);
				if (!sameIdentity || !sameFields) {
					throw new CommandReuseError();
				}
				return {
					markerId: cmd.markerId,
					revision: prior.aggregateRevision,
					position: stored.position as MarkerPosition,
					replayed: true
				};
			}

			// Same-case evidence only: a marker may not reference another case's (or a deleted) exhibit.
			const [owned] = await tx
				.select({ hash: evidence.hash, mimeType: evidence.mimeType, fileType: evidence.fileType, aiAnalysis: evidence.aiAnalysis })
				.from(evidence)
				.where(and(eq(evidence.id, cmd.evidenceId), eq(evidence.caseId, cmd.caseId), isNull(evidence.deletedAt)))
				.limit(1)
				.for('share');
			if (!owned) throw new EvidenceNotInCaseError();
			if (cmd.videoFrame && cmd.anchor?.kind !== 'IMAGE_UV') throw new MarkerSourceMismatchError();
			if (cmd.anchor?.kind === 'IMAGE_UV') assertImageAnchorSource(owned, cmd, cmd.anchor);
			await assertDepthBinding(tx, cmd);
			if (cmd.meshAsset) await assertMeshAsset(tx, cmd.caseId, cmd.anchor, cmd.meshAsset);
			if (meshProblem) throw meshProblem;

			await tx.insert(sceneMarkers).values({
				id: cmd.markerId,
				caseId: cmd.caseId,
				sceneKey: cmd.sceneKey,
				markerKey: cmd.markerId,
				evidenceId: cmd.evidenceId,
				posX: cmd.position.x,
				posY: cmd.position.y,
				posZ: cmd.position.z,
				label: cmd.label,
				sourceRevision: cmd.sourceRevision ?? null,
				sourceSha256: cmd.sourceSha256 ?? null,
				...anchorRowValues(cmd.anchor),
				meshAssetId: cmd.meshAsset?.assetId ?? null,
				meshAssetSha256: cmd.meshAsset?.assetSha256 ?? null,
				frameIndex: cmd.videoFrame?.frameIndex ?? null,
				framePtsUs: cmd.videoFrame?.framePtsUs ?? null,
				revision: 1,
				createdBy: cmd.userId
			});

			const [event] = await tx
				.insert(sceneEvents)
				.values({
					caseId: cmd.caseId,
					sceneKey: cmd.sceneKey,
					commandId: cmd.commandId,
					eventType: 'MARKER_CREATED',
					markerId: cmd.markerId,
					aggregateRevision: 1,
					payload: {
						position: cmd.position,
						evidenceId: cmd.evidenceId,
						label: cmd.label,
						anchor: cmd.anchor ?? null,
						...(cmd.meshAsset ? { meshAsset: cmd.meshAsset } : {}),
					...(cmd.videoFrame ? { videoFrame: cmd.videoFrame } : {}),
						sourceRevision: cmd.sourceRevision ?? null,
						sourceSha256: cmd.sourceSha256 ?? null,
						...(cmd.depthSha256 ? { depthSha256: cmd.depthSha256 } : {}),
					},
					createdBy: cmd.userId
				})
				.returning({ id: sceneEvents.id });
			await tx.insert(sceneEventOutbox).values({ eventId: event.id });

			return { markerId: cmd.markerId, revision: 1, position: cmd.position, replayed: false };
		});

	try {
		return await run();
	} catch (err) {
		if (isUniqueViolation(err)) return run();
		throw err;
	}
}

type UniqueViolation = { code?: string };

function isUniqueViolation(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as UniqueViolation).code === '23505';
}

// Structural type: the app client and a test client both satisfy this.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TransactionalDb = { transaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T> };

async function attempt(db: TransactionalDb, cmd: MoveMarkerCommand, meshProblem: unknown): Promise<MoveMarkerResult> {
	return db.transaction(async (tx) => {
		const [prior] = await tx
			.select()
			.from(sceneEvents)
			.where(eq(sceneEvents.commandId, cmd.commandId))
			.limit(1);

		if (prior) {
			if (
				prior.markerId !== cmd.markerId ||
				prior.caseId !== cmd.caseId ||
				prior.sceneKey !== cmd.sceneKey ||
				prior.eventType !== 'MARKER_MOVED'
			) {
				throw new CommandReuseError();
			}
			const payload = prior.payload as {
				position: MarkerPosition;
				evidenceId?: string;
				anchor?: MarkerAnchor | null;
				meshAsset?: MeshAssetRefV1 | null;
				videoFrame?: VideoFrameRefV1 | null;
				sourceRevision?: string | null;
				sourceSha256?: string | null;
				depthSha256?: string | null;
			};
			if (
				!payload.position ||
				payload.position.x !== cmd.position.x ||
				payload.position.y !== cmd.position.y ||
				payload.position.z !== cmd.position.z ||
				(payload.evidenceId !== undefined && payload.evidenceId !== cmd.evidenceId) ||
				!sameAnchor(payload.anchor ?? null, cmd.anchor ?? null) ||
				!sameMeshAsset(payload.meshAsset, cmd.meshAsset) ||
				!sameVideoFrame(payload.videoFrame, cmd.videoFrame) ||
				(cmd.sourceRevision !== undefined && (payload.sourceRevision ?? null) !== cmd.sourceRevision) ||
				(cmd.sourceSha256 !== undefined && (payload.sourceSha256 ?? null) !== cmd.sourceSha256) ||
				(payload.depthSha256 ?? null) !== (cmd.depthSha256 ?? null)
			) throw new CommandReuseError();
			return {
				markerId: cmd.markerId,
				revision: prior.aggregateRevision,
				position: payload.position,
				replayed: true
			};
		}

		const [marker] = await tx
			.select()
			.from(sceneMarkers)
			.where(
				and(
					eq(sceneMarkers.id, cmd.markerId),
					eq(sceneMarkers.caseId, cmd.caseId),
					eq(sceneMarkers.sceneKey, cmd.sceneKey),
					isNull(sceneMarkers.deletedAt)
				)
			)
			.limit(1);

		if (!marker) throw new MarkerNotFoundError();
		if (marker.evidenceId !== cmd.evidenceId) throw new EvidenceMismatchError();
		if (marker.revision !== cmd.expectedRevision) {
			throw new MarkerConflictError(marker.revision);
		}

		if (cmd.videoFrame && cmd.anchor?.kind !== 'IMAGE_UV') throw new MarkerSourceMismatchError();
		if (marker.anchorKind === 'IMAGE_UV' || cmd.anchor?.kind === 'IMAGE_UV') {
			if (cmd.anchor?.kind !== 'IMAGE_UV' ||
				(marker.sourceRevision !== null && marker.sourceRevision !== cmd.sourceRevision) ||
				(marker.anchorKind !== null && marker.anchorKind !== 'IMAGE_UV')) {
				throw new MarkerSourceMismatchError();
			}
			const [source] = await tx
				.select({ hash: evidence.hash, mimeType: evidence.mimeType, fileType: evidence.fileType, aiAnalysis: evidence.aiAnalysis })
				.from(evidence)
				.where(and(eq(evidence.id, cmd.evidenceId), eq(evidence.caseId, cmd.caseId), isNull(evidence.deletedAt)))
				.limit(1)
				.for('share');
			if (!source) throw new EvidenceNotInCaseError();
			assertImageAnchorSource(source, cmd, cmd.anchor);
		}

		await assertDepthBinding(tx, cmd);
		if (cmd.meshAsset) await assertMeshAsset(tx, cmd.caseId, cmd.anchor, cmd.meshAsset);
		if (meshProblem) throw meshProblem;

		const [updated] = await tx
			.update(sceneMarkers)
			.set({
				posX: cmd.position.x,
				posY: cmd.position.y,
				posZ: cmd.position.z,
				// A new anchor replaces the asset reference; a position-only move keeps it.
				...(cmd.anchor !== undefined
					? { ...anchorRowValues(cmd.anchor), meshAssetId: cmd.meshAsset?.assetId ?? null, meshAssetSha256: cmd.meshAsset?.assetSha256 ?? null, frameIndex: cmd.videoFrame?.frameIndex ?? null, framePtsUs: cmd.videoFrame?.framePtsUs ?? null }
					: {}),
				...(cmd.sourceRevision !== undefined ? { sourceRevision: cmd.sourceRevision } : {}),
				...(cmd.sourceSha256 !== undefined ? { sourceSha256: cmd.sourceSha256 } : {}),
				revision: sql`${sceneMarkers.revision} + 1`,
				updatedAt: sql`now()`
			})
			.where(
				and(eq(sceneMarkers.id, cmd.markerId), eq(sceneMarkers.revision, cmd.expectedRevision))
			)
			.returning();

		if (!updated) throw new MarkerConflictError(null);

		const [event] = await tx
			.insert(sceneEvents)
			.values({
				caseId: cmd.caseId,
				sceneKey: cmd.sceneKey,
				commandId: cmd.commandId,
				eventType: 'MARKER_MOVED',
				markerId: cmd.markerId,
				aggregateRevision: updated.revision,
				payload: {
					position: cmd.position,
					evidenceId: cmd.evidenceId,
					...(cmd.anchor !== undefined ? { anchor: cmd.anchor } : {}),
					...(cmd.meshAsset ? { meshAsset: cmd.meshAsset } : {}),
					...(cmd.videoFrame ? { videoFrame: cmd.videoFrame } : {}),
					...(cmd.sourceRevision !== undefined ? { sourceRevision: cmd.sourceRevision } : {}),
					...(cmd.sourceSha256 !== undefined ? { sourceSha256: cmd.sourceSha256 } : {}),
					...(cmd.depthSha256 ? { depthSha256: cmd.depthSha256 } : {})
				},
				createdBy: cmd.userId
			})
			.returning({ id: sceneEvents.id });

		await tx.insert(sceneEventOutbox).values({ eventId: event.id });

		return {
			markerId: cmd.markerId,
			revision: updated.revision,
			position: cmd.position,
			replayed: false
		};
	});
}

/**
 * Commits one marker move. A concurrent duplicate commandId loses the unique-index race,
 * so it is retried once and then resolves as a replay of the winning commit.
 */
export async function moveMarker(
	db: TransactionalDb,
	cmd: MoveMarkerCommand,
	deps: MarkerWriterDeps = {}
): Promise<MoveMarkerResult> {
	const meshProblem = await meshGeometryProblem(cmd, deps);
	try {
		return await attempt(db, cmd, meshProblem);
	} catch (err) {
		if (isUniqueViolation(err)) return attempt(db, cmd, meshProblem);
		throw err;
	}
}

export type DeleteMarkerCommand = Omit<MoveMarkerCommand, 'position'>;

/** Soft-delete a marker and append its event/outbox row atomically. */
export async function deleteMarker(
	db: TransactionalDb,
	cmd: DeleteMarkerCommand
): Promise<MoveMarkerResult> {
	const attemptDelete = () => db.transaction(async (tx) => {
		const [prior] = await tx.select().from(sceneEvents).where(eq(sceneEvents.commandId, cmd.commandId)).limit(1);
		if (prior) {
			if (prior.markerId !== cmd.markerId || prior.caseId !== cmd.caseId || prior.sceneKey !== cmd.sceneKey || prior.eventType !== 'MARKER_DELETED') {
				throw new CommandReuseError();
			}
			const payload = prior.payload as { position: MarkerPosition };
			return { markerId: cmd.markerId, revision: prior.aggregateRevision, position: payload.position, replayed: true };
		}

		const [marker] = await tx.select().from(sceneMarkers).where(and(
			eq(sceneMarkers.id, cmd.markerId),
			eq(sceneMarkers.caseId, cmd.caseId),
			eq(sceneMarkers.sceneKey, cmd.sceneKey),
			isNull(sceneMarkers.deletedAt)
		)).limit(1);
		if (!marker) throw new MarkerNotFoundError();
		if (marker.evidenceId !== cmd.evidenceId) throw new EvidenceMismatchError();
		if (marker.revision !== cmd.expectedRevision) throw new MarkerConflictError(marker.revision);

		const nextRevision = cmd.expectedRevision + 1;
		const [updated] = await tx.update(sceneMarkers).set({
			deletedAt: sql`now()`,
			revision: nextRevision,
			updatedAt: sql`now()`
		}).where(and(
			eq(sceneMarkers.id, cmd.markerId),
			eq(sceneMarkers.caseId, cmd.caseId),
			eq(sceneMarkers.sceneKey, cmd.sceneKey),
			eq(sceneMarkers.revision, cmd.expectedRevision),
			isNull(sceneMarkers.deletedAt)
		)).returning();
		if (!updated) throw new MarkerConflictError(null);

		const [event] = await tx.insert(sceneEvents).values({
			caseId: cmd.caseId,
			sceneKey: cmd.sceneKey,
			commandId: cmd.commandId,
			eventType: 'MARKER_DELETED',
			markerId: cmd.markerId,
			aggregateRevision: nextRevision,
			payload: { position: { x: marker.posX, y: marker.posY, z: marker.posZ }, evidenceId: marker.evidenceId },
			createdBy: cmd.userId
		}).returning({ id: sceneEvents.id });
		await tx.insert(sceneEventOutbox).values({ eventId: event.id });
		return { markerId: cmd.markerId, revision: nextRevision, position: { x: marker.posX, y: marker.posY, z: marker.posZ }, replayed: false };
	});

	try { return await attemptDelete(); }
	catch (err) { if (isUniqueViolation(err)) return attemptDelete(); throw err; }
}

export type SavedMarker = {
	markerId: string;
	evidenceId: string;
	label: string | null;
	revision: number;
	position: MarkerPosition;
	anchor: MarkerAnchor | null;
	anchorStatus: string;
	/** Present only for anchors placed on a video frame. */
	videoFrame?: VideoFrameRefV1;
	/** Stored model behind a mesh anchor. */
	meshAsset?: MeshAssetRefV1;
	/** Whether a mesh anchor still points at the same surface; set by the reader, never stored. */
	anchorState?: { state: MarkerAnchorStateV1; reasons: string[] };
	/** depthSha256: depth map the latest create or move was made against; absent when none was on screen. */
	provenance: { sourceRevision: string | null; sourceSha256: string | null; depthSha256?: string };
};

/** Live (not soft-deleted) markers for one scene, oldest first. Read-only. */
export async function listSceneMarkers(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	db: { select: (...args: any[]) => any },
	caseId: string,
	sceneKey: string
): Promise<SavedMarker[]> {
	const rows = await db
		.select()
		.from(sceneMarkers)
		.where(
			and(
				eq(sceneMarkers.caseId, caseId),
				eq(sceneMarkers.sceneKey, sceneKey),
				isNull(sceneMarkers.deletedAt)
			)
		)
		.orderBy(sceneMarkers.createdAt, sceneMarkers.id);
	// The depth binding lives in the append-only event payload; the last placement event wins.
	const placements: { markerId: string | null; depthSha256: string | null }[] = rows.length
		? await db
				.select({ markerId: sceneEvents.markerId, depthSha256: sql<string | null>`${sceneEvents.payload} ->> 'depthSha256'` })
				.from(sceneEvents)
				.where(and(eq(sceneEvents.caseId, caseId), eq(sceneEvents.sceneKey, sceneKey), inArray(sceneEvents.eventType, ['MARKER_CREATED', 'MARKER_MOVED'])))
				.orderBy(sceneEvents.aggregateRevision)
		: [];
	const depthByMarker = new Map(placements.map((p) => [p.markerId, p.depthSha256]));
	return rows.map((row: typeof sceneMarkers.$inferSelect) => ({
		markerId: row.id,
		evidenceId: row.evidenceId,
		label: row.label,
		revision: row.revision,
		position: { x: row.posX, y: row.posY, z: row.posZ },
		anchor: row.anchorKind === 'IMAGE_UV' && row.anchorU !== null && row.anchorV !== null
			? { kind: 'IMAGE_UV', u: row.anchorU, v: row.anchorV }
			: row.anchorKind === 'MESH_SURFACE' && row.meshId !== null && row.triangleIndex !== null && row.barycentric !== null
				? { kind: 'MESH_SURFACE', meshId: row.meshId, triangleIndex: row.triangleIndex, barycentric: row.barycentric }
				: null,
		anchorStatus: row.anchorStatus,
		...(row.frameIndex != null && row.framePtsUs != null && row.sourceRevision
			? { videoFrame: { sourceRevision: row.sourceRevision, frameIndex: row.frameIndex, framePtsUs: row.framePtsUs } }
			: {}),
		...(row.meshAssetId && row.meshAssetSha256
			? { meshAsset: { assetId: row.meshAssetId, assetSha256: row.meshAssetSha256 } }
			: {}),
		provenance: {
			sourceRevision: row.sourceRevision,
			sourceSha256: row.sourceSha256,
			...(depthByMarker.get(row.id) ? { depthSha256: depthByMarker.get(row.id) as string } : {})
		}
	}));
}
