import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { proposeExternalDocEg1ProjectionV1, verifyExternalDocEg1ExistingV1 } from './lib/external-doc-eg1-projection-proposal-v1.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const manifest = JSON.parse(readFileSync('docs/reports/semantic-doc-01-embedding-cohort-manifest-v1.json', 'utf8'));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_PROFILE_MISMATCH');
  const rows = (await db.query(`SELECT c.chunk_id,c.page_id::text page_id,c.evidence_revision,c.chunk_checksum,c.text,
    c.qdrant_point_id,c.content_embedding::text vector_literal,p.content_hash page_checksum,p.evidence_revision page_evidence
    FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON p.id=c.page_id
    ORDER BY c.evidence_revision`)).rows;
  const points = [], seen = new Set();
  let offset;
  do {
    const response = await fetch('http://127.0.0.1:6333/collections/external_programming_docs_768/points/scroll', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ limit: 64, with_payload: true, with_vector: true, ...(offset == null ? {} : { offset }) }),
    });
    if (!response.ok) throw Error(`QDRANT_READ_${response.status}`);
    const page = (await response.json()).result;
    if (!Array.isArray(page?.points)) throw Error('QDRANT_SCROLL_INVALID');
    points.push(...page.points);
    offset = page.next_page_offset;
    if (offset != null && seen.has(JSON.stringify(offset))) throw Error('QDRANT_CURSOR_REPEATED');
    if (offset != null) seen.add(JSON.stringify(offset));
  } while (offset != null);
  const verifiedIds = verifyExternalDocEg1ExistingV1(rows, points, manifest);
  const proposal = proposeExternalDocEg1ProjectionV1(rows, manifest, verifiedIds);
  await db.query('ROLLBACK');
  writeFileSync(output, JSON.stringify({ ...proposal, identity, independentlyVerifiedExisting: verifiedIds.length,
    limitations: ['No write authorization or projection execution is implied.',
      'PostgreSQL and Qdrant reads are not atomic.'] }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ output, embedded: proposal.embeddedCount, missing: proposal.missingCount,
    inserts: proposal.proposedInsertCount, existing: proposal.existingCount, canary: proposal.canary.length }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
