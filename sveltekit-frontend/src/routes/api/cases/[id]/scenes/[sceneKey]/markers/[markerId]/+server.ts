/**
 * PATCH /api/cases/[id]/scenes/[sceneKey]/markers/[markerId]
 *
 * Commits one marker move (pointer release, not per frame). Requires an authenticated user
 * who owns the case or is its assigned attorney. Body: commandId, evidenceId, expectedRevision, position.
 * Response envelope: { success, data | null, message }.
 */
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { db } from '$lib/server/db/client.js';
import {
	CommandReuseError,
	EvidenceMismatchError,
	EvidenceNotInCaseError,
	MarkerConflictError,
	MarkerNotFoundError,
	MarkerSourceMismatchError,
	MeshAssetMismatchError,
	deleteMarker,
	moveMarker
} from '$lib/server/scene-markers/move-marker.js';
import { authorizeSceneAccess } from '$lib/server/scene-markers/scene-access-v1.js';
import { anchorProvenanceSchema, markerAnchorSchema } from '$lib/server/scene-markers/marker-anchor-v1.js';
import { meshAssetRefV1Schema, videoFrameRefV1Schema } from '$lib/server/scene/marker-anchor-binding-v1.js';
import type { RequestHandler } from './$types';

const uuid = z.uuid();

const moveBody = z
	.object({
		commandId: uuid,
		evidenceId: uuid,
		expectedRevision: z.number().int().min(1),
		position: z.object({ x: z.number(), y: z.number(), z: z.number() }),
		anchor: markerAnchorSchema.nullable().optional(),
		meshAsset: meshAssetRefV1Schema.optional(),
		videoFrame: videoFrameRefV1Schema.optional(),
		provenance: anchorProvenanceSchema.optional()
	})
	.strict();

const deleteBody = z.object({
	commandId: uuid,
	evidenceId: uuid,
	expectedRevision: z.number().int().min(1)
}).strict();

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	if (!locals.user) {
		return json({ success: false, data: null, message: 'Unauthorized' }, { status: 401 });
	}

	const caseId = uuid.safeParse(params.id);
	const markerId = uuid.safeParse(params.markerId);
	const sceneKey = params.sceneKey ?? '';
	if (!caseId.success || !markerId.success || sceneKey.length < 1 || sceneKey.length > 200) {
		return json({ success: false, data: null, message: 'Invalid identifiers' }, { status: 400 });
	}

	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return json({ success: false, data: null, message: 'Invalid JSON payload' }, { status: 400 });
	}
	const parsed = moveBody.safeParse(raw);
	if (!parsed.success) {
		return json(
			{ success: false, data: null, message: parsed.error.issues[0]?.message ?? 'Invalid input' },
			{ status: 400 }
		);
	}

	const access = await authorizeSceneAccess(locals, caseId.data);
	if (access.ok === false) return json({ success: false, data: null, message: access.message }, { status: access.status });
	const userId = access.userId;

	try {
		const result = await moveMarker(db, {
			caseId: caseId.data,
			sceneKey,
			markerId: markerId.data,
			evidenceId: parsed.data.evidenceId,
			commandId: parsed.data.commandId,
			expectedRevision: parsed.data.expectedRevision,
			position: parsed.data.position,
			...(parsed.data.anchor !== undefined ? { anchor: parsed.data.anchor } : {}),
			...(parsed.data.meshAsset ? { meshAsset: parsed.data.meshAsset } : {}),
			...(parsed.data.videoFrame ? { videoFrame: parsed.data.videoFrame } : {}),
			...(parsed.data.provenance ? {
				sourceRevision: parsed.data.provenance.sourceRevision,
				sourceSha256: parsed.data.provenance.sourceSha256,
				depthSha256: parsed.data.provenance.depthSha256
			} : {}),
			userId: Number.isNaN(userId) ? 0 : userId
		});
		return json({ success: true, data: result, message: 'Committed' });
	} catch (err) {
		if (err instanceof MarkerConflictError) {
			return json(
				{ success: false, data: { currentRevision: err.currentRevision }, message: 'MARKER_CONFLICT' },
				{ status: 409 }
			);
		}
		if (err instanceof MarkerNotFoundError) {
			return json({ success: false, data: null, message: 'Marker not found' }, { status: 404 });
		}
		if (err instanceof EvidenceMismatchError || err instanceof EvidenceNotInCaseError) {
			return json({ success: false, data: null, message: 'Evidence does not match marker' }, { status: 422 });
		}
		if (err instanceof MarkerSourceMismatchError || err instanceof MeshAssetMismatchError) {
			return json({ success: false, data: null, message: err.message }, { status: 422 });
		}
		if (err instanceof CommandReuseError) {
			return json({ success: false, data: null, message: 'commandId already used' }, { status: 409 });
		}
		console.error('[scene-markers] move failed', { caseId: caseId.data, markerId: markerId.data });
		return json({ success: false, data: null, message: 'Save failed' }, { status: 500 });
	}
};

export const DELETE: RequestHandler = async ({ locals, params, request }) => {
	if (!locals.user) return json({ success: false, data: null, message: 'Unauthorized' }, { status: 401 });
	const caseId = uuid.safeParse(params.id);
	const markerId = uuid.safeParse(params.markerId);
	const sceneKey = params.sceneKey ?? '';
	if (!caseId.success || !markerId.success || sceneKey.length < 1 || sceneKey.length > 200) {
		return json({ success: false, data: null, message: 'Invalid identifiers' }, { status: 400 });
	}
	let raw: unknown;
	try { raw = await request.json(); }
	catch { return json({ success: false, data: null, message: 'Invalid JSON payload' }, { status: 400 }); }
	const parsed = deleteBody.safeParse(raw);
	if (!parsed.success) return json({ success: false, data: null, message: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 });

	const access = await authorizeSceneAccess(locals, caseId.data);
	if (access.ok === false) return json({ success: false, data: null, message: access.message }, { status: access.status });
	const userId = access.userId;
	try {
		const result = await deleteMarker(db, {
			caseId: caseId.data,
			sceneKey,
			markerId: markerId.data,
			evidenceId: parsed.data.evidenceId,
			commandId: parsed.data.commandId,
			expectedRevision: parsed.data.expectedRevision,
			userId: Number.isNaN(userId) ? 0 : userId
		});
		return json({ success: true, data: result, message: result.replayed ? 'Replayed' : 'Deleted' });
	} catch (err) {
		if (err instanceof MarkerConflictError) return json({ success: false, data: { currentRevision: err.currentRevision }, message: 'MARKER_CONFLICT' }, { status: 409 });
		if (err instanceof MarkerNotFoundError) return json({ success: false, data: null, message: 'Marker not found' }, { status: 404 });
		if (err instanceof EvidenceMismatchError) return json({ success: false, data: null, message: 'Evidence does not match marker' }, { status: 422 });
		if (err instanceof CommandReuseError) return json({ success: false, data: null, message: 'commandId already used' }, { status: 409 });
		console.error('[scene-markers] delete failed', { caseId: caseId.data, markerId: markerId.data });
		return json({ success: false, data: null, message: 'Delete failed' }, { status: 500 });
	}
};
