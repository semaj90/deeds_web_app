#!/usr/bin/env node
/**
 * Read-only GAN validation audit for the daily Graphify pipeline.
 *
 * Enforces .agents/skills/gan-validation/SKILL.md invariants against:
 *  - Admitted workspace revision tournament receipt
 *  - Daily Graphify workflow/lifecycle/progress/execution-source receipts
 *  - scripts/atlas/daily-graphify-config.json stage script existence
 *  - Optional PG18 REPEATABLE READ READ ONLY identity + binding/execution counts
 *
 * Advisory only: never mutates PostgreSQL, Qdrant, Redis, Neo4j, or repo files.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const RECEIPT_SPECS = [
	{
		key: 'admission',
		relPath: 'docs/reports/workspace-revision-tournament-admission-v1.json',
		requiresChecksum: false,
	},
	{
		key: 'executionSource',
		relPath: 'docs/reports/graphify-execution-source-v2.json',
		requiresChecksum: false,
	},
	{
		key: 'workflowReceipt',
		relPath: 'docs/reports/graphify-daily-workflow-receipt.json',
		requiresChecksum: true,
	},
	{
		key: 'lifecycle',
		relPath: 'docs/reports/graphify-daily-lifecycle-v1.json',
		requiresChecksum: false,
	},
	{
		key: 'dailyProgress',
		relPath: 'docs/reports/daily-graphify-progress-v1.json',
		requiresChecksum: true,
	},
];

function sha256Hex(buf) {
	return `sha256:${createHash('sha256').update(buf).digest('hex')}`;
}

function readJsonReceipt(repoRoot, spec) {
	const fullPath = path.resolve(repoRoot, spec.relPath);
	if (!existsSync(fullPath)) {
		return {
			key: spec.key,
			path: spec.relPath,
			exists: false,
			validJson: false,
			fileSha256: null,
			status: null,
			workspaceRevision: null,
			snapshotRevision: null,
			hasEmbeddedChecksum: false,
			canonicalAuthority: null,
		};
	}
	const buf = readFileSync(fullPath);
	const fileSha256 = sha256Hex(buf);
	try {
		const data = JSON.parse(buf.toString('utf8'));
		const workspaceRevision =
			typeof data?.workspaceRevision === 'string' ? data.workspaceRevision
				: typeof data?.workspace_revision === 'string' ? data.workspace_revision
					: typeof data?.admission?.workspaceRevision === 'string' ? data.admission.workspaceRevision
						: null;
		const snapshotRevision =
			typeof data?.snapshotRevision === 'string' ? data.snapshotRevision
				: typeof data?.snapshot_revision === 'string' ? data.snapshot_revision
					: null;
		const hasEmbeddedChecksum = Boolean(
			(typeof data?.outputChecksum === 'string' && data.outputChecksum.length > 0) ||
			(typeof data?.receiptChecksum === 'string' && data.receiptChecksum.length > 0) ||
			(typeof data?.checksum === 'string' && data.checksum.length > 0) ||
			(typeof data?.selectionChecksum === 'string' && data.selectionChecksum.length > 0)
		);
		const canonicalAuthority =
			typeof data?.canonicalAuthority === 'boolean' ? data.canonicalAuthority
				: typeof data?.authoritative === 'boolean' ? data.authoritative
					: typeof data?.authority === 'boolean' ? data.authority
						: null;
		return {
			key: spec.key,
			path: spec.relPath,
			exists: true,
			validJson: true,
			fileSha256,
			status: typeof data?.status === 'string' ? data.status : null,
			workspaceRevision,
			snapshotRevision,
			hasEmbeddedChecksum,
			canonicalAuthority,
		};
	} catch {
		return {
			key: spec.key,
			path: spec.relPath,
			exists: true,
			validJson: false,
			fileSha256,
			status: 'INVALID_JSON',
			workspaceRevision: null,
			snapshotRevision: null,
			hasEmbeddedChecksum: false,
			canonicalAuthority: null,
		};
	}
}

function inspectDailyConfig(repoRoot) {
	const relPath = 'scripts/atlas/daily-graphify-config.json';
	const fullPath = path.resolve(repoRoot, relPath);
	if (!existsSync(fullPath)) {
		return { path: relPath, exists: false, stageCount: 0, presentScripts: [], missingScripts: [] };
	}
	const buf = readFileSync(fullPath);
	const data = JSON.parse(buf.toString('utf8'));
	const stages = Array.isArray(data?.stages) ? data.stages : [];
	const presentScripts = [];
	const missingScripts = [];
	const disabledMissingScripts = [];
	for (const stage of stages) {
		const rawScript = typeof stage?.script === 'string' ? stage.script.trim() : '';
		if (!rawScript) continue;
		const resolved = path.resolve(repoRoot, rawScript);
		const altResolved = path.resolve(repoRoot, 'scripts/atlas', rawScript);
		if (existsSync(resolved) || existsSync(altResolved)) {
			presentScripts.push(rawScript);
		} else if (stage?.enabled === false) {
			disabledMissingScripts.push({ stageId: stage?.stageId ?? null, script: rawScript, status: stage?.status ?? 'DISABLED' });
		} else {
			missingScripts.push({ stageId: stage?.stageId ?? null, script: rawScript });
		}
	}
	return {
		path: relPath,
		exists: true,
		fileSha256: sha256Hex(buf),
		workspaceId: data?.workspace_id ?? null,
		workspaceUuid: data?.workspace_uuid ?? null,
		stageCount: stages.length,
		presentScriptCount: presentScripts.length,
		missingScripts,
		disabledMissingScripts,
	};
}

function loadDatabaseUrl(repoRoot) {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	for (const envFile of ['.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local']) {
		const p = path.resolve(repoRoot, envFile);
		if (!existsSync(p)) continue;
		for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
			const idx = trimmed.indexOf('=');
			const key = trimmed.slice(0, idx).trim();
			if (key !== 'DATABASE_URL') continue;
			return trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
		}
	}
	return null;
}

async function readPostgresReadOnlyIdentity(repoRoot, admittedWorkspaceRevision) {
	const dsn = loadDatabaseUrl(repoRoot);
	if (!dsn) {
		return { available: false, reason: 'DATABASE_URL_NOT_CONFIGURED' };
	}
	let Pool;
	try {
		const require = createRequire(path.join(repoRoot, 'sveltekit-frontend/package.json'));
		({ Pool } = require('pg'));
	} catch (err) {
		return { available: false, reason: 'PG_MODULE_UNAVAILABLE', message: String(err?.message ?? err).slice(0, 160) };
	}
	const pool = new Pool({ connectionString: dsn, connectionTimeoutMillis: 4000, max: 1 });
	const client = await pool.connect().catch((err) => ({ __connectError: String(err?.message ?? err).slice(0, 160) }));
	if (client?.__connectError) {
		await pool.end().catch(() => {});
		return { available: false, reason: 'PG_CONNECT_FAILED', message: client.__connectError };
	}
	try {
		await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
		const idRes = await client.query(
			`SELECT current_database() AS current_database,
			        current_user AS current_user,
			        current_schema() AS current_schema,
			        current_setting('search_path') AS search_path,
			        current_setting('transaction_read_only') AS transaction_read_only`,
		);
		const identity = idRes.rows[0] ?? {};
		const execRes = await client.query(
			`SELECT
			   count(*)::int AS total_executions,
			   count(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_executions,
			   count(*) FILTER (WHERE workspace_revision = $1)::int AS admitted_revision_executions,
			   count(*) FILTER (WHERE workspace_revision = $1 AND status = 'COMPLETED')::int AS admitted_completed_executions
			 FROM public.graphify_executions`,
			[admittedWorkspaceRevision ?? ''],
		);
		let bindingSummary = null;
		try {
			const bindRes = await client.query(
				`SELECT
				   count(*)::int AS total_bindings,
				   count(*) FILTER (WHERE workspace_revision = $1)::int AS admitted_revision_bindings
				 FROM public.atlas_workspace_source_bindings`,
				[admittedWorkspaceRevision ?? ''],
			);
			bindingSummary = bindRes.rows[0] ?? null;
		} catch (err) {
			bindingSummary = { error: String(err?.message ?? err).slice(0, 120) };
		}
		await client.query('ROLLBACK');
		return {
			available: true,
			isolation: 'REPEATABLE READ READ ONLY',
			identity: {
				current_database: identity.current_database ?? null,
				current_user: identity.current_user ?? null,
				current_schema: identity.current_schema ?? null,
				search_path: identity.search_path ?? null,
				transaction_read_only: identity.transaction_read_only ?? null,
			},
			executions: execRes.rows[0] ?? null,
			workspaceSourceBindings: bindingSummary,
		};
	} catch (err) {
		await client.query('ROLLBACK').catch(() => {});
		return { available: false, reason: 'PG_QUERY_FAILED', message: String(err?.message ?? err).slice(0, 160) };
	} finally {
		client.release();
		await pool.end().catch(() => {});
	}
}

export async function buildDailyGraphifyGanAudit({
	repoRoot = DEFAULT_REPO_ROOT,
	checkPostgres = true,
	sampleLimit = 10,
} = {}) {
	const resolvedRoot = path.resolve(repoRoot);
	const receipts = RECEIPT_SPECS.map((spec) => readJsonReceipt(resolvedRoot, spec));
	const admission = receipts.find((r) => r.key === 'admission');
	const admittedWorkspaceRevision = admission?.workspaceRevision ?? null;
	const config = inspectDailyConfig(resolvedRoot);
	const postgres = checkPostgres
		? await readPostgresReadOnlyIdentity(resolvedRoot, admittedWorkspaceRevision)
		: { available: false, reason: 'SKIPPED_BY_OPTION' };

	const violations = [];
	if (!admission?.exists || !admission.validJson || admission.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED') {
		violations.push({
			code: 'ADMISSION_MISSING_OR_NOT_ADMITTED',
			detail: admission?.status ?? 'MISSING',
		});
	}
	for (const spec of RECEIPT_SPECS) {
		const rec = receipts.find((r) => r.key === spec.key);
		if (!rec) continue;
		if (rec.exists && !rec.validJson) {
			violations.push({ code: 'RECEIPT_INVALID_JSON', path: rec.path });
		}
		if (rec.exists && rec.validJson && spec.requiresChecksum && !rec.hasEmbeddedChecksum) {
			violations.push({ code: 'RECEIPT_MISSING_CHECKSUM', path: rec.path });
		}
		if (
			rec.exists && rec.validJson && rec.key !== 'admission' &&
			admittedWorkspaceRevision && rec.workspaceRevision &&
			rec.workspaceRevision !== admittedWorkspaceRevision
		) {
			violations.push({
				code: 'RECEIPT_REVISION_MISMATCH',
				path: rec.path,
				expected: admittedWorkspaceRevision,
				actual: rec.workspaceRevision,
			});
		}
	}
	if (config.missingScripts.length > 0) {
		violations.push({
			code: 'CONFIG_STAGE_SCRIPT_MISSING',
			count: config.missingScripts.length,
			samples: config.missingScripts.slice(0, sampleLimit),
		});
	}
	if (checkPostgres) {
		if (!postgres.available) {
			violations.push({
				code: 'PG_READ_ONLY_IDENTITY_UNAVAILABLE',
				reason: postgres.reason ?? 'UNKNOWN',
			});
		} else {
			if (postgres.identity?.transaction_read_only !== 'on') {
				violations.push({
					code: 'PG_TRANSACTION_NOT_READ_ONLY',
					value: postgres.identity?.transaction_read_only ?? null,
				});
			}
			const admittedBindings = postgres.workspaceSourceBindings?.admitted_revision_bindings;
			if (admittedWorkspaceRevision && typeof admittedBindings === 'number' && admittedBindings === 0) {
				violations.push({
					code: 'ADMITTED_WORKSPACE_BINDINGS_EMPTY',
					workspaceRevision: admittedWorkspaceRevision,
				});
			}
		}
	}

	const status =
		violations.length === 0 ? 'PASS_ADVISORY'
			: violations.some((v) => v.code === 'PG_READ_ONLY_IDENTITY_UNAVAILABLE') ? 'PARTIAL_PG_UNAVAILABLE'
				: 'GAPS_DETECTED';

	return {
		schema: 'atlas.daily-graphify-gan-audit.v1',
		advisoryOnly: true,
		status,
		policy: 'CREATED != WIRED != PROVEN != DONE',
		admittedWorkspaceRevision,
		receipts,
		config,
		postgres,
		violations,
		canonicalAuthority: false,
		writesPerformed: false,
	};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const checkPostgres = !process.argv.includes('--no-pg');
	const result = await buildDailyGraphifyGanAudit({ checkPostgres });
	console.log(JSON.stringify(result, null, 2));
}
