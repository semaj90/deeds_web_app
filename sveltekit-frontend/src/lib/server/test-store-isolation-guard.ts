/**
 * Fail-closed test store isolation guard (`TEST-ISOLATION-01`).
 *
 * Prevents Vitest shards from accidentally writing to or mutating live workstation
 * stores (PostgreSQL :5434/legal_ai_db, Valkey :6379, Qdrant :6333, Neo4j :7687)
 * unless an explicit scratch DB/port or explicit opt-in env flag is supplied.
 */

const LIVE_PG_DB_BLOCKLIST = new Set(['legal_ai_db', 'postgres', 'template0', 'template1']);

export interface StoreIsolationCheckResult {
	allowed: boolean;
	reason: string;
}

export function checkScratchPostgresUriV1(
	uri: string | undefined,
	env: NodeJS.ProcessEnv = process.env,
): StoreIsolationCheckResult {
	if (!uri || !uri.trim()) {
		return { allowed: false, reason: 'TEST_PG_URI_MISSING' };
	}
	let parsed: URL;
	try {
		parsed = new URL(uri);
	} catch {
		return { allowed: false, reason: 'TEST_PG_URI_INVALID' };
	}
	const dbName = parsed.pathname.replace(/^\/+/, '').trim();
	if (!dbName || LIVE_PG_DB_BLOCKLIST.has(dbName.toLowerCase())) {
		return { allowed: false, reason: `TEST_PG_LIVE_DATABASE_BLOCKED:${dbName || '<empty>'}` };
	}
	if (!/(_scratch|_test)$/i.test(dbName) && env.ATLAS_ALLOW_LIVE_PG_TEST !== '1') {
		return { allowed: false, reason: `TEST_PG_REQUIRES_SCRATCH_OR_TEST_SUFFIX:${dbName}` };
	}
	return { allowed: true, reason: 'SCRATCH_PG_ALLOWED' };
}

export function checkTestValkeyAccessV1(
	urlOrHost: string | undefined,
	env: NodeJS.ProcessEnv = process.env,
): StoreIsolationCheckResult {
	if (env.ATLAS_ALLOW_LIVE_VALKEY_TEST === '1') {
		return { allowed: true, reason: 'EXPLICIT_LIVE_VALKEY_OPT_IN' };
	}
	const raw = (urlOrHost || env.VALKEY_URL || env.REDIS_URL || 'redis://127.0.0.1:6379').trim();
	let port = '6379';
	try {
		const parsed = new URL(raw.includes('://') ? raw : `redis://${raw}`);
		port = parsed.port || '6379';
	} catch {
		return { allowed: false, reason: 'TEST_VALKEY_URL_INVALID' };
	}
	if (port === '6379') {
		return {
			allowed: false,
			reason: 'TEST_VALKEY_LIVE_PORT_6379_BLOCKED (use disposable port e.g. :16379 or set ATLAS_ALLOW_LIVE_VALKEY_TEST=1)',
		};
	}
	return { allowed: true, reason: `DISPOSABLE_VALKEY_PORT_ALLOWED:${port}` };
}

export function checkTestQdrantAccessV1(
	url: string | undefined,
	env: NodeJS.ProcessEnv = process.env,
): StoreIsolationCheckResult {
	if (env.ATLAS_ALLOW_LIVE_QDRANT_TEST === '1') {
		return { allowed: true, reason: 'EXPLICIT_LIVE_QDRANT_OPT_IN' };
	}
	const raw = (url || env.QDRANT_URL || 'http://127.0.0.1:6333').trim();
	try {
		const parsed = new URL(raw);
		const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
		if (port === '6333' || port === '6334') {
			return {
				allowed: false,
				reason: `TEST_QDRANT_LIVE_PORT_${port}_BLOCKED (use disposable port e.g. :16333 or set ATLAS_ALLOW_LIVE_QDRANT_TEST=1)`,
			};
		}
		return { allowed: true, reason: `DISPOSABLE_QDRANT_PORT_ALLOWED:${port}` };
	} catch {
		return { allowed: false, reason: 'TEST_QDRANT_URL_INVALID' };
	}
}

const LIVE_SEAWEED_BUCKET_BLOCKLIST = new Set([
	'legal-evidence',
	'evidence',
	'atlas-video-corpus',
	'documents',
	'cases',
	'production',
]);

export function checkScratchSeaweedFsTargetV1(
	url: string | undefined,
	bucket: string | undefined,
	prefix: string | undefined = undefined,
	env: NodeJS.ProcessEnv = process.env,
): StoreIsolationCheckResult {
	const cleanBucket = (bucket ?? '').trim();
	if (!cleanBucket) {
		return { allowed: false, reason: 'TEST_SEAWEED_BUCKET_MISSING' };
	}
	if (LIVE_SEAWEED_BUCKET_BLOCKLIST.has(cleanBucket.toLowerCase())) {
		return { allowed: false, reason: `TEST_SEAWEED_LIVE_BUCKET_BLOCKED:${cleanBucket}` };
	}
	if (prefix !== undefined && /(^|\/)\.\.(\/|$)/.test(prefix)) {
		return { allowed: false, reason: `TEST_SEAWEED_PREFIX_TRAVERSAL_BLOCKED:${prefix}` };
	}
	if (!/(-|_)(scratch|test)$/i.test(cleanBucket) && env.ATLAS_ALLOW_LIVE_SEAWEED_TEST !== '1') {
		return { allowed: false, reason: `TEST_SEAWEED_REQUIRES_SCRATCH_OR_TEST_SUFFIX:${cleanBucket}` };
	}
	if (!url || !url.trim()) {
		return { allowed: false, reason: 'TEST_SEAWEED_URL_MISSING' };
	}
	try {
		const parsed = new URL(url.trim());
		const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
		if ((port === '8888' || port === '8333') && env.ATLAS_ALLOW_LIVE_SEAWEED_TEST !== '1') {
			return {
				allowed: false,
				reason: `TEST_SEAWEED_LIVE_PORT_${port}_BLOCKED (use disposable port e.g. :55442 or set ATLAS_ALLOW_LIVE_SEAWEED_TEST=1)`,
			};
		}
		return { allowed: true, reason: `SCRATCH_SEAWEED_ALLOWED:${cleanBucket}:${port}` };
	} catch {
		return { allowed: false, reason: 'TEST_SEAWEED_URL_INVALID' };
	}
}
