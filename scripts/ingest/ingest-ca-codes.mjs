#!/usr/bin/env node
/**
 * Ingest California code sections (JSONL from extract-ca-codes-pubinfo.py) into the legal corpus:
 *   library_documents (one per code) -> legal_nodes (one per section) -> legal_chunks (text only).
 * Postgres is truth. Embeddings are NOT computed here: use --publish to queue unembedded chunks on
 * RabbitMQ (legal.chunk.embed); scripts/workers/legal-chunk-embed-worker.mjs embeds them on CPU.
 *
 *   node --env-file=.env scripts/ingest/ingest-ca-codes.mjs --jsonl sections.jsonl [--dry-run]
 *   node --env-file=.env scripts/ingest/ingest-ca-codes.mjs --publish [--limit N]
 *   node --env-file=.env scripts/ingest/ingest-ca-codes.mjs --finalize
 *   node --env-file=.env scripts/ingest/ingest-ca-codes.mjs --restore-document PEN [--apply]
 *
 * --dry-run and --restore-document without --apply only read. Re-runs are idempotent. A section whose text changed is counted and skipped, never deleted/overwritten.
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import amqp from 'amqplib';
import { CODES, chunkSection, classifySection, corpusSourceHash, rejectReason, sectionLabel, sectionPath } from './ca-codes-lib.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };

const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error('DATABASE_URL is required (run with --env-file=.env)'); process.exit(1); }
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@127.0.0.1:5672';
const QUEUE = 'legal.chunk.embed';
const BATCH = 16;
const SOURCE_LABEL = 'leginfo pubinfo bulk feed (downloads.leginfo.legislature.ca.gov)';

const pool = new pg.Pool({ connectionString: DB_URL, max: 4 });

/** Sections of a code whose library_documents row no longer exists, or undefined. */
async function findUnregisteredDocument(code) {
	const { rows } = await pool.query(
		`SELECT n.document_id, count(*)::int AS sections, array_agg(n.tags_json->>'sha256') AS hashes
		 FROM legal_nodes n
		 WHERE n.node_type = 'section' AND n.tags_json->>'law_code' = $1
		   AND NOT EXISTS (SELECT 1 FROM library_documents d WHERE d.id = n.document_id)
		 GROUP BY n.document_id`, [code]);
	if (rows.length > 1) throw new Error(`${code}: sections point at ${rows.length} missing documents; resolve by hand`);
	return rows[0];
}

/** Re-create one missing library_documents row under its original id, from the stored sections. */
async function restoreDocument(code) {
	const meta = CODES[code];
	if (!meta) throw new Error(`unknown code ${code}`);
	const orphan = await findUnregisteredDocument(code);
	if (!orphan) { console.log({ code, restored: 0, reason: 'no sections with a missing document' }); return; }
	const { rows: [row] } = await pool.query(
		`SELECT (SELECT id FROM jurisdictions WHERE code = 'ca') AS jurisdiction_id,
		        (SELECT source_date FROM library_document_versions WHERE document_id = $1 AND is_current LIMIT 1) AS fetched_at,
		        EXISTS (SELECT 1 FROM library_documents WHERE source_kind = 'pubinfo_bulk' AND short_title = $2) AS registered,
		        (SELECT count(*)::int FROM legal_chunks c JOIN legal_nodes n ON n.id = c.legal_node_id
		          WHERE n.document_id = $1 AND c.embedding IS NULL) AS unembedded`, [orphan.document_id, meta.short]);
	if (row.registered) throw new Error(`${code}: another document is already registered as ${meta.short}; resolve by hand`);
	if (!row.jurisdiction_id) throw new Error('ca jurisdiction missing');
	if (orphan.hashes.some((h) => !h)) throw new Error(`${code}: a section has no stored SHA-256`);
	const plan = {
		code, documentId: orphan.document_id, sections: orphan.sections, sourceHash: corpusSourceHash(orphan.hashes),
		processingStatus: row.unembedded === 0 ? 'complete' : 'embedding', fetchedAt: row.fetched_at,
	};
	if (!flag('apply')) { console.log('[dry-run] would insert 1 library_documents row', plan); return; }
	const { rowCount } = await pool.query(
		`INSERT INTO library_documents (id, source_type, corpus_type, jurisdiction_id, title, short_title, citation,
		   official_url, source_hash, mime_type, minio_key, is_official, processing_status, source_confidence,
		   fetched_at, source_kind)
		 VALUES ($1,'state_official',$9,$2,$3,$4,$4,'https://leginfo.legislature.ca.gov/faces/codes.xhtml',
		   $5,'text/plain',$6,true,$7,'high',$8,'pubinfo_bulk')
		 ON CONFLICT (id) DO NOTHING`,
		[plan.documentId, row.jurisdiction_id, meta.title, meta.short, plan.sourceHash,
			`official/leginfo/pubinfo/${code}`, plan.processingStatus, plan.fetchedAt, meta.corpusType ?? 'statute']);
	console.log({ restored: rowCount, ...plan });
}

async function ingest() {
	const file = opt('jsonl');
	if (!file) throw new Error('--jsonl required');
	const dry = flag('dry-run');
	const { rows: [ca] } = await pool.query(`SELECT id FROM jurisdictions WHERE code = 'ca'`);
	if (!ca) throw new Error('ca jurisdiction missing: apply drizzle/manual/legal_corpus_indexes.sql');

	const byCode = new Map();
	const rejected = {};
	const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
	for await (const line of rl) {
		if (!line.trim()) continue;
		const s = JSON.parse(line);
		const reason = rejectReason(s);
		if (reason) { rejected[reason] = (rejected[reason] ?? 0) + 1; continue; }
		(byCode.get(s.law_code) ?? byCode.set(s.law_code, []).get(s.law_code)).push(s);
	}

	console.log('rejected rows', rejected);

	for (const [code, sections] of byCode) {
		const meta = CODES[code];
		const srcHash = corpusSourceHash(sections.map((s) => s.sha256));
		const stat = { code, sections: sections.length, newNodes: 0, unchanged: 0, changedSkipped: 0, chunks: 0 };
		let docId = (await pool.query(
			`SELECT id FROM library_documents WHERE source_kind = 'pubinfo_bulk' AND short_title = $1`, [meta.short])).rows[0]?.id;
		if (!docId) {
			const orphan = await findUnregisteredDocument(code);
			if (orphan) {
				throw new Error(`${code}: ${orphan.sections} sections belong to missing document ${orphan.document_id}. `
					+ `Run --restore-document ${code} first; ingesting now would store every section twice.`);
			}
		}

		const existing = new Map((await pool.query(
			`SELECT node_path, tags_json->>'sha256' AS sha FROM legal_nodes WHERE document_id = $1`, [docId]))
			.rows.map((r) => [r.node_path, r.sha]));

		if (dry) {
			for (const s of sections) stat[classifySection(existing, sectionPath(s), s.sha256)]++;
			console.log('[dry-run]', stat);
			continue;
		}

		let versionId;
		if (!docId) {
			docId = randomUUID(); versionId = randomUUID();
			await pool.query(
				`INSERT INTO library_documents (id, source_type, corpus_type, jurisdiction_id, title, short_title, citation,
				   official_url, source_hash, mime_type, minio_key, is_official, processing_status, source_confidence,
				   fetched_at, source_kind)
				 VALUES ($1,'state_official',$7,$2,$3,$4,$4,'https://leginfo.legislature.ca.gov/faces/codes.xhtml',
				   $5,'text/plain',$6,true,'chunking','high', now(),'pubinfo_bulk')`,
				[docId, ca.id, meta.title, meta.short, srcHash, `official/leginfo/pubinfo/${code}`, meta.corpusType ?? 'statute']);
			await pool.query(
				`INSERT INTO library_document_versions (id, document_id, version_label, source_date, is_current)
				 VALUES ($1,$2,$3, now(), true)`, [versionId, docId, `pubinfo_2025 (${SOURCE_LABEL})`]);
		} else {
			versionId = (await pool.query(
				`SELECT id FROM library_document_versions WHERE document_id = $1 AND is_current LIMIT 1`, [docId])).rows[0]?.id;
		}

		const client = await pool.connect();
		try {
			for (let i = 0; i < sections.length; i += 200) {
				await client.query('BEGIN');
				for (const s of sections.slice(i, i + 200)) {
					const path = sectionPath(s);
					const state = classifySection(existing, path, s.sha256);
					if (state !== 'newNodes') { stat[state]++; continue; }
					const label = sectionLabel(meta.short, s);
					const nodeId = randomUUID();
					const tags = {
						law_code: code, section_num: s.section_num, division: s.division, title: s.title, part: s.part,
						chapter: s.chapter, article: s.article, history: s.history, effective_date: s.effective_date,
						op_statutes: s.op_statutes, op_chapter: s.op_chapter, op_section: s.op_section,
						version_id: s.version_id, source_id: s.source_id, sha256: s.sha256,
					};
					await client.query(
						`INSERT INTO legal_nodes (id, document_id, version_id, node_type, heading, citation_label, node_path,
						   depth, full_text, text_clean, tags_json)
						 VALUES ($1,$2,$3,'section',$4,$5,$6,1,$7,$7,$8)
						 ON CONFLICT (document_id, node_path) DO NOTHING`,
						[nodeId, docId, versionId, sectionLabel(meta.title, s), label, path, s.text, JSON.stringify(tags)]);
					const chunks = chunkSection(label, s.text);
					let off = 0;
					for (let k = 0; k < chunks.length; k++) {
						await client.query(
							`INSERT INTO legal_chunks (id, legal_node_id, chunk_index, chunk_text, token_count, char_start, char_end)
							 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (legal_node_id, chunk_index) DO NOTHING`,
							[randomUUID(), nodeId, k, chunks[k], Math.ceil(chunks[k].length / 4), off, off + chunks[k].length]);
						off += chunks[k].length; stat.chunks++;
					}
					stat.newNodes++;
				}
				await client.query('COMMIT');
			}
		} catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
		await pool.query(`UPDATE library_documents SET processing_status = 'embedding', updated_at = now() WHERE id = $1`, [docId]);
		console.log(stat);
	}
}

async function publish() {
	const limit = Number(opt('limit', '0')) || null;
	const conn = await amqp.connect(RABBITMQ_URL);
	const ch = await conn.createChannel();
	await ch.assertQueue(`${QUEUE}.dlq`, { durable: true });
	await ch.assertQueue(QUEUE, { durable: true, arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': `${QUEUE}.dlq` } });
	const { rows } = await pool.query(
		`SELECT c.id FROM legal_chunks c JOIN legal_nodes n ON n.id = c.legal_node_id
		 JOIN library_documents d ON d.id = n.document_id
		 WHERE c.embedding IS NULL AND d.source_kind = 'pubinfo_bulk' ORDER BY c.id ${limit ? `LIMIT ${limit}` : ''}`);
	let batches = 0;
	for (let i = 0; i < rows.length; i += BATCH) {
		ch.sendToQueue(QUEUE, Buffer.from(JSON.stringify({ chunkIds: rows.slice(i, i + BATCH).map((r) => r.id) })), { persistent: true });
		batches++;
	}
	await ch.close(); await conn.close();
	console.log({ queuedChunks: rows.length, batches, queue: QUEUE });
}

async function finalize() {
	const { rowCount } = await pool.query(
		`UPDATE library_documents d SET processing_status = 'complete', updated_at = now()
		 WHERE d.source_kind = 'pubinfo_bulk' AND NOT EXISTS (
		   SELECT 1 FROM legal_chunks c JOIN legal_nodes n ON n.id = c.legal_node_id
		   WHERE n.document_id = d.id AND c.embedding IS NULL)`);
	console.log({ documentsCompleted: rowCount });
}

try {
	if (flag('publish')) await publish();
	else if (flag('finalize')) await finalize();
	else if (flag('restore-document')) await restoreDocument(opt('restore-document'));
	else await ingest();
} finally { await pool.end(); }
