#!/usr/bin/env node
// READ-ONLY dry run: re-extract each JSON/Markdown file revision in atlas_ast_nodes with the current
// extractor, match rows by the writer's own tree_node_id, and list the byte spans that differ.
// Writes only a manifest and summary under .tmp/atlas/. No database writes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { extractSymbolsForFile, toAstNodeInputs } from './graphify-symbol-extractor-v1.mts';
import { writeAtlasAstNodes } from './lib/atlas-ast-nodes-writer.mjs';
import { fromHistory } from './lib/symbol-byte-span-guard-v1.mjs';

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const PARSERS: Record<string, 'json' | 'markdown'> = { 'json-symbol-extractor': 'json', 'markdown-symbol-extractor': 'markdown' };
const OUT = path.join(REPO_ROOT, '.tmp/atlas/ast-offset-repair-dryrun-v1');

const dbEnv = loadRepoEnv(process.env);
const client = new pg.Client({ connectionString: resolveDatabaseUrl(dbEnv) });
await client.connect();
await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
const { rows } = await client.query(
  `SELECT tree_node_id, relative_path, source_content_hash, parser_name, start_byte::int AS s, end_byte::int AS e
     FROM atlas_ast_nodes WHERE parser_name = ANY($1) AND start_byte IS NOT NULL`, [Object.keys(PARSERS)]);
await client.query('ROLLBACK');
await client.end();

const files = new Map<string, any[]>();
for (const row of rows) {
  const key = `${row.parser_name}\0${row.relative_path}\0${row.source_content_hash.replace(/^sha256:/, '')}`;
  (files.get(key) ?? files.set(key, []).get(key)!).push(row);
}
// relative_path is lowercased in the table; recover the on-disk spelling from git and the worktree.
const { execFileSync } = await import('node:child_process');
const spelled = new Map<string, string>();
for (const line of execFileSync('git', ['-C', REPO_ROOT, 'rev-list', '--all', '--objects'], { maxBuffer: 1 << 30 }).toString().split('\n')) {
  const p = line.slice(41);
  if (p) spelled.set(p.toLowerCase(), p);
}
const history = new Map();
function load(rel: string, hash: string): Buffer | null {
  const paths = [rel, `sveltekit-frontend/${rel}`].map((p) => spelled.get(p) ?? p);
  for (const p of paths) {
    try { const b = fs.readFileSync(path.join(REPO_ROOT, p)); if (sha(b) === hash) return b; } catch { /* next */ }
  }
  return fromHistory(REPO_ROOT, paths, hash, history);
}

fs.mkdirSync(OUT, { recursive: true });
const manifest = fs.openSync(path.join(OUT, 'manifest.jsonl'), 'w');
const digest = crypto.createHash('sha256');
const totals: Record<string, Record<string, number>> = {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-offset-'));
let done = 0;
const reasons: Record<string, number> = {};
for (const [key, group] of files) {
  const [parser, rel, hash] = key.split('\0');
  const kind = PARSERS[parser];
  const t = (totals[parser] ??= {});
  const count = (status: string, n = 1) => { t[status] = (t[status] ?? 0) + n; };
  if (++done % 1000 === 0) console.error(`${done}/${files.size}`);
  const bytes = load(rel, hash);
  if (!bytes) { count('SOURCE_BYTES_NOT_FOUND', group.length); continue; }
  const file = path.join(tmp, `source${path.extname(rel)}`);
  fs.writeFileSync(file, bytes);
  const found = new Map<string, { s: number; e: number }>();
  // The extractor saw the original path casing; tree_node_id lowercases it, so either spelling matches.
  const sourceRef = spelled.get(rel) ?? spelled.get(`sveltekit-frontend/${rel}`)?.slice('sveltekit-frontend/'.length) ?? rel;
  try {
    const extraction = await extractSymbolsForFile(file, sourceRef, kind);
    await writeAtlasAstNodes({
      query: async (sql: string, params: any[]) => {
        if (/atlas_repository_identity/.test(sql)) return { rows: [{ repository_id: '11111111-1111-4111-8111-111111111111' }] };
        if (!found.has(params[0])) found.set(params[0], { s: params[8], e: params[9] });
        return { rows: [], rowCount: 0 };
      },
    } as any, { sourceRef, parserLanguage: kind, parserName: parser, parserVersion: 'dry-run', sourceRevision: `sha256:${hash}`,
      workspaceId: 'dry-run', nodes: toAstNodeInputs(extraction.astNodes, extraction.sourceDigest) });
  } catch (error) {
    count('EXTRACT_FAILED', group.length);
    const reason = String((error as Error).message).split(':')[0].slice(0, 80);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    continue;
  }
  const head = kind === 'json' ? /^"/ : /^(#|```|~~~)/;
  for (const row of group) {
    const next = found.get(row.tree_node_id);
    if (!next) { count('NOT_REPRODUCED'); continue; }
    if (next.s === row.s && next.e === row.e) { count('SPAN_UNCHANGED'); continue; }
    count('SPAN_DIFFERS');
    count(head.test(bytes.subarray(next.s, next.s + 4).toString()) ? 'differs_newStartLooksRight' : 'differs_newStartUnclear');
    if (head.test(bytes.subarray(row.s, row.s + 4).toString())) count('differs_oldStartAlsoLooksRight');
    const line = `${JSON.stringify({ tree_node_id: row.tree_node_id, source_content_hash: row.source_content_hash, old: [row.s, row.e], next: [next.s, next.e] })}\n`;
    fs.writeSync(manifest, line);
    digest.update(line);
  }
}
fs.closeSync(manifest);
fs.rmSync(tmp, { recursive: true, force: true });
const summary = { contract: 'atlas.ast-offset-repair-dryrun.v1', writesPerformed: 0, rows: rows.length, fileRevisions: files.size, totals, extractFailureFiles: reasons, manifestSha256: `sha256:${digest.digest('hex')}` };
fs.writeFileSync(path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
process.exit(0);
