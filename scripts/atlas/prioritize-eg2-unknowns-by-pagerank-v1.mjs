#!/usr/bin/env node
/**
 * Read-only PageRank-prioritized EG2 unknown logger & E7 backfill queue builder.
 *
 * Joins `public.atlas_packets` (advisory PageRank/PPR) against `public.codebase_chunk_index`
 * rows missing `semantic_768_eg2_trt_rtx_v1` in `public.codebase_chunk_eg2_embeddings`.
 *
 * - Strictly READ-ONLY (`BEGIN READ ONLY;`, `writesPerformed: false`, `canonicalAuthority: false`).
 * - Never fabricates cosine scores: missing embeddings remain `score: null` / `FEATURES_UNAVAILABLE`.
 * - Keys each missing-embedding candidate with `canonicalErrorJoinKeyV1` (`errkey:...`).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

function canonicalErrorJoinKey(input) {
  const location = String(input.file ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
  const category = String(input.code ?? '').trim().toLowerCase();
  const message = String(input.message ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 800);
  const digest = createHash('sha256')
    .update(JSON.stringify({ location, category, message }), 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `errkey:${digest}`;
}

const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Math.max(1, Math.min(500, Number(limitArg.slice(8)))) : 50;

const sql = [
  'BEGIN READ ONLY;',
  "SET LOCAL statement_timeout='30s';",
  "SELECT coalesce(json_agg(t), '[]') FROM (",
  '  SELECT sub.chunk_id, sub.source_ref, sub.pagerank_score, sub.packet_id, sub.content_hash FROM (',
  '    SELECT DISTINCT ON (c.id)',
  '           c.id::text AS chunk_id,',
  '           c.relative_path AS source_ref,',
  '           coalesce(p.pagerank_score, p.pagerank, 0)::float8 AS pagerank_score,',
  '           p.packet_id::text AS packet_id,',
  '           coalesce(c.content_hash, \'\') AS content_hash',
  '    FROM public.codebase_chunk_index c',
  '    JOIN public.atlas_packets p ON (p.chunk_id = c.id OR p.source_ref = c.relative_path)',
  '    WHERE NOT EXISTS (',
  '      SELECT 1 FROM public.codebase_chunk_eg2_embeddings e',
  `      WHERE e.source_id = c.id AND e.representation_id = '${REPRESENTATION_ID}'`,
  '    )',
  '    ORDER BY c.id, coalesce(p.pagerank_score, p.pagerank, 0) DESC',
  '  ) sub',
  '  ORDER BY sub.pagerank_score DESC, sub.chunk_id ASC',
  `  LIMIT ${limit}`,
  ') t;',
  'ROLLBACK;',
].join('\n');

const raw = execFileSync(
  'docker',
  ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8', timeout: 35_000, maxBuffer: 16 * 1024 * 1024 },
).trim();

const rows = JSON.parse(raw || '[]');
const candidates = rows.map((row, idx) => ({
  priorityRank: idx + 1,
  chunkId: row.chunk_id,
  packetId: row.packet_id,
  sourceRef: row.source_ref,
  contentHash: row.content_hash || null,
  pagerankScore: Number(row.pagerank_score ?? 0),
  cosineScore: null,
  status: 'FEATURES_UNAVAILABLE',
  canonicalErrorKey: canonicalErrorJoinKey({
    file: row.source_ref,
    code: 'EG2_EMBEDDING_MISSING',
    message: `Missing ${REPRESENTATION_ID} embedding for chunk ${row.chunk_id}`,
  }),
}));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outPath = path.join(root, '.tmp', 'atlas', 'eg2-unknown-pagerank-priority-v1.json');
mkdirSync(path.dirname(outPath), { recursive: true });

const report = {
  schema: 'atlas.eg2-unknown-pagerank-priority.v1',
  mode: 'READ_ONLY_DIAGNOSTIC',
  authority: 'PROPOSAL_ONLY',
  canonicalAuthority: false,
  writesPerformed: false,
  representationId: REPRESENTATION_ID,
  limit,
  candidateCount: candidates.length,
  candidates,
};

writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({
  schema: report.schema,
  mode: report.mode,
  authority: report.authority,
  canonicalAuthority: report.canonicalAuthority,
  writesPerformed: report.writesPerformed,
  candidateCount: report.candidateCount,
  topCandidate: candidates[0] ?? null,
  reportPath: outPath,
}, null, 2));
