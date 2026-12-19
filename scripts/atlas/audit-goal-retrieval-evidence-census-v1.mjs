import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { hashGoldenReviewCohortV1, readGoldenReviewJournalV1 } from './lib/golden-review-journal-v1.mjs';
import path from 'node:path';

// Diagnostic only. Query logs and declared human reviews are not admission receipts.
export function summarizeGoalEvidenceV1({ logs, reviewBytes, journal }) {
  const checksum = hashGoldenReviewCohortV1(reviewBytes);
  const rows = reviewBytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const pairs = new Set(rows.flatMap(r => (r.judgments ?? []).map(j => `${r.queryPacketKey}|${j.packetKey}`)));
  const latest = journal ? readGoldenReviewJournalV1(journal, checksum).latest : new Map();
  if ([...latest.keys()].some(key => !pairs.has(key))) throw new Error('REVIEW_PAIR_OUTSIDE_COHORT');
  const distinct = new Set(logs.filter(r => r.queryHash).map(r => r.queryHash));
  const bound = logs.filter(r => r.queryHash && r.representationId && r.modelRevision);
  return { schema: 'atlas.goal-retrieval-evidence-census.v1', mode: 'DIAGNOSTIC_READ_ONLY',
    queryLogRows: logs.length, distinctLoggedQueryHashes: distinct.size,
    representationBoundLogRows: bound.length, reviewCohortChecksum: checksum,
    proposedReviewQueries: rows.length, proposedReviewPairs: pairs.size,
    declaredHumanReviewPairs: latest.size, independentlyAuthenticatedReviews: null,
    requiredRealTraces: 500, requiredVerifiedLabels: 200,
    promotionEligible: false, writesPerformed: false,
    blockers: ['QUERY_TRACE_SOURCE_AUTHORITY_UNPROVEN', 'REVIEWER_AUTHENTICATION_AND_SOURCE_BINDING_REQUIRED'] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const output = process.argv[2];
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('SCRATCH_OUTPUT_REQUIRED');
  const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
  const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), options: '-c default_transaction_read_only=on' });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const mode = (await db.query("SELECT current_setting('transaction_read_only') AS value")).rows[0].value;
    if (mode !== 'on') throw new Error('READ_ONLY_REQUIRED');
    const logs = (await db.query('SELECT query_hash AS "queryHash", representation_id AS "representationId", model_revision AS "modelRevision" FROM rag_query_log')).rows;
    const reviewBytes = readFileSync(path.join(REPO_ROOT, '.tmp/atlas/golden-relevance-review-queue-pooled-v1.ndjson'));
    const journalPath = process.argv.slice(3).find(arg => arg.startsWith('--journal='))?.slice('--journal='.length);
    const journal = journalPath ? readFileSync(path.resolve(REPO_ROOT, journalPath), 'utf8') : undefined;
    const report = summarizeGoalEvidenceV1({ logs, reviewBytes, journal });
    await db.query('ROLLBACK');
    const bytes = JSON.stringify(report, null, 2);
    writeFileSync(output, bytes, { flag: 'wx' });
    console.log(JSON.stringify({ output, sha256: createHash('sha256').update(bytes).digest('hex'), ...report }));
  } finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
}
