import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type EvidenceTableFormat = 'csv' | 'tsv' | 'json' | 'jsonl' | 'parquet' | 'xlsx';

export type EvidenceTableErrorCode =
	| 'UNSUPPORTED_FORMAT'
	| 'INVALID_SOURCE_REVISION'
	| 'EMPTY_INPUT'
	| 'FILE_TOO_LARGE'
	| 'TOO_MANY_COLUMNS'
	| 'TOO_MANY_ROWS'
	| 'EXTERNAL_PATH_BLOCKED'
	| 'EXTENSION_UNAVAILABLE'
	| 'PARSE_FAILED';

export interface EvidenceTableLimits {
	maxBytes?: number;
	maxRows?: number;
	maxColumns?: number;
	chunkRows?: number;
}

export interface EvidenceTableColumn {
	name: string;
	type: string;
}

export interface EvidenceTableChunk {
	chunkIndex: number;
	sheetName: string | null;
	rowStart: number; // 0-indexed inclusive
	rowEnd: number;   // 0-indexed exclusive
	rows: Record<string, unknown>[];
}

export interface EvidenceTableParseSuccess {
	ok: true;
	format: EvidenceTableFormat;
	sourceRevision: string;
	byteLength: number;
	schema: EvidenceTableColumn[];
	rowCount: number;
	chunks: EvidenceTableChunk[];
	externalAccessLocked: true;
	autoInstallDisabled: true;
}

export interface EvidenceTableParseFailure {
	ok: false;
	errorCode: EvidenceTableErrorCode;
	message: string;
	sourceRevision: string;
	format?: EvidenceTableFormat;
}

export type EvidenceTableParseResult = EvidenceTableParseSuccess | EvidenceTableParseFailure;

export const DEFAULT_TABLE_LIMITS: Required<EvidenceTableLimits> = Object.freeze({
	maxBytes: 10 * 1024 * 1024, // 10 MiB
	maxRows: 50_000,
	maxColumns: 256,
	chunkRows: 500,
});

const SUPPORTED_FORMATS = new Set<EvidenceTableFormat>(['csv', 'tsv', 'json', 'jsonl', 'parquet', 'xlsx']);
const SHA256_REV_RE = /^sha256:[a-f0-9]{64}$/i;
const EXTERNAL_URL_RE = /^\s*(https?|s3|gs|az|abfss|ftp|file):\/\//i;

const require = createRequire(import.meta.url);

interface DuckDbConnection {
	all(sql: string, cb: (err: Error | null, rows: Record<string, unknown>[]) => void): void;
	run(sql: string, cb: (err: Error | null) => void): void;
	close(cb?: (err: Error | null) => void): void;
}

interface DuckDbDatabase {
	connect(): DuckDbConnection;
	close(cb?: (err: Error | null) => void): void;
}

function sqlStringLiteral(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

function runSql(conn: DuckDbConnection, sql: string): Promise<void> {
	return new Promise((res, rej) => conn.run(sql, (err) => (err ? rej(err) : res())));
}

function querySql(conn: DuckDbConnection, sql: string): Promise<Record<string, unknown>[]> {
	return new Promise((res, rej) => conn.all(sql, (err, rows) => (err ? rej(err) : res(rows ?? []))));
}

function closeDb(db: DuckDbDatabase, conn: DuckDbConnection): Promise<void> {
	return new Promise((res) => {
		conn.close(() => db.close(() => res()));
	});
}

function normalizeJsonValue(value: unknown): unknown {
	if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
	if (value instanceof Date) return value.toISOString();
	if (Buffer.isBuffer(value)) return value.toString('base64');
	return value;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(row)) {
		out[k] = normalizeJsonValue(v);
	}
	return out;
}

function formatFromExtension(filename: string): EvidenceTableFormat | null {
	const ext = filename.toLowerCase().split('.').pop() ?? '';
	if (ext === 'ndjson') return 'jsonl';
	return SUPPORTED_FORMATS.has(ext as EvidenceTableFormat) ? (ext as EvidenceTableFormat) : null;
}

function fail(
	errorCode: EvidenceTableErrorCode,
	message: string,
	sourceRevision: string,
	format?: EvidenceTableFormat,
): EvidenceTableParseFailure {
	return { ok: false, errorCode, message, sourceRevision, ...(format ? { format } : {}) };
}

function loadDuckDb(): { Database: new (path: string) => DuckDbDatabase } {
	try {
		return require('duckdb') as { Database: new (path: string) => DuckDbDatabase };
	} catch {
		const here = dirname(fileURLToPath(import.meta.url));
		const fallbackPkg = resolve(here, '../../../../../packages/atlas-duckdb/package.json');
		if (existsSync(fallbackPkg)) {
			return createRequire(fallbackPkg)('duckdb') as { Database: new (path: string) => DuckDbDatabase };
		}
		throw new Error('DuckDB native binding unavailable in sveltekit-frontend and packages/atlas-duckdb');
	}
}

export const __loadDuckDbForTests = loadDuckDb;

/**
 * TYPE-01 bounded DuckDB table parser (CPU-only, in-memory).
 * Enforces file-size, row, and column limits; disables extension auto-install/autoload;
 * locks allowed_directories to a disposable temp sandbox containing only the uploaded bytes.
 * Returns typed failure codes instead of throwing for malformed or over-limit inputs.
 */
export async function parseEvidenceTableBoundedV1(input: {
	bytes: Uint8Array;
	filename: string;
	format?: EvidenceTableFormat;
	sourceRevision: string;
	sheetName?: string;
	limits?: EvidenceTableLimits;
}): Promise<EvidenceTableParseResult> {
	const { sourceRevision, filename } = input;
	if (!SHA256_REV_RE.test(sourceRevision)) {
		return fail('INVALID_SOURCE_REVISION', 'sourceRevision must match sha256:<64 hex>', sourceRevision);
	}
	if (EXTERNAL_URL_RE.test(filename)) {
		return fail('EXTERNAL_PATH_BLOCKED', 'External URLs are not allowed as table inputs', sourceRevision);
	}

	const format = input.format ?? formatFromExtension(filename);
	if (!format || !SUPPORTED_FORMATS.has(format)) {
		return fail('UNSUPPORTED_FORMAT', `Unsupported table format for file: ${filename}`, sourceRevision);
	}

	const limits: Required<EvidenceTableLimits> = {
		maxBytes: input.limits?.maxBytes ?? DEFAULT_TABLE_LIMITS.maxBytes,
		maxRows: input.limits?.maxRows ?? DEFAULT_TABLE_LIMITS.maxRows,
		maxColumns: input.limits?.maxColumns ?? DEFAULT_TABLE_LIMITS.maxColumns,
		chunkRows: Math.max(1, input.limits?.chunkRows ?? DEFAULT_TABLE_LIMITS.chunkRows),
	};

	if (input.bytes.byteLength === 0) {
		return fail('EMPTY_INPUT', 'Table input is empty (0 bytes)', sourceRevision, format);
	}
	if (input.bytes.byteLength > limits.maxBytes) {
		return fail(
			'FILE_TOO_LARGE',
			`Input size ${input.bytes.byteLength} exceeds maxBytes ${limits.maxBytes}`,
			sourceRevision,
			format,
		);
	}
	if (format === 'xlsx') {
		// xlsx requires a pre-installed extension (excel/spatial); auto-install is strictly disabled.
		return fail(
			'EXTENSION_UNAVAILABLE',
			'xlsx reading requires a pre-installed DuckDB excel extension; autoinstall_known_extensions is disabled',
			sourceRevision,
			format,
		);
	}

	const sandboxDir = await mkdtemp(join(tmpdir(), 'atlas-type01-'));
	const safeFile = resolve(sandboxDir, `input.${format}`);
	let db: DuckDbDatabase | null = null;
	let conn: DuckDbConnection | null = null;

	try {
		await writeFile(safeFile, input.bytes);

		const duckdb = loadDuckDb();
		db = new duckdb.Database(':memory:');
		conn = db.connect();

		// Lock DuckDB configuration: no extension auto-install/autoload, restrict reads to sandboxDir only.
		await runSql(conn, 'SET autoinstall_known_extensions = false;');
		await runSql(conn, 'SET autoload_known_extensions = false;');
		await runSql(conn, `SET allowed_directories = [${sqlStringLiteral(sandboxDir)}];`);
		await runSql(conn, 'SET lock_configuration = true;');

		const escapedPath = sqlStringLiteral(safeFile);
		let readExpr: string;
		if (format === 'csv') {
			readExpr = `read_csv_auto(${escapedPath}, header=true, ignore_errors=false)`;
		} else if (format === 'tsv') {
			readExpr = `read_csv_auto(${escapedPath}, delim='\\t', header=true, ignore_errors=false)`;
		} else if (format === 'json' || format === 'jsonl') {
			const fmtOpt = format === 'jsonl' ? "format='newline_delimited'" : "format='auto'";
			readExpr = `read_json_auto(${escapedPath}, ${fmtOpt})`;
		} else {
			readExpr = `read_parquet(${escapedPath})`;
		}

		await runSql(conn, `CREATE TEMP TABLE __tbl AS SELECT * FROM ${readExpr};`);

		const descRows = await querySql(conn, 'DESCRIBE __tbl;');
		const schema: EvidenceTableColumn[] = descRows.map((r) => ({
			name: String(r.column_name ?? ''),
			type: String(r.column_type ?? ''),
		}));

		if (schema.length > limits.maxColumns) {
			return fail(
				'TOO_MANY_COLUMNS',
				`Column count ${schema.length} exceeds maxColumns ${limits.maxColumns}`,
				sourceRevision,
				format,
			);
		}

		const countRows = await querySql(conn, 'SELECT COUNT(*)::BIGINT AS cnt FROM __tbl;');
		const rowCount = Number(countRows[0]?.cnt ?? 0);
		if (rowCount > limits.maxRows) {
			return fail(
				'TOO_MANY_ROWS',
				`Row count ${rowCount} exceeds maxRows ${limits.maxRows}`,
				sourceRevision,
				format,
			);
		}

		const chunks: EvidenceTableChunk[] = [];
		let chunkIndex = 0;
		for (let offset = 0; offset < rowCount; offset += limits.chunkRows) {
			const slice = await querySql(
				conn,
				`SELECT * FROM __tbl LIMIT ${limits.chunkRows} OFFSET ${offset};`,
			);
			chunks.push({
				chunkIndex,
				sheetName: input.sheetName ?? null,
				rowStart: offset,
				rowEnd: offset + slice.length,
				rows: slice.map(normalizeRow),
			});
			chunkIndex += 1;
		}

		return {
			ok: true,
			format,
			sourceRevision,
			byteLength: input.bytes.byteLength,
			schema,
			rowCount,
			chunks,
			externalAccessLocked: true,
			autoInstallDisabled: true,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/allowed_directories|external access|permission/i.test(msg)) {
			return fail('EXTERNAL_PATH_BLOCKED', msg, sourceRevision, format);
		}
		return fail('PARSE_FAILED', msg, sourceRevision, format);
	} finally {
		if (db && conn) await closeDb(db, conn);
		await rm(sandboxDir, { recursive: true, force: true }).catch(() => {});
	}
}
