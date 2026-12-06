#!/usr/bin/env node
/**
 * Requalify and optionally persist the 4 workboard contextual proposals
 * through the canonical contextual-proposals-v1.ts mapper.
 *
 * Usage:
 *   npx tsx scripts/atlas/persist-workboard-contextual-proposals-v1.mts
 *   npx tsx scripts/atlas/persist-workboard-contextual-proposals-v1.mts --apply
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { readOpenSpecBoardSnapshot } from '../../sveltekit-frontend/src/lib/server/atlas/openspec-board/report-reader.js';
import { resolveWorkboardSourceRevisionsV1 } from '../../sveltekit-frontend/src/lib/server/atlas/openspec-board/workboard-source-revision-resolver-v1.js';
import {
  buildProposalsFromWorkboardTasksV1,
  persistContextualProposalsV1,
  withTaskDocumentFallbackV1,
  type ContextualProposalRowV1,
} from '../../sveltekit-frontend/src/lib/server/ai/contextual-proposals-v1.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const APPLY = process.argv.includes('--apply');

function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(REPO_ROOT, 'sveltekit-frontend', '.env');
  if (!existsSync(envPath)) {
    throw new Error('DATABASE_URL not set and sveltekit-frontend/.env not found');
  }
  const line = readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('DATABASE_URL='));
  if (!line) throw new Error('DATABASE_URL not found in sveltekit-frontend/.env');
  return line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
}

async function main(): Promise<void> {
  const snapshot = await readOpenSpecBoardSnapshot();
  const readyTasks = snapshot.tasks
    .filter((t) => t.state === 'ACTIONABLE')
    .slice(0, 10)
    .map((t) => ({
      stableKey: String((t.raw as Record<string, unknown>).stableKey ?? t.id),
      changeId: t.changeId,
      title: t.title,
      blockerKey: t.blockerKey,
      fileRefs: t.fileRefs,
    }));

  const grounded = withTaskDocumentFallbackV1(readyTasks);
  const resolved = await resolveWorkboardSourceRevisionsV1(
    grounded.flatMap((t) => t.fileRefs ?? []),
    [REPO_ROOT, path.join(REPO_ROOT, 'sveltekit-frontend')]
  );
  const built = buildProposalsFromWorkboardTasksV1(grounded, {
    sourceRevisionFor: (ref) => resolved.revisions.get(ref) ?? null,
  });

  if (!APPLY) {
    console.log(
      JSON.stringify(
        {
          mode: 'DRY_RUN',
          count: built.proposals.length,
          dropped: built.dropped.length,
          proposals: built.proposals.map((p) => ({
            proposalId: p.proposalId,
            taskId: p.taskId,
            qualification: p.qualification,
            status: p.status,
            executionAllowed: p.executionAllowed,
            confidence: p.confidence,
            workspaceRevision: p.workspaceRevision,
            sourceRevision: p.sourceRevision,
            evidenceDigest: p.evidenceDigest,
          })),
        },
        null,
        2
      )
    );
    return;
  }

  const client = new Client({ connectionString: loadDatabaseUrl() });
  await client.connect();
  try {
    const writeResult = await persistContextualProposalsV1(built.proposals, {
      async insertRows(rows: readonly ContextualProposalRowV1[]) {
        await client.query('BEGIN');
        try {
          for (const r of rows) {
            await client.query(
              `INSERT INTO contextual_proposals (
                proposal_id, task_id, candidate_id, action_id, title, rationale,
                rank, relative_score_share, confidence, workspace_revision, source_revision,
                evidence_refs, required_tools, prerequisites, status, execution_allowed,
                qualification, context_manifest_checksum, ranker_revision,
                thread_id, turn_id, run_id, evidence_digest, receipt_ref
              ) VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10, $11,
                $12::jsonb, $13::jsonb, $14::jsonb, $15, $16,
                $17, $18, $19,
                $20, $21, $22, $23, $24
              )`,
              [
                r.proposal_id,
                r.task_id,
                r.candidate_id,
                r.action_id,
                r.title,
                r.rationale,
                r.rank,
                r.relative_score_share === null ? null : r.relative_score_share.toFixed(4),
                null,
                r.workspace_revision,
                r.source_revision,
                JSON.stringify(r.evidence_refs),
                JSON.stringify(r.required_tools),
                JSON.stringify(r.prerequisites),
                'PROPOSAL_ONLY',
                false,
                r.qualification,
                r.context_manifest_checksum,
                r.ranker_revision,
                r.thread_id,
                r.turn_id,
                r.run_id,
                r.evidence_digest,
                r.receipt_ref,
              ]
            );
          }
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      },
    });

    const readback = await client.query(
      `SELECT proposal_id, task_id, qualification, status, execution_allowed, confidence, evidence_digest
       FROM contextual_proposals
       WHERE proposal_id = ANY($1::text[])
       ORDER BY rank ASC`,
      [writeResult.proposalIds]
    );

    console.log(
      JSON.stringify(
        {
          mode: 'APPLIED',
          written: writeResult.written,
          readbackCount: readback.rowCount,
          rows: readback.rows,
        },
        null,
        2
      )
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('persist-workboard-contextual-proposals-v1 failed:', err);
  process.exit(1);
});
