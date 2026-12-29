#!/usr/bin/env node
/**
 * Batch admission of many external-doc envelopes through the existing per-page writer (admitExternalDocPage).
 * run-external-doc-admission-v1.mts covers the pinned corpus or one page; this covers one captured site.
 *
 * DEFAULT = REHEARSAL: one outer transaction, each page's BEGIN/COMMIT becomes a savepoint, then ROLLBACK.
 * --apply needs ATLAS_DOC_ADMISSION_AUTHORIZED=I_AUTHORIZE_CANONICAL_ADMISSION. Only MISSING pages are written;
 * any CONFLICT aborts before the first write. Run from sveltekit-frontend/:
 *   npx tsx scripts/atlas/run-doc-site-admission-v1.mts --envelopes <envelopes.json> --receipt <json> [--apply]
 */
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Pool, type PoolClient } from 'pg';

import { admitExternalDocPage } from '../../src/lib/server/atlas/docs/external-doc-admission.js';
import { classifyPageAdmission, loadLivePageState } from '../../src/lib/server/atlas/docs/external-doc-admission-plan-v1.js';
import { toExternalDocAdmissionInputV1, validateExternalDocAdmissionHandoff, type ExternalDocAdmissionEnvelopeV1 } from '../../src/lib/server/atlas/docs/external-doc-intelligence-contracts-v1.js';

const SAVEPOINT: Record<string, string> = {
	BEGIN: 'SAVEPOINT page', COMMIT: 'RELEASE SAVEPOINT page', ROLLBACK: 'ROLLBACK TO SAVEPOINT page'
};

const { values } = parseArgs({ options: { envelopes: { type: 'string' }, receipt: { type: 'string' }, apply: { type: 'boolean' } } });
if (!values.envelopes || !values.receipt) throw new Error('--envelopes and --receipt are required');
if (values.apply && process.env.ATLAS_DOC_ADMISSION_AUTHORIZED !== 'I_AUTHORIZE_CANONICAL_ADMISSION') throw new Error('ADMISSION_NOT_AUTHORIZED');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL not set');

const all = JSON.parse(readFileSync(resolve(values.envelopes), 'utf8')) as ExternalDocAdmissionEnvelopeV1[];
const handoff = validateExternalDocAdmissionHandoff(all);
if (handoff.result !== 'EXTERNAL_DOC_ADMISSION_HANDOFF_READY') throw new Error(`HANDOFF_NOT_READY:${handoff.blockers.map((b) => b.code).join(',')}`);
const inputs = all.map((e) => toExternalDocAdmissionInputV1(e));

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client: PoolClient = await pool.connect();
const counts = async () => (await client.query(
	`SELECT (SELECT count(*)::int FROM atlas_external_doc_pages) AS pages, (SELECT count(*)::int FROM atlas_external_doc_chunks) AS chunks`)).rows[0];
const writer = {
	connect: async () => ({
		query: (sql: string, params?: unknown[]) => client.query(values.apply ? sql : (SAVEPOINT[sql] ?? sql), params),
		release: () => {}
	})
} as unknown as Pool;

try {
	const before = await counts();
	if (!values.apply) await client.query('BEGIN');
	const missing: typeof inputs = [];
	let already = 0;
	for (const input of inputs) {
		const { classification } = classifyPageAdmission(input, await loadLivePageState(client as never, input));
		if (classification === 'CONFLICT') throw new Error(`ADMISSION_CONFLICT:${input.page.url}`);
		if (classification === 'MISSING') missing.push(input);
		else already += 1;
	}
	for (const input of missing) await admitExternalDocPage(writer, input);
	let exact = 0;
	for (const input of inputs) {
		if (classifyPageAdmission(input, await loadLivePageState(client as never, input)).classification === 'ALREADY_ADMITTED_EXACT') exact += 1;
	}
	const inTransaction = await counts();
	if (!values.apply) await client.query('ROLLBACK');
	const after = await counts();
	const report = {
		mode: values.apply ? 'apply' : 'rehearsal', pages: inputs.length, chunks: inputs.reduce((n, i) => n + i.chunks.length, 0),
		alreadyAdmitted: already, admitted: missing.length, readbackExact: exact, before, afterWrite: inTransaction, after,
		writesPerformed: Boolean(values.apply) && missing.length > 0
	};
	writeFileSync(resolve(values.receipt), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
	console.log(JSON.stringify(report));
	if (exact !== inputs.length) process.exitCode = 1;
} catch (error) {
	if (!values.apply) await client.query('ROLLBACK');
	throw error;
} finally {
	client.release();
	await pool.end();
}
