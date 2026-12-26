import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import {
	caseSceneActorRegistryInputV1Schema,
	compileCaseSceneActorRegistryV1,
} from '$lib/server/scene/case-scene-actor-registry-v1.js';
import type { RequestHandler } from './$types';

const uuid = z.uuid();

/**
 * Gate 7 API boundary: validates case-scoped scene actor registries and enforces generic
 * pseudonyms before any scene workspace or review payload leaves/enters the API.
 * Strictly read-only (canonicalAuthority: false, writesPerformed: false).
 */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	if (!locals.user?.id) {
		return json({ success: false, data: null, message: 'Unauthorized' }, { status: 401 });
	}
	const caseId = uuid.safeParse(params.id);
	const sceneId = uuid.safeParse(params.sceneId);
	if (!caseId.success || !sceneId.success) {
		return json({ success: false, data: null, message: 'Invalid identifiers' }, { status: 400 });
	}
	let authorized: Awaited<ReturnType<typeof getAuthorizedCase>>;
	try {
		authorized = await getAuthorizedCase(caseId.data, Number(locals.user.id));
	} catch {
		return json({ success: false, data: null, message: 'Case authorization failed' }, { status: 500 });
	}
	if (!authorized) {
		return json({ success: false, data: null, message: 'Case not found' }, { status: 404 });
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ success: false, data: null, message: 'Invalid JSON payload' }, { status: 400 });
	}

	const parsed = caseSceneActorRegistryInputV1Schema.safeParse(body);
	if (!parsed.success) {
		return json(
			{
				success: false,
				data: null,
				message: parsed.error.issues[0]?.message ?? 'Invalid actor registry payload',
			},
			{ status: 400 },
		);
	}
	if (parsed.data.caseId !== caseId.data) {
		return json({ success: false, data: null, message: 'Case scope mismatch' }, { status: 409 });
	}
	if (parsed.data.actors.some((actor) => actor.sceneId !== sceneId.data)) {
		return json({ success: false, data: null, message: 'Actor scene scope mismatch' }, { status: 409 });
	}

	try {
		const registry = compileCaseSceneActorRegistryV1(parsed.data);
		return json({ success: true, data: { ...registry, writesPerformed: false }, message: 'OK' });
	} catch (cause) {
		const message = cause instanceof Error ? cause.message : 'Actor registry validation failed';
		return json({ success: false, data: null, message }, { status: 400 });
	}
};
