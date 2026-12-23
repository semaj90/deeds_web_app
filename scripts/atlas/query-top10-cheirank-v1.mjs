#!/usr/bin/env node
/**
 * Search-results style top 10: PG18 full-text candidates, re-ordered with the stored
 * reverse PageRank (CheiRank). Read-only and diagnostic: not a retrieval vote.
 *
 *   node scripts/atlas/query-top10-cheirank-v1.mjs "ace context assembler" [--page=2] [--all] [--json]
 * Code files only unless --all is given.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const PAGE_SIZE = 10;
const CANDIDATE_LIMIT = 100;
const RRF_K = 60;
const runFile = promisify(execFile);

/** Optional bounded diagnostic. The existing alignment owner checks source and registry revisions. */
export async function alignTopResultsV1(results, query, frontend) {
  const aligned = [];
  for (const result of results.slice(0, PAGE_SIZE)) {
    if (!/\.(?:ts|tsx|js|jsx|mjs|mts|svelte)$/.test(result.sourceRef)) {
      aligned.push({ ...result, alignment: { state: 'UNSUPPORTED_LANGUAGE' } });
      continue;
    }
    try {
      const { stdout } = await runFile(process.execPath, [path.join(frontend, 'node_modules/tsx/dist/cli.mjs'),
        'scripts/mcp/symbol-ace-align-v1.mts', JSON.stringify({ file: result.sourceRef, query, maxSymbols: 20 })],
      { cwd: frontend, timeout: 90000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
      const proof = JSON.parse(stdout.slice(stdout.indexOf('{')));
      aligned.push({ ...result, alignment: { state: 'PROPOSAL_ONLY', sourceRevision: proof.sourceRevision,
        parserRevision: proof.parserRevision, grammarRevision: proof.grammarRevision,
        registry: proof.registry, similarity: proof.similarity,
        symbols: (proof.ranking ?? []).map(rank => ({ ...rank, evidence: proof.symbols[rank.ordinal] })) } });
    } catch {
      aligned.push({ ...result, alignment: { state: 'UNAVAILABLE' } });
    }
  }
  return aligned;
}

/** Reciprocal rank fusion of the lexical order and the CheiRank order. A missing score adds nothing. */
export function fuseRankingsV1(candidates, k = RRF_K) {
  const byLexical = [...candidates].sort((a, b) => b.lexical - a.lexical || a.path.localeCompare(b.path));
  const byChei = candidates
    .filter((c) => c.cheirank !== null)
    .sort((a, b) => b.cheirank - a.cheirank || a.path.localeCompare(b.path));
  // Equal scores share a rank, so a tie is never broken by file name inside the score.
  const sharedRanks = (sorted, key) => {
    const ranks = new Map();
    sorted.forEach((c, i) => ranks.set(c.path, i > 0 && sorted[i - 1][key] === c[key] ? ranks.get(sorted[i - 1].path) : i + 1));
    return ranks;
  };
  const lexicalRank = sharedRanks(byLexical, 'lexical');
  const cheiRank = sharedRanks(byChei, 'cheirank');
  return candidates
    .map((c) => {
      const l = lexicalRank.get(c.path);
      const h = cheiRank.get(c.path) ?? null;
      return { ...c, lexicalRank: l, cheirankRank: h, score: 1 / (k + l) + (h === null ? 0 : 1 / (k + h)) };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

const FILES_SQL = `
WITH q AS (SELECT websearch_to_tsquery('english', $1) AS query)
SELECT c.relative_path AS path, max(ts_rank_cd(c.search_vector, q.query))::float8 AS lexical
FROM codebase_chunk_index c, q
WHERE c.search_vector @@ q.query
  AND ($2::boolean OR c.relative_path ~ '\\.(ts|tsx|js|mjs|cjs|mts|svelte|py|go|rs|sql|cc|cpp|h|cu|ps1|sh)$')
GROUP BY c.relative_path
ORDER BY lexical DESC, path
LIMIT ${CANDIDATE_LIMIT}`;

// Packet refs use two namespaces; only the exact ref and the explicit frontend prefix are accepted.
const CHEIRANK_SQL = `
WITH wanted AS (
  SELECT path, path AS ref FROM unnest($1::text[]) AS path
  UNION
  SELECT path, substr(path, length('sveltekit-frontend/') + 1) FROM unnest($1::text[]) AS path
  WHERE path LIKE 'sveltekit-frontend/%'
)
SELECT DISTINCT ON (w.path) w.path, m.metric_value::float8 AS cheirank, m.graph_revision, m.created_at, p.source_ref
FROM wanted w
JOIN atlas_packets p ON p.source_ref = w.ref
JOIN graph_node_metrics m ON m.packet_key = p.packet_key AND m.metric_name = 'cheirank'
ORDER BY w.path, (w.ref = w.path) DESC, m.created_at DESC, m.metric_value DESC`;

const SYMBOLS_SQL = `
SELECT created_from_source_ref AS path, array_agg(DISTINCT canonical_name) AS names
FROM atlas_symbol_registry
WHERE status = 'active' AND created_from_source_ref = ANY($1)
GROUP BY 1`;

const DOCS_SQL = `
WITH q AS (SELECT websearch_to_tsquery('english', $1) AS query)
SELECT p.url, d.section_anchor, ts_rank_cd(d.search_vector, q.query)::float8 AS lexical
FROM atlas_external_doc_chunks d JOIN atlas_external_doc_pages p ON p.id = d.page_id, q
WHERE d.search_vector @@ q.query
ORDER BY lexical DESC, p.url
LIMIT 5`;

async function main() {
  const args = process.argv.slice(2);
  const query = args.filter((a) => !a.startsWith('--')).join(' ').trim();
  const page = Math.max(1, Number(args.find((a) => a.startsWith('--page='))?.slice(7)) || 1);
  if (!query) throw new Error('usage: query-top10-cheirank-v1.mjs "<query>" [--page=N] [--all] [--json]');

  const client = new pg.Client({
    connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
    connectionTimeoutMillis: 5000,
    statement_timeout: 60000,
  });
  await client.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const files = (await client.query(FILES_SQL, [query, args.includes('--all')])).rows;
    const paths = files.map((f) => f.path);
    const ranks = new Map((await client.query(CHEIRANK_SQL, [paths])).rows.map((r) => [r.path, r]));
    const ranked = fuseRankingsV1(files.map((f) => ({ ...f, cheirank: ranks.get(f.path)?.cheirank ?? null })));
    const start = (page - 1) * PAGE_SIZE;
    const shown = ranked.slice(start, start + PAGE_SIZE);
    const symbols = new Map(
      (await client.query(SYMBOLS_SQL, [shown.map((r) => r.path)])).rows.map((r) => [r.path, r.names]),
    );
    const docs = (await client.query(DOCS_SQL, [query])).rows;
    await client.query('ROLLBACK');

    const metric = [...ranks.values()][0];
    const result = {
      schema: 'atlas.query-top10-cheirank.v1',
      query,
      queryChecksum: createHash('sha256').update(query, 'utf8').digest('hex'),
      page,
      pageSize: PAGE_SIZE,
      totalCandidates: ranked.length,
      candidateLimit: CANDIDATE_LIMIT,
      hasNextPage: start + PAGE_SIZE < ranked.length,
      cheirank: {
        covered: ranks.size,
        of: ranked.length,
        graphRevision: metric?.graph_revision ?? null,
        computedAt: metric?.created_at ?? null,
      },
      results: shown.map((r, i) => ({
        rank: start + i + 1,
        sourceRef: r.path,
        score: r.score,
        lexicalRank: r.lexicalRank,
        cheirank: r.cheirank,
        cheirankRank: r.cheirankRank,
        symbols: (symbols.get(r.path) ?? []).slice(0, 8),
      })),
      docs,
      canonicalAuthority: false,
      writesPerformed: false,
    };

    if (args.includes('--align')) {
      const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../sveltekit-frontend');
      result.results = await alignTopResultsV1(result.results, query, frontend);
    }

    if (args.includes('--json')) return console.log(JSON.stringify(result, null, 2));
    console.log(`"${query}"  page ${page}, ${ranked.length} candidate files, CheiRank on ${ranks.size}` +
      (metric ? ` (computed ${new Date(metric.created_at).toISOString().slice(0, 10)})` : ''));
    for (const r of result.results) {
      console.log(`${String(r.rank).padStart(2)}. ${r.sourceRef}`);
      console.log(`    text #${r.lexicalRank}, reverse PageRank ${r.cheirank === null ? 'none' : `${r.cheirank.toFixed(2)} (#${r.cheirankRank})`}` +
        (r.symbols.length ? `; ${r.symbols.slice(0, 4).join(', ')}` : ''));
    }
    console.log('Docs:');
    for (const d of docs) console.log(`  ${d.url}${d.section_anchor ? ` # ${d.section_anchor}` : ''}`);
    if (!docs.length) console.log('  (no matching documentation chunk)');
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
