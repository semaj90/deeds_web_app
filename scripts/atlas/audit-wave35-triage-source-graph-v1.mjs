import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const raw = readFileSync(dir + '/structural-evidence.json');
const evidence = JSON.parse(raw);
const paths = [...new Set(evidence.observations.map(s => s.path))];
if (!paths.length || paths.length > 8) throw Error('STRUCTURAL_SOURCE_SCOPE_INVALID');
const root = realpathSync('.');
const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw Error('OUTPUT_PATH_REQUIRED');
if (process.argv.filter(arg => arg === '--out').length > 1) throw Error('OUTPUT_PATH_DUPLICATE');
const outputPath = resolve(outIndex >= 0
  ? process.argv[outIndex + 1]
  : '.tmp/review/wave35-triage-source-graph-v2.json');
const reviewRoot = realpathSync('.tmp/review');
const outputRelative = relative(reviewRoot, outputPath);
if (outputRelative.startsWith('..') || isAbsolute(outputRelative)) {
  throw Error('OUTPUT_PATH_OUTSIDE_REVIEW_DIR');
}
const sources = paths.map(p => {
  const absolute = realpathSync(resolve(root,p)), rel = relative(root,absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_ROOT');
  return { path: p, revision: 'sha256:' + sha(readFileSync(absolute)) };
});
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const chunks = (await db.query(`SELECT id::text,chunk_id,source_ref,source_revision,workspace_revision
    FROM public.codebase_chunk_index WHERE source_ref=ANY($1::text[]) ORDER BY id LIMIT 513`, [paths])).rows;
  if (chunks.length > 512) throw Error('SOURCE_CHUNK_LIMIT');
  const current = chunks.filter(c => sources.some(s => s.path === c.source_ref && s.revision === c.source_revision));
  const symbols = (await db.query(`SELECT v.stable_symbol_id,v.symbol_version_id,v.qualified_name,
    v.source_ref,v.source_revision,v.workspace_revision,v.byte_start,v.byte_end,v.declaration_hash
    FROM public.atlas_symbol_versions v JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
    WHERE v.source_ref=ANY($1::text[]) AND r.status='active' ORDER BY v.source_ref,v.byte_start LIMIT 513`, [paths])).rows;
  if (symbols.length > 512) throw Error('SOURCE_SYMBOL_LIMIT');
  const symbolMatches = symbols.filter(v => evidence.observations.some(o => o.path === v.source_ref &&
    o.sourceRevision === v.source_revision && String(o.byteStart) === String(v.byte_start) && String(o.byteEnd) === String(v.byte_end) &&
    (o.spanSha256 === v.declaration_hash || 'sha256:' + o.spanSha256 === v.declaration_hash)));
  const edges = (await db.query(`SELECT h.hyperedge_id,h.packet_key,h.source_revision,h.workspace_revision,
    h.graph_revision,h.lifecycle,h.checksum,m.member_id,m.member_type,m.member_role,m.ordinal
    FROM public.atlas_hyperedge_members m JOIN public.atlas_hyperedges h ON h.hyperedge_id=m.hyperedge_id
    WHERE m.member_type='codebase_chunk_index' AND m.member_id=ANY($1::text[])
    AND m.member_role='SourceChunk' ORDER BY h.hyperedge_id,m.ordinal LIMIT 513`, [current.map(c => c.id)])).rows;
  const report = { schema: 'atlas.wave35.triage-source-graph.v1', structuralEvidenceSha256: sha(raw),
    sources, matchedCurrentChunks: current, historicalChunkCount: chunks.length-current.length,
    exactSymbolMatches: symbolMatches, symbolRowsInspected: symbols.length, edges: edges.slice(0,512),
    truncated: edges.length > 512, graphAdmission: 'UNVERIFIED', taskDependencyProven: false,
    canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
  const bytes = JSON.stringify(report, null, 2) + '\n';
  writeFileSync(outputPath, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ outputPath: relative(root, outputPath), sources: sources.length, currentChunks: current.length, exactSymbols: symbolMatches.length, edges: edges.length, truncated: report.truncated, sha256: sha(bytes) }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
