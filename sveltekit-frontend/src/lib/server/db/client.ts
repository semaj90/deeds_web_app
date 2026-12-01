import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { canvasAutosaves } from './schema-canvas-autosaves.js';
// Note: schema.ts re-exports from schema-postgres.ts which has tables defined
// after the relations block. This causes Drizzle relational config extraction to fail.
// Temporary workaround: just pass schema tables without relations for now.
// TODO: Restructure schema-postgres.ts so all table definitions come before relations.
import * as schema from './schema.js';
import { ENV } from '../env.server.js';
import { createDrizzleCache } from './drizzle-cache.js';
import { traceDB } from '../observability/langfuse.js';
import { createReadOnlyQueryScope } from './read-only-query-scope.js';

type LooseDb = {
  query: any;
  execute<T = unknown>(query: unknown): Promise<{ rows: T[] }>;
  execute(query: unknown): Promise<{ rows: any[] }>;
  select: any;
  selectDistinct: any;
  selectDistinctOn: any;
  insert: any;
  update: any;
  delete: any;
  transaction<T>(callback: (tx: LooseDb) => Promise<T>, config?: PgTransactionConfig): Promise<T>;
};

function getDatabaseUrl(): string {
  const databaseUrl = ENV.DATABASE_URL;
  if (typeof databaseUrl !== 'string' || databaseUrl.trim() === '') {
    throw new Error('DATABASE_URL_REQUIRED');
  }
  return databaseUrl;
}

function getAdminDatabaseUrl(): string {
 return process.env?.ADMIN_DATABASE_URL || getDatabaseUrl();
}

// Create merged schema object
// Filter out relation exports to avoid Drizzle relational config extraction failure
const isRelationExport = (key: string) => key.endsWith('Relations');
const mergedSchema = {
  ...Object.fromEntries(Object.entries(schema).filter(([k]) => !isRelationExport(k))),
  canvasAutosaves
};

// Query-level cache: ioredis-backed, 5min default TTL
// Use .$withCache() on any query, or .$withCache({ config: { ex: 3600 } }) for custom TTL
const cache = createDrizzleCache(300);

// Pool health tracking (Sprint 3.6)
let poolHealthy = true;
let adminPoolHealthy = true;
let lastPoolError: string | null = null;
let lastPoolErrorAt: Date | null = null;

export function isPoolHealthy(): boolean { return poolHealthy; }
export function isAdminPoolHealthy(): boolean { return adminPoolHealthy; }
export function getPoolStatus() {
	return { poolHealthy, adminPoolHealthy, lastPoolError, lastPoolErrorAt };
}
/** Reset pool health flag after successful connectivity check */
export function resetPoolHealth(): void {
	poolHealthy = true;
	adminPoolHealthy = true;
}

// ── Connection Pooling ───────────────────────────────────────────────────────

const POOL_CONFIG = {
	max: 10, // Default for node-postgres
	idleTimeoutMillis: 30000,
	connectionTimeoutMillis: 15000,
};

// Log canonical DB on boot (Sprint 3.6 G17). console.error (stderr), not
// console.log — stdout must stay reserved for callers that speak a wire
// protocol over it (e.g. trace-mcp-server.ts in MCP_TRANSPORT=stdio mode,
// which imports this module transitively via `pool`; any stdout write here
// would corrupt the JSON-RPC stream before the handshake even completes).
if (typeof process !== 'undefined') {
	try {
		const url = new URL(getDatabaseUrl());
		console.error(`📡 [DB] Canonical target: ${url.hostname}:${url.port}${url.pathname}`);
	} catch {
		console.error('📡 [DB] Canonical target: [invalid URL]');
	}
}

export const pool = new Pool({
	connectionString: getDatabaseUrl(),
	...POOL_CONFIG,
	statement_timeout: 60000, // 60s max per query
	// pgvector iterative scan for filtered HNSW queries. Startup parameter, not an un-awaited
	// SET in pool.on('connect'): that overlapped the caller's first query on the same client
	// and triggered pg's "client is already executing a query" warning.
	options: '-c hnsw.iterative_scan=relaxed_order',
});

pool.on('error', (err) => {
	poolHealthy = false;
	lastPoolError = err.message;
	lastPoolErrorAt = new Date();
	console.error('Database pool error:', err.message);
});

const canonicalReadOnlyQueryScope = createReadOnlyQueryScope(pool);

/** Run nested tracedQuery reads on one READ ONLY transaction with server-side statement_timeout. */
export function withCanonicalReadOnlyQueryBudget<T>(statementTimeoutMs: number, operation: () => Promise<T>): Promise<T> {
  return canonicalReadOnlyQueryScope.run(statementTimeoutMs, operation);
}

export const db = drizzle(pool, { schema: mergedSchema, cache }) as unknown as LooseDb;

const adminPool = new Pool({
	connectionString: getAdminDatabaseUrl(),
	...POOL_CONFIG
});

adminPool.on('error', (err) => {
	adminPoolHealthy = false;
	lastPoolError = err.message;
	lastPoolErrorAt = new Date();
	console.error('Admin database pool error:', err.message);
});

// NOTE: Do NOT use casing: 'snake_case' — our schema uses explicit column names
// (e.g. passwordHash: varchar('hashed_password')) and casing would override them
// to password_hash, which doesn't exist in the DB.
export const adminDb = drizzle(adminPool, { schema: mergedSchema }) as unknown as LooseDb;

/**
 * Traced pool query — wraps pool.query with Langfuse tracing.
 * Use for raw SQL queries that need observability.
 */
export async function tracedQuery<T = any>(
	operation: string,
	queryText: string,
	params?: any[]
): Promise<T> {
  return traceDB(operation, { table: queryText.slice(0, 100) }, async () => {
    const queryClient = canonicalReadOnlyQueryScope.currentClient() ?? pool;
    const result = await queryClient.query(queryText, params);
    return result as T;
  });
}

export async function closeConnections(): Promise<void> {
 await pool.end();
 await adminPool.end();
}

/**
 * Extract rows from a db.execute() result without `as any`.
 * Drizzle with node-postgres returns { rows: T[] }; this helper handles that
 * shape plus the fallback where the result is already an array.
 *
 * Usage: `const rows = pgRows<{ id: string }>(await db.execute(sql`...`));`
 */
export function pgRows<T extends Record<string, unknown> = Record<string, unknown>>(
	result: unknown
): T[] {
	if (Array.isArray(result)) return result as T[];
	const r = result as { rows?: T[] };
	return r.rows ?? [];
}

export { canvasAutosaves } from './schema-canvas-autosaves.js';
export * from './schema.js'; // Changed from schema-postgres

export default {
 db,
 adminDb,
 closeConnections,
};


