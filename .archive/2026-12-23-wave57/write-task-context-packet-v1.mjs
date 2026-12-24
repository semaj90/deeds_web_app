#!/usr/bin/env node
/**
 * Writes task context packets into ace_context_packets (upsert on task_id + context_hash).
 *
 *   node scripts/atlas/write-task-context-packet-v1.mjs <task_id>|--declared [--recommend] [--rehearse|--apply]
 *
 * Default is a dry run: builds packets, writes nothing. --rehearse upserts twice, then ROLLBACK.
 * --apply commits and saves a receipt with the pre-image. --declared = every open task whose wfu comment
 * declares params, reads or writes. --recommend asks the DSPy recommendation signature (llama-server :8090).
 * Packets and recommendations are proposals: not an admitted ContextManifest, tuples unreviewed.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildTaskContextPacket, loadTask, readExcerpts, taskKeywords } from './build-task-context-packet-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_EXTRACTOR_TUPLES = 64;

/** Tasks that carry something to stitch: an open task declaring params, reads or writes. */
export function declaredTaskIds(workboard) {
  return workboard.taskInventory
    .filter((t) => t.state === 'OPEN' && t.stableKey &&
      (Object.keys(t.declared?.params ?? {}).length || t.declared?.reads?.length || t.declared?.writes?.length))
    .map((t) => t.stableKey);
}

/** Extractor-derived rows for the task's files. No source revision, so never marked reviewed. */
export async function extractorTuples(client, paths) {
  const refs = [...new Set(paths.flatMap((p) => [p, p.toLowerCase()]))];
  if (!refs.length) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT ON (source_ref, predicate, object_id) source_ref, predicate, object_id, confidence
       FROM feature_ontology_tuples WHERE source_ref = ANY($1) AND valid_to IS NULL
      ORDER BY source_ref, predicate, object_id, confidence DESC LIMIT $2`,
    [refs, MAX_EXTRACTOR_TUPLES],
  );
  return rows.map((r) => ({
    subject: r.source_ref, predicate: r.predicate, object: r.object_id,
    reviewed: false, basis: 'feature_ontology_tuples', confidence: r.confidence,
  }));
}

export function recommend(request) {
  const run = spawnSync('py', ['-3.13', path.join(ROOT, 'python/parent_atlas_dspy_repair.py'), '--recommend-once'],
    { input: JSON.stringify(request), encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
  if (run.status !== 0) {
    const reason = (run.stderr || run.error?.message || 'UNKNOWN').trim().split('\n').pop();
    return { error: reason.slice(0, 300) };
  }
  return { output: JSON.parse(run.stdout.trim().split('\n').pop()) };
}

export function toRow(packet, recommendation) {
  const context = {
    schema: packet.schema, canonicalAuthority: false, sourceRef: packet.sourceRef,
    reads: packet.reads, writes: packet.writes, excerpts: packet.excerpts,
    recommendRequestChecksum: packet.recommendRequest?.contextManifestChecksum ?? null,
  };
  if (recommendation) context.recommendation = recommendation;
  return [packet.taskId, packet.taskRevision, packet.contextChecksum, packet.dspyRequest?.query ?? packet.recommendRequest?.query ?? '',
    JSON.stringify(context), JSON.stringify(packet.params), packet.keywords, JSON.stringify(packet.tuples)];
}

// A stored recommendation stays current only while the request it answered is unchanged; after that it is kept as
// staleRecommendation, never dropped.
export const UPSERT = `
INSERT INTO ace_context_packets AS a (task_id, task_revision, context_hash, query, context_json, fields, keywords, tuples, model)
VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::text[], $8::jsonb, 'none')
ON CONFLICT (task_id, context_hash) WHERE task_id IS NOT NULL DO UPDATE SET
  task_revision = EXCLUDED.task_revision, query = EXCLUDED.query, fields = EXCLUDED.fields,
  keywords = EXCLUDED.keywords, tuples = EXCLUDED.tuples,
  context_json = CASE
    WHEN a.context_json->>'recommendRequestChecksum' = EXCLUDED.context_json->>'recommendRequestChecksum'
      THEN a.context_json || EXCLUDED.context_json
    ELSE (a.context_json - 'recommendation') || EXCLUDED.context_json
      || CASE WHEN a.context_json ? 'recommendation'
              THEN jsonb_build_object('staleRecommendation', a.context_json->'recommendation') ELSE '{}'::jsonb END
  END
RETURNING id, (xmax = 0) AS inserted`;

async function main(args) {
  const rehearse = args.includes('--rehearse');
  const apply = args.includes('--apply') && !rehearse;
  const taskArg = args.find((a) => !a.startsWith('--'));
  if (!taskArg && !args.includes('--declared')) throw new Error('usage: <task_id>|--declared [--recommend] [--rehearse|--apply]');
  const workboard = JSON.parse(readFileSync(path.join(ROOT, 'docs/reports/openspec-workboard-v1.json')));
  const ids = taskArg ? [taskArg] : declaredTaskIds(workboard);

  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1 });
  const client = await pool.connect();
  const report = { mode: apply ? 'apply' : rehearse ? 'rehearse' : 'dry-run', tasks: ids.length, packets: [], skipped: [] };
  const rows = [];
  try {
    for (const id of ids) {
      try {
        const loaded = loadTask(ROOT, workboard, id);
        const declared = loaded.task.declared ?? {};
        const extraTuples = await extractorTuples(client, [...(declared.reads ?? []), ...(declared.writes ?? [])]);
        const files = [...(declared.reads ?? []), ...(declared.writes ?? [])];
        const { excerpts, omitted } = readExcerpts(ROOT, files,
          taskKeywords({ text: loaded.task.text, params: declared.params ?? {}, paths: files }));
        const packet = buildTaskContextPacket({ ...loaded, extraTuples, excerpts });
        const summary = {
          taskId: id, contextHash: packet.contextChecksum, fields: Object.keys(packet.params).length,
          keywords: packet.keywords.length, tuples: packet.tuples.length, extractorTuples: extraTuples.length,
          excerpts: excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine}`), excerptsOmitted: omitted,
        };
        let recommendation;
        if (args.includes('--recommend')) {
          if (!packet.recommendRequest) summary.recommendation = { omitted: packet.recommendRequestOmitted };
          else {
            const result = recommend(packet.recommendRequest);
            recommendation = result.output;
            summary.recommendation = result.output ?? { error: result.error };
          }
        }
        report.packets.push(summary);
        rows.push(toRow(packet, recommendation));
      } catch (error) {
        report.skipped.push({ taskId: id, reason: String(error.message).slice(0, 200) });
      }
    }

    if ((rehearse || apply) && rows.length) {
      const preImage = (await client.query('SELECT * FROM ace_context_packets WHERE task_id = ANY($1)', [rows.map((r) => r[0])])).rows;
      await client.query('BEGIN');
      try {
        const count = async () => Number((await client.query('SELECT count(*) FROM ace_context_packets')).rows[0].count);
        const before = await count();
        const written = [];
        for (const row of rows) written.push((await client.query(UPSERT, row)).rows[0]);
        const afterFirst = await count();
        for (const row of rows) await client.query(UPSERT, row);
        const afterSecond = await count();
        report.write = { before, afterFirst, inserted: written.filter((w) => w.inserted).length, idempotent: afterFirst === afterSecond };
        if (!report.write.idempotent) throw new Error('UPSERT_NOT_IDEMPOTENT');
        await client.query(apply ? 'COMMIT' : 'ROLLBACK');
        report.write.committed = apply;
        if (apply) {
          const dir = path.join(ROOT, '.tmp/atlas');
          mkdirSync(dir, { recursive: true });
          const receipt = path.join(dir, `task-context-packets-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
          writeFileSync(receipt, JSON.stringify({ report, written, preImage }, null, 2), { flag: 'wx' });
          report.receipt = path.relative(ROOT, receipt).replace(/\\/g, '/');
        }
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.skipped.length) process.exitCode = 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
