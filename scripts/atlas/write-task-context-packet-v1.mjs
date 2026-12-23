#!/usr/bin/env node
/**
 * Writes task context packets into ace_context_packets (upsert on task_id + context_hash).
 *
 *   node scripts/atlas/write-task-context-packet-v1.mjs <task_id>|--declared [--recommend] [--rehearse|--apply]
 *     [--mentioned=<proposals.jsonl>]  for tasks that declare no files; with --declared it also adds those tasks.
 *
 * Default is a dry run: builds packets, writes nothing. --rehearse upserts twice, then ROLLBACK.
 * --apply commits and saves a receipt with the pre-image. --declared = every open task whose wfu comment
 * declares params, reads or writes. --from=<report.json> stores recommendations already reviewed in an earlier run
 * (only if the request is unchanged; --withhold=<id,..> stores those packets without one). --recommend asks the DSPy recommendation signature (llama-server :8090).
 * Packets and recommendations are proposals: not an admitted ContextManifest, tuples unreviewed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildTaskContextPacket, loadTask, mentionedReads, readExcerpts, readProposals, taskKeywords, verifyExcerpts, EXCERPT_RECIPE_REVISION } from './build-task-context-packet-v1.mjs';
import { sha256 } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_EXTRACTOR_TUPLES = 64;
export const PROMPT_TOKEN_BUDGET = 4096;
const LLAMA = process.env.LLAMA_SERVER_URL ?? 'http://127.0.0.1:8090';

/** Tasks that carry something to stitch: an open task declaring params, reads or writes. */
export function declaredTaskIds(workboard) {
  return workboard.taskInventory
    .filter((t) => t.state === 'OPEN' && t.stableKey &&
      (Object.keys(t.declared?.params ?? {}).length || t.declared?.reads?.length || t.declared?.writes?.length))
    .map((t) => t.stableKey);
}

/** Open tasks that get files only from the proposals. */
export function mentionedTaskIds(root, workboard, proposals) {
  const files = new Map();
  const load = (p) => files.get(p) ?? files.set(p, readFileSync(path.resolve(root, p), 'utf8').split(/\r?\n/)).get(p);
  const sources = new Set(proposals.map((p) => p.source));
  return workboard.taskInventory
    .filter((t) => t.state === 'OPEN' && t.stableKey && sources.has(t.source) && mentionedReads(proposals, t, load(t.source)).length)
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

/** A declared name that is not a file but is a public table: live column list and counts, never row contents. */
export async function tableEvidence(client, names) {
  const out = [];
  for (const name of names.filter((n) => /^[a-z_][a-z0-9_]{2,62}$/.test(n))) {
    const { rows: columns } = await client.query(
      `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position`, [name]);
    if (!columns.length) continue;
    const lines = [`table public.${name} (live database catalog)`, ...columns.map((c) => `column ${c.column_name} ${c.data_type}`)];
    // name passed the identifier pattern above and exists in the catalog
    lines.push(`row count ${(await client.query(`SELECT count(*)::int n FROM public."${name}"`)).rows[0].n}`);
    if (columns.some((c) => c.column_name === 'event_type')) {
      const { rows } = await client.query(`SELECT event_type, count(*)::int n FROM public."${name}" GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`);
      lines.push(...rows.map((r) => `event_type ${r.event_type}: ${r.n}`));
    }
    const text = lines.join('\n');
    const digest = sha256(text);
    out.push({
      path: `postgres:public.${name}`, sourceRef: `postgres:public.${name}`, declaredPath: name, sha256: digest,
      sourceRevision: digest, workspaceRevision: null, startLine: 1, endLine: lines.length, startByte: null, endByte: null,
      excerptSha256: digest, redactions: 0, section: 'live-catalog', qualification: 'LIVE_CATALOG_SNAPSHOT',
      recipeRevision: EXCERPT_RECIPE_REVISION, tokens: null, text,
    });
  }
  return out;
}

async function llama(route, body) {
  const response = await fetch(`${LLAMA}${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`LLAMA_${response.status}`);
  return response.json();
}

export const countTokens = async (content) => (await llama('/tokenize', { content, add_special: true })).tokens.length;

let renderer;
/** One Python process renders every prompt; replies come back one line each, in request order. */
function startRenderer() {
  const child = spawn('py', ['-3.13', path.join(ROOT, 'python/atlas_render_serve_v1.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const state = { child, waiting: [], stderr: '' };
  const fail = () => {
    if (renderer === state) renderer = undefined;
    for (const w of state.waiting.splice(0)) w.reject(new Error(`RENDER_FAILED:${state.stderr.trim().split('\n').pop()}`));
  };
  child.stderr.on('data', (chunk) => { state.stderr = (state.stderr + chunk).slice(-2000); });
  child.on('error', fail);
  child.on('close', fail);
  child.stdin.on('error', fail);
  createInterface({ input: child.stdout }).on('line', (line) => state.waiting.shift()?.resolve(line));
  return state;
}

export function closeRenderer() {
  renderer?.child.stdin.end();
  renderer = undefined;
}

export async function renderMessages(request, timeoutMs = 60_000) {
  const state = (renderer ??= startRenderer());
  let timer;
  const line = await new Promise((resolve, reject) => {
    state.waiting.push({ resolve, reject });
    // a late reply would be matched to the next request, so a timeout ends this process
    timer = setTimeout(() => { state.child.kill(); reject(new Error('RENDER_TIMEOUT')); closeRenderer(); }, timeoutMs);
    state.child.stdin.write(`${JSON.stringify(request)}\n`);
  }).finally(() => clearTimeout(timer));
  const reply = JSON.parse(line);
  if (reply.error) throw new Error(`RENDER_FAILED:${reply.error}`);
  return reply.messages;
}

/** Tokens of the prompt the DSPy adapter really sends, counted by the serving model. */
export async function promptTokens(request) {
  const messages = await renderMessages(request);
  return countTokens((await llama('/apply-template', { messages })).prompt);
}

/** Shrinks the excerpt budget until the rendered prompt fits. Unmeasured is reported as null, never assumed. */
export async function fitPacket(build, measure, limit = PROMPT_TOKEN_BUDGET) {
  for (const total of [12000, 9000, 7000, 5000, 3500, 2000, 800, 0]) {
    const built = build(total);
    if (!built.packet.recommendRequest) return { ...built, promptTokens: null, tokenStatus: 'NO_REQUEST' };
    let tokens;
    try { tokens = await measure(built.packet.recommendRequest); }
    catch (error) { return { ...built, promptTokens: null, tokenStatus: `UNMEASURED:${String(error.message).slice(0, 120)}` }; }
    if (tokens <= limit) return { ...built, promptTokens: tokens, tokenStatus: 'WITHIN_BUDGET' };
    if (total === 0) return { ...built, promptTokens: tokens, tokenStatus: 'OVER_BUDGET' };
  }
}

/** A reviewed recommendation is reused only for the exact request it answered; otherwise the row is not written. */
export function reviewedRecommendation(report, taskId, requestChecksum) {
  const found = report.packets.find((p) => p.taskId === taskId)?.recommendation;
  if (!found?.recommendation) throw new Error('NO_REVIEWED_RECOMMENDATION');
  if (found.contextManifestChecksum !== requestChecksum) throw new Error('REQUEST_CHANGED_SINCE_REVIEW');
  return found;
}

/**
 * File names and multi-digit numbers an answer states that nothing sent to the model contains. A hit means look
 * harder; no hit does not prove the answer is true.
 */
export function unsupportedClaims(output, request) {
  const evidence = JSON.stringify([request.taskContext, request.excerpts, request.allowedEvidenceRefs, request.allowedTargetCandidateIds]).toLowerCase();
  const said = `${output.recommendation} ${output.nextValidationStep}`.toLowerCase();
  const claims = said.match(/\b[\w-]+(?:\.[\w-]+)*\.(?:tsx?|mjs|cjs|py|jsonl?|md|sql)\b|\b\d{2,}\b/g) ?? [];
  return [...new Set(claims)].filter((claim) => !evidence.includes(claim));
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
    ...(packet.mentionedReads ? { readsBasis: packet.readsBasis, mentionedReads: packet.mentionedReads } : {}),
    evidenceStatus: packet.excerpts.length ? 'EXCERPTS_VERIFIED_UNADMITTED_WORKSPACE' : 'ABSTAIN_NO_EVIDENCE',
    promptTokens: packet.promptTokens ?? null,
    recommendRequestChecksum: packet.recommendRequest?.contextManifestChecksum ?? null,
  };
  if (recommendation) context.recommendation = recommendation;
  return [packet.taskId, packet.taskRevision, packet.contextChecksum, packet.dspyRequest?.query ?? packet.recommendRequest?.query ?? '',
    JSON.stringify(context), JSON.stringify(packet.params), packet.keywords, JSON.stringify(packet.tuples)];
}

// A recommendation stays current only while the request it answered is unchanged. Every replaced one is appended to
// recommendationHistory (seeded from the older single staleRecommendation slot), so none is dropped.
const SAME = `a.context_json->>'recommendRequestChecksum' IS NOT DISTINCT FROM EXCLUDED.context_json->>'recommendRequestChecksum'`;
const HISTORY = `(COALESCE(a.context_json->'recommendationHistory',
      CASE WHEN a.context_json ? 'staleRecommendation' THEN jsonb_build_array(a.context_json->'staleRecommendation') ELSE '[]'::jsonb END)
    || CASE WHEN a.context_json ? 'recommendation' AND (NOT (${SAME}) OR
         (EXCLUDED.context_json ? 'recommendation' AND EXCLUDED.context_json->'recommendation' IS DISTINCT FROM a.context_json->'recommendation'))
       THEN jsonb_build_array(a.context_json->'recommendation') ELSE '[]'::jsonb END)`;
export const UPSERT = `
INSERT INTO ace_context_packets AS a (task_id, task_revision, context_hash, query, context_json, fields, keywords, tuples, model)
VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::text[], $8::jsonb, 'none')
ON CONFLICT (task_id, context_hash) WHERE task_id IS NOT NULL DO UPDATE SET
  task_revision = EXCLUDED.task_revision, query = EXCLUDED.query, fields = EXCLUDED.fields,
  keywords = EXCLUDED.keywords, tuples = EXCLUDED.tuples,
  context_json = CASE WHEN ${SAME} THEN a.context_json ELSE a.context_json - 'recommendation' END
    || EXCLUDED.context_json || jsonb_build_object('recommendationHistory', ${HISTORY})
RETURNING id, (xmax = 0) AS inserted`;

async function main(args) {
  const rehearse = args.includes('--rehearse');
  const apply = args.includes('--apply') && !rehearse;
  const taskArg = args.find((a) => !a.startsWith('--'));
  if (!taskArg && !args.includes('--declared')) throw new Error('usage: <task_id>|--declared [--recommend] [--rehearse|--apply]');
  const value = (flag) => args.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);
  const reviewed = value('--from') ? JSON.parse(readFileSync(path.resolve(ROOT, value('--from')))) : null;
  // --substitute=<declared path>=<newer path>: read the newer report in place of the declared one.
  const substitutes = Object.fromEntries(args.filter((a) => a.startsWith('--substitute=')).map((a) => a.slice('--substitute='.length).split('=')));
  const withheld = new Set((value('--withhold') ?? '').split(',').filter(Boolean));
  if (reviewed && args.includes('--recommend')) throw new Error('USE_EITHER_FROM_OR_RECOMMEND');
  const workboard = JSON.parse(readFileSync(path.join(ROOT, 'docs/reports/openspec-workboard-v1.json')));
  const proposals = value('--mentioned') ? readProposals(path.resolve(ROOT, value('--mentioned'))) : [];
  const ids = taskArg ? [taskArg] : [...new Set([...declaredTaskIds(workboard), ...mentionedTaskIds(ROOT, workboard, proposals)])];
  const started = Date.now();

  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1 });
  const client = await pool.connect();
  const report = { mode: apply ? 'apply' : rehearse ? 'rehearse' : 'dry-run', tasks: ids.length, packets: [], skipped: [] };
  const rows = [];
  try {
    for (const id of ids) {
      try {
        const loaded = loadTask(ROOT, workboard, id);
        const declared = loaded.task.declared ?? {};
        const mentioned = mentionedReads(proposals, loaded.task, loaded.lines);
        const files = [...(declared.reads ?? []), ...(declared.writes ?? []), ...mentioned];
        const extraTuples = await extractorTuples(client, files);
        const keywords = taskKeywords({ text: loaded.task.text, params: declared.params ?? {}, paths: files });
        const recordKey = `${id.split('#')[0]}:${loaded.task.line}`;
        const tables = await tableEvidence(client, readExcerpts(ROOT, files, keywords, { total: 0, substitutes }).omitted
          .filter((o) => o.reason === 'NOT_FOUND').map((o) => o.path));
        const reserved = tables.reduce((sum, t) => sum + t.text.length, 0);
        const { packet, excerpts, omitted, promptTokens: measured, tokenStatus } = await fitPacket((total) => {
          const read = readExcerpts(ROOT, files, keywords, { total: Math.max(0, total - reserved), recordKey, substitutes, taskKey: id });
          const all = [...(total ? tables : []), ...read.excerpts].slice(0, 8);
          return { packet: buildTaskContextPacket({ ...loaded, extraTuples, excerpts: all, mentioned }), excerpts: all,
            omitted: read.omitted.filter((o) => !tables.some((t) => t.declaredPath === o.path)) };
        }, promptTokens);
        const stale = verifyExcerpts(ROOT, excerpts);
        if (stale.length) throw new Error(`EXCERPT_CHANGED_DURING_BUILD:${stale[0].path}`);
        if (measured !== null) {
          for (const [i, e] of excerpts.entries()) packet.excerpts[i].tokens = await countTokens(e.text);
          packet.promptTokens = measured;
        }
        const summary = {
          taskId: id, contextHash: packet.contextChecksum, fields: Object.keys(packet.params).length,
          keywords: packet.keywords.length, tuples: packet.tuples.length, extractorTuples: extraTuples.length,
          readsBasis: packet.readsBasis ?? 'DECLARED_WFU',
          excerpts: packet.excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine} ${e.qualification}${e.redactions ? ` redacted=${e.redactions}` : ''}`),
          excerptsOmitted: omitted, promptTokens: measured, tokenStatus,
        };
        let recommendation;
        if (args.includes('--recommend')) {
          if (!packet.recommendRequest) summary.recommendation = { omitted: packet.recommendRequestOmitted };
          else if (!excerpts.length) summary.recommendation = { omitted: 'ABSTAIN_NO_EVIDENCE' };
          else if (tokenStatus !== 'WITHIN_BUDGET') summary.recommendation = { omitted: tokenStatus };
          else {
            const result = recommend(packet.recommendRequest);
            recommendation = result.output;
            summary.recommendation = result.output ?? { error: result.error };
            if (result.output) summary.unsupportedClaims = unsupportedClaims(result.output, packet.recommendRequest);
          }
        }
        if (reviewed) {
          if (withheld.has(id)) summary.recommendation = { omitted: 'WITHHELD_AFTER_REVIEW' };
          else {
            recommendation = reviewedRecommendation(reviewed, id, packet.recommendRequest?.contextManifestChecksum);
            summary.recommendation = { reusedFromReview: true };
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
    closeRenderer();
    client.release();
    await pool.end();
  }
  report.elapsedMs = Date.now() - started;
  console.log(JSON.stringify(report, null, 2));
  if (report.skipped.length) process.exitCode = 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
