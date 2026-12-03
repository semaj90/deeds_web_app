#!/usr/bin/env node
/**
 * Batched UNWIND Neo4j sync from PostgreSQL (Cases, Evidence, Citations).
 *
 * Defaults to --dry-run (reads counts/sample batches or prints planned Cypher
 * without writing to Neo4j). Pass --apply explicitly to execute MERGE writes.
 */

import { pathToFileURL } from 'node:url';

export const CYPHER_SYNC_CASES = `
UNWIND $rows AS row
MERGE (c:Case { id: row.id })
SET c.title = row.title,
    c.status = row.status,
    c.workspaceId = row.workspace_id,
    c.updatedAt = row.updated_at
RETURN count(c) AS synced
`.trim();

export const CYPHER_SYNC_EVIDENCE = `
UNWIND $rows AS row
MERGE (e:Evidence { id: row.id })
SET e.title = row.title,
    e.evidenceType = row.evidence_type,
    e.workspaceId = row.workspace_id,
    e.updatedAt = row.updated_at
WITH e, row
WHERE row.case_id IS NOT NULL
MERGE (c:Case { id: row.case_id })
MERGE (e)-[:BELONGS_TO_CASE]->(c)
RETURN count(e) AS synced
`.trim();

export const CYPHER_SYNC_CITATIONS = `
UNWIND $rows AS row
MERGE (cit:Citation { id: row.id })
SET cit.citationText = row.citation_text,
    cit.sourceType = row.source_type,
    cit.updatedAt = row.updated_at
WITH cit, row
WHERE row.case_id IS NOT NULL
MERGE (c:Case { id: row.case_id })
MERGE (c)-[:CITES]->(cit)
RETURN count(cit) AS synced
`.trim();

export function parseCliArgs(argv) {
	const apply = argv.includes('--apply');
	const batchArg = argv.find((a) => a.startsWith('--batch-size='));
	const batchSize = batchArg ? Number.parseInt(batchArg.split('=')[1], 10) : 250;
	if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) {
		throw new Error(`INVALID_BATCH_SIZE:${batchSize}`);
	}
	return { apply, dryRun: !apply, batchSize };
}

export function chunkRows(rows, batchSize) {
	const batches = [];
	for (let i = 0; i < rows.length; i += batchSize) {
		batches.push(rows.slice(i, i + batchSize));
	}
	return batches;
}

async function main() {
	const opts = parseCliArgs(process.argv.slice(2));
	const databaseUrl = process.env.DATABASE_URL;
	const neo4jUri = process.env.NEO4J_URI;

	if (!databaseUrl || !neo4jUri) {
		console.log(
			JSON.stringify(
				{
					schema: 'atlas.neo4j-sync-from-postgres.v1',
					mode: opts.dryRun ? 'dry-run' : 'apply',
					status: 'SKIPPED_MISSING_ENV',
					missingEnv: [
						!databaseUrl ? 'DATABASE_URL' : null,
						!neo4jUri ? 'NEO4J_URI' : null,
					].filter(Boolean),
					batchSize: opts.batchSize,
				},
				null,
				2
			)
		);
		process.exitCode = opts.apply ? 1 : 0;
		return;
	}

	const [{ default: pg }, { default: neo4j }] = await Promise.all([
		import('pg'),
		import('neo4j-driver'),
	]);

	const pool = new pg.Pool({ connectionString: databaseUrl });
	const driver = neo4j.driver(
		neo4jUri,
		neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || '')
	);

	try {
		const [casesRes, evidenceRes, citationsRes] = await Promise.all([
			pool.query('SELECT id::text, title, status, workspace_id::text, updated_at::text FROM cases'),
			pool.query('SELECT id::text, title, evidence_type, case_id::text, workspace_id::text, updated_at::text FROM evidence'),
			pool.query('SELECT id::text, citation_text, source_type, case_id::text, updated_at::text FROM citations'),
		]);

		const summary = {
			schema: 'atlas.neo4j-sync-from-postgres.v1',
			mode: opts.dryRun ? 'dry-run' : 'apply',
			batchSize: opts.batchSize,
			counts: {
				cases: casesRes.rows.length,
				evidence: evidenceRes.rows.length,
				citations: citationsRes.rows.length,
			},
			synced: { cases: 0, evidence: 0, citations: 0 },
		};

		if (opts.apply) {
			const session = driver.session();
			try {
				for (const batch of chunkRows(casesRes.rows, opts.batchSize)) {
					await session.run(CYPHER_SYNC_CASES, { rows: batch });
					summary.synced.cases += batch.length;
				}
				for (const batch of chunkRows(evidenceRes.rows, opts.batchSize)) {
					await session.run(CYPHER_SYNC_EVIDENCE, { rows: batch });
					summary.synced.evidence += batch.length;
				}
				for (const batch of chunkRows(citationsRes.rows, opts.batchSize)) {
					await session.run(CYPHER_SYNC_CITATIONS, { rows: batch });
					summary.synced.citations += batch.length;
				}
			} finally {
				await session.close();
			}
		}

		console.log(JSON.stringify(summary, null, 2));
	} finally {
		await Promise.all([pool.end(), driver.close()]);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err);
		process.exitCode = 1;
	});
}
