import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { getRedis } from '$lib/server/redis.js';
import type { RuntimeCacheAdmissionEntryV1 } from '$lib/runtime-cache/runtime-cache-admission-v1.js';
import { resolveAdmittedRuntimeCacheV1 } from '$lib/server/atlas/runtime-cache-admission-bridge-v1.js';

const boundedStr = z.string().min(1).max(256);

const runtimeCacheIdentitySchema = z.object({
	actorId: boundedStr,
	aclRevision: boundedStr,
	workspaceId: boundedStr,
	workspaceRevision: boundedStr,
	sourceRevision: boundedStr,
	sourceChecksum: boundedStr,
	eg2ArtifactSha256: boundedStr,
	eg2Endpoint: z.enum(['/embed', '/v1/embeddings']),
	eg2QueryRecipe: boundedStr,
	queryVectorSha256: boundedStr,
	representationRevision: boundedStr,
	projectionRevision: boundedStr,
	graphSnapshotId: boundedStr,
	ordinalEpoch: z.number().int().nonnegative(),
	featureAbiRevision: boundedStr,
	featureMaskHex: boundedStr,
	rankerRevision: boundedStr,
	ornithModelId: boundedStr,
	reasoningMode: boundedStr,
	maxCompletionTokens: z.number().int().positive().max(8_192),
	responseSchemaRevision: boundedStr,
	dspyExecutionMode: z.enum(['predict', 'native_rlm']),
	interpreterRevision: boundedStr,
	toolRegistryRevision: boundedStr,
	dspyAdapter: boundedStr,
	dspySignatureRevision: boundedStr,
	promptRevision: boundedStr,
	ontologyRevision: boundedStr,
	aceCheckpointSha256: boundedStr,
});

const admitReadonlySchema = z.object({
	mode: z.literal('admit-readonly'),
	key: z.string().min(1).max(512),
	requestIdentity: runtimeCacheIdentitySchema,
	requestId: z.string().min(1).max(128).optional(),
});

const postSchema = z.object({
	key: z.string().min(1).max(512),
	data: z.unknown(),
	ttl: z.number().int().positive().max(86_400).default(900),
});

function isAllowedKey(key: string): boolean {
	return /^(sw:|runtime:|bitfrost:|ace:|atlas:|taxonomy:|query:)/.test(key);
}

function parseAdmissionEntry(raw: string | null): RuntimeCacheAdmissionEntryV1 | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<RuntimeCacheAdmissionEntryV1>;
		if (
			!parsed ||
			typeof parsed !== 'object' ||
			typeof parsed.keyDigest !== 'string' ||
			typeof parsed.sealedProposalSha256 !== 'string' ||
			typeof parsed.revoked !== 'boolean' ||
			!runtimeCacheIdentitySchema.safeParse(parsed.identity).success
		) {
			return null;
		}
		return parsed as RuntimeCacheAdmissionEntryV1;
	} catch {
		return null;
	}
}

export const GET: RequestHandler = async ({ url, locals }) => {
	if (!locals.user) return json({ ok: false, error: 'Unauthorized' }, { status: 401 });

	const key = url.searchParams.get('key');
	const prefix = url.searchParams.get('prefix') ?? 'sw:';
	const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 500);
	const redis = getRedis();

	try {
		if (key) {
			if (!isAllowedKey(key)) return json({ ok: false, error: 'key_not_allowed' }, { status: 403 });
			const raw = await redis.get(key);
			return json({ ok: true, key, data: raw ? JSON.parse(raw) : null, hit: Boolean(raw) });
		}

		if (!isAllowedKey(prefix)) return json({ ok: false, error: 'prefix_not_allowed' }, { status: 403 });
		const keys = (await redis.keys(`${prefix}*`)).slice(0, limit);
		return json({ ok: true, keys });
	} catch (err) {
		return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
	}
};

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return json({ ok: false, error: 'Unauthorized' }, { status: 401 });

	const rawBody = await request.json().catch(() => null);
	if (rawBody && typeof rawBody === 'object' && (rawBody as { mode?: unknown }).mode === 'admit-readonly') {
		const admitParsed = admitReadonlySchema.safeParse(rawBody);
		if (!admitParsed.success) {
			return json({ ok: false, error: admitParsed.error.issues[0]?.message ?? 'Invalid admission request' }, { status: 400 });
		}
		if (!isAllowedKey(admitParsed.data.key)) {
			return json({ ok: false, error: 'key_not_allowed' }, { status: 403 });
		}
		const userId = String((locals.user as { id?: unknown }).id ?? '');
		const currentAuthorized = Boolean(userId) && admitParsed.data.requestIdentity.actorId === userId;
		const requestId =
			admitParsed.data.requestId ??
			request.headers.get('x-request-id')?.slice(0, 128) ??
			crypto.randomUUID();
		try {
			const redis = getRedis();
			const result = await resolveAdmittedRuntimeCacheV1({
				requestId,
				route: '/api/atlas/runtime-cache/redis',
				method: 'POST',
				currentAuthorized,
				requestIdentity: admitParsed.data.requestIdentity,
				lookupEntry: async () => parseAdmissionEntry(await redis.get(admitParsed.data.key)),
			});
			return json({ ok: result.httpStatus < 400, ...result }, { status: result.httpStatus });
		} catch (err) {
			return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
		}
	}

	const parsed = postSchema.safeParse(rawBody);
	if (!parsed.success) return json({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
	if (!isAllowedKey(parsed.data.key)) return json({ ok: false, error: 'key_not_allowed' }, { status: 403 });

	try {
		const redis = getRedis();
		await redis.set(parsed.data.key, JSON.stringify(parsed.data.data), 'EX', parsed.data.ttl);
		return json({ ok: true, key: parsed.data.key, ttl: parsed.data.ttl });
	} catch (err) {
		return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
	}
};

