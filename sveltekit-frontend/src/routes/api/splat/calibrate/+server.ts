/**
 * POST /api/splat/calibrate
 * Solves and verifies a splat calibration from measured anchors. Stateless: no DB writes.
 * A body without `contractVersion` is the yaw-only V1 request; V2 solves full 3D rotation.
 * Returns a calibration receipt whose checksum binds the splat SHA-256 to the transform,
 * so the manifest can record both.
 */
import { json } from '@sveltejs/kit';
import { createHash } from 'node:crypto';
import type { RequestHandler } from './$types';
import {
	calibrate,
	calibrateSimilarity3d,
	calibrationRequestSchema,
	calibrationRequestV2Schema
} from '$lib/splat/calibration.js';

function calibrateV2(body: unknown) {
	const parsed = calibrationRequestV2Schema.safeParse(body);
	if (!parsed.success) {
		return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
	}

	const { contractVersion, splat, fitAnchors, checkAnchors, toleranceM } = parsed.data;

	let result: ReturnType<typeof calibrateSimilarity3d>;
	try {
		// Named fields, as in V1: non-strict inference marks parsed keys optional.
		const toAnchor = (a: (typeof fitAnchors)[number]) => ({ id: a.id, splat: a.splat, worldM: a.worldM });
		result = calibrateSimilarity3d(fitAnchors.map(toAnchor), checkAnchors.map(toAnchor), toleranceM);
	} catch (err) {
		const message = err instanceof Error ? err.message : 'CALIBRATION_FAILED';
		return json({ error: message }, { status: 422 });
	}

	const receiptRevision = 'atlas.splat-similarity3d-receipt.v1';
	const canonical = JSON.stringify({
		receiptRevision,
		splatSha256: splat.sha256,
		fitAnchors,
		checkAnchors,
		residualsM: result.residualsM,
		transform: result.transform,
		toleranceM
	});

	return json({
		contractVersion,
		status: result.pass ? 'PASS' : 'FAIL',
		failureReason: result.failureReason,
		independentCheckCount: result.independentCheckCount,
		splat: { format: splat.format, sha256: splat.sha256, uri: splat.uri ?? null },
		transform: result.transform,
		residualsM: result.residualsM,
		maxResidualM: result.maxResidualM,
		rmsResidualM: result.rmsResidualM,
		toleranceM,
		receiptRevision,
		receiptSha256: createHash('sha256').update(canonical).digest('hex'),
		canonicalAuthority: false
	});
}

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

	const body = await request.json().catch(() => null);
	if (body === null) return json({ error: 'Invalid JSON' }, { status: 400 });
	if (typeof body === 'object' && 'contractVersion' in body) return calibrateV2(body);

	const parsed = calibrationRequestSchema.safeParse(body);
	if (!parsed.success) {
		return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
	}

	const { splat, anchors, toleranceM } = parsed.data;

	let result: ReturnType<typeof calibrate>;
	try {
		result = calibrate(
			anchors.map((a) => ({ id: a.id, splat: a.splat, worldM: a.worldM })),
			toleranceM
		);
	} catch (err) {
		const message = err instanceof Error ? err.message : 'CALIBRATION_FAILED';
		return json({ error: message }, { status: 422 });
	}

	const receiptRevision = 'atlas.splat-calibration-receipt.v2';
	const canonical = JSON.stringify({
		receiptRevision,
		splatSha256: splat.sha256,
		anchors,
		residualsM: result.residualsM,
		transform: result.transform,
		toleranceM
	});
	const receiptSha256 = createHash('sha256').update(canonical).digest('hex');

	return json({
		status: result.pass ? 'PASS' : 'FAIL',
		failureReason: result.failureReason,
		independentCheckCount: result.independentCheckCount,
		splat: { format: splat.format, sha256: splat.sha256, uri: splat.uri ?? null },
		transform: result.transform,
		residualsM: result.residualsM,
		maxResidualM: result.maxResidualM,
		toleranceM,
		receiptRevision,
		receiptSha256,
		canonicalAuthority: false
	});
};
