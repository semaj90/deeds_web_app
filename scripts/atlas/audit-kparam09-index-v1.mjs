#!/usr/bin/env node
/** KPARAM-09 read-only index audit. Session is forced read-only; nothing is created, dropped or migrated. */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { ownerContains, ownerSqlConstant, planNodes, stripTextCast } from './lib/pg-explain-utils-v1.mjs';

// A new directory per evidence pass, so an earlier receipt is not overwritten.
const OUT = process.argv[2] ?? 'docs/reports/kparam09-evidence-closure-2026-12-24';
const BATCHES = [1, 8, 32, 128, 512];
const REPS = 10;
const TABLES = ['kanban_tasks', 'kanban_task_events', 'ace_context_packets', 'atlas_symbol_registry', 'atlas_symbol_versions',
  'atlas_ast_nodes', 'atlas_workspace_source_bindings', 'feature_ontology_tuples', 'atlas_hyperedge_members', 'atlas_hyperedges',
  'atlas_packet_chunk_lineage', 'codebase_chunk_eg2_embeddings', 'atlas_evidence', 'atlas_packets', 'codebase_chunk_index'];
const S = 'sveltekit-frontend/src/lib/server/';

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, options: '-c default_transaction_read_only=on' });
const db = await pool.connect();
await db.query("SET statement_timeout='20s'");
const rows = async (sql, p = []) => (await db.query(sql, p)).rows;

const indexes = await rows(`
  SELECT t.relname AS "table", x.relname AS name, am.amname AS method, i.indisvalid AS valid, i.indisready AS ready,
    i.indisunique AS "unique", i.indisprimary AS "primary", i.indisexclusion AS exclusion, i.indnkeyatts AS "keyCount",
    (SELECT json_agg(pg_get_indexdef(i.indexrelid, g, true) ORDER BY g) FROM generate_series(1, i.indnatts) g) AS columns,
    i.indoption::text AS options, i.indclass::text AS opclasses, i.indcollation::text AS collations,
    pg_get_expr(i.indpred, i.indrelid) AS predicate, pg_get_indexdef(i.indexrelid) AS definition, x.reloptions,
    pg_relation_size(x.oid)::float8 AS bytes, s.idx_scan::float8 AS "idxScan", s.idx_tup_read::float8 AS "idxTupRead", s.idx_tup_fetch::float8 AS "idxTupFetch",
    (SELECT conname FROM pg_constraint c WHERE c.conindid = x.oid LIMIT 1) AS "constraint", i.indisreplident AS "replicaIdentity"
  FROM pg_index i JOIN pg_class x ON x.oid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid JOIN pg_am am ON am.oid=x.relam
  LEFT JOIN pg_stat_user_indexes s ON s.indexrelid=x.oid
  WHERE t.relnamespace='public'::regnamespace AND t.relname = ANY($1) ORDER BY 1,2`, [TABLES]);
const tables = await rows(`SELECT relname AS "table", n_live_tup::float8 AS "liveTuples", n_tup_ins::float8 AS ins, n_tup_upd::float8 AS upd,
  n_tup_hot_upd::float8 AS "hotUpd", n_tup_del::float8 AS del, pg_table_size(relid)::float8 AS "tableBytes", pg_indexes_size(relid)::float8 AS "indexBytes"
  FROM pg_stat_user_tables WHERE schemaname='public' AND relname = ANY($1) ORDER BY 1`, [TABLES]);
const server = (await rows(`SELECT version(), pg_postmaster_start_time() AS started, inet_server_port() AS port,
  (SELECT stats_reset FROM pg_stat_database WHERE datname=current_database()) AS "statsReset", current_setting('transaction_read_only') AS "readOnly"`))[0];

// Overlap: same table and access method, same key columns, sort options, opclasses and collations for the leading keys, same predicate.
const keyOf = (i, n) => JSON.stringify([i.columns.slice(0, n), i.options.split(' ').slice(0, n), i.opclasses.split(' ').slice(0, n), i.collations.split(' ').slice(0, n)]);
const overlaps = [];
for (const a of indexes) for (const b of indexes) {
  if (a === b || a.table !== b.table || a.method !== b.method || a.predicate !== b.predicate || a.keyCount > b.keyCount) continue;
  if (keyOf(a, a.keyCount) !== keyOf(b, a.keyCount)) continue;
  const same = a.keyCount === b.keyCount && JSON.stringify(a.columns) === JSON.stringify(b.columns);
  if (!same && (a.method !== 'btree' || a.keyCount === b.keyCount)) continue;
  const kind = same ? 'EXACT_DUPLICATE' : 'LEADING_PREFIX';
  if (kind === 'EXACT_DUPLICATE' && a.name > b.name) continue;
  // The index named "covered" is the one that could be redundant: never a unique, primary or constraint index.
  const [covered, by] = !a.unique && !a.constraint ? [a, b] : same && !b.unique && !b.constraint ? [b, a] : [null, null];
  if (!covered) continue;
  const extraInclude = covered.columns.slice(covered.keyCount).filter((c) => !by.columns.includes(c));
  overlaps.push({ table: a.table, kind, covered: covered.name, coveredBytes: covered.bytes, coveredBy: by.name, uniqueCover: by.unique, extraInclude, predicate: a.predicate, replicaIdentity: covered.replicaIdentity });
}

const sample = async (sql, p = []) => (await rows(sql, p)).map((r) => r.k);
const K = {
  tid: await sample('SELECT task_id k FROM kanban_tasks ORDER BY md5(task_id) LIMIT 512'),
  ace: await sample('SELECT task_id k FROM ace_context_packets WHERE task_id IS NOT NULL ORDER BY md5(task_id) LIMIT 512'),
  kw: await sample('SELECT DISTINCT unnest(keywords) k FROM ace_context_packets LIMIT 1'),
  sref: await sample('SELECT DISTINCT created_from_source_ref k FROM atlas_symbol_registry WHERE created_from_source_ref IS NOT NULL LIMIT 512'),
  cname: await sample('SELECT DISTINCT canonical_name k FROM atlas_symbol_registry LIMIT 512'),
  sid: await sample('SELECT DISTINCT stable_symbol_id::text k FROM atlas_symbol_versions LIMIT 512'),
  ast: await sample('SELECT relative_path k FROM (SELECT DISTINCT relative_path FROM atlas_ast_nodes LIMIT 512) q'),
  fref: await sample('SELECT source_ref k FROM (SELECT DISTINCT source_ref FROM feature_ontology_tuples WHERE source_ref IS NOT NULL LIMIT 512) q'),
  obj: await sample('SELECT object_id k FROM feature_ontology_tuples LIMIT 512'),
  mid: await sample('SELECT member_id::text k FROM atlas_hyperedge_members LIMIT 512'),
  wref: await sample('SELECT canonical_source_ref k FROM atlas_workspace_source_bindings LIMIT 512'),
  chunk: await sample('SELECT chunk_row_id::text k FROM atlas_packet_chunk_lineage LIMIT 512'),
  eg2: await sample('SELECT source_id::text k FROM codebase_chunk_eg2_embeddings LIMIT 512'),
};
const one = async (sql) => Object.values((await rows(sql))[0] ?? {});

const Q = [
  ['kanban.tickets_by_id', 'scripts/atlas/sync-kanban-source-checkboxes-v1.mjs', 'representative', 'SELECT task_id, status, source_revision FROM kanban_tasks WHERE task_id = ANY($1)', 'tid'],
  ['kanban.events_by_task', S + 'atlas/kanban-task-board.ts', 'representative', 'SELECT * FROM kanban_task_events WHERE task_id = ANY($1) ORDER BY task_id, created_at DESC', 'tid'],
  ['ace.packet_preimage', 'scripts/atlas/write-task-context-packet-v1.mjs', 'verbatim', 'SELECT * FROM ace_context_packets WHERE task_id = ANY($1)', 'ace'],
  ['mcp.lookup_by_keyword', 'sveltekit-frontend/scripts/mcp/ace-packet-lookup-v1.mjs', 'representative', 'SELECT task_id FROM ace_context_packets WHERE task_id IS NOT NULL AND keywords @> ARRAY[$1]::text[]', { scalar: [K.kw[0]] }],
  ['symbol.registry_by_file', S + 'atlas/indexing/symbol-ace-align-v1.ts', 'verbatim', 'SELECT stable_symbol_id, canonical_name, symbol_kind, status, created_from_source_ref, created_from_source_revision FROM atlas_symbol_registry WHERE created_from_source_ref = ANY($1) LIMIT 2000', 'sref'],
  ['symbol.registry_by_name', 'scripts/atlas/write-task-context-packet-v1.mjs', 'representative', "SELECT canonical_name FROM atlas_symbol_registry WHERE canonical_name = ANY($1) AND lower(status)='active' GROUP BY canonical_name HAVING count(*)=1", 'cname'],
  ['symbol.versions_by_symbol', S + 'atlas/identity/symbol-revision-qualification-v1.ts', 'representative', 'SELECT symbol_version_id, source_revision, byte_start, byte_end, declaration_hash FROM atlas_symbol_versions WHERE stable_symbol_id::text = ANY($1)', 'sid'],
  ['ast.nodes_by_path', S + 'atlas/integration/atlas-ast-evidence-reader-v1.ts', 'representative', 'SELECT tree_node_id, start_byte, end_byte, source_revision FROM atlas_ast_nodes WHERE relative_path = ANY($1)', 'ast'],
  ['workspace.bindings_by_ref', S + 'atlas/identity/admitted-source-revision-resolver-v1.ts', 'representative', 'SELECT repo_id, source_revision, workspace_revision FROM atlas_workspace_source_bindings WHERE canonical_source_ref = ANY($1)', 'wref'],
  ['ontology.active_tuples_by_file', 'scripts/atlas/write-task-context-packet-v1.mjs', 'representative', 'SELECT DISTINCT ON (source_ref,predicate,object_id) source_ref,predicate,object_id,confidence FROM feature_ontology_tuples WHERE source_ref = ANY($1) AND valid_to IS NULL ORDER BY source_ref,predicate,object_id,confidence DESC LIMIT 12', 'fref'],
  ['ontology.reverse_by_object', 'NO_PRODUCTION_CALLER_IDENTIFIED', 'hypothetical', 'SELECT source_ref FROM feature_ontology_tuples WHERE object_id = ANY($1) AND valid_to IS NULL', 'obj'],
  ['hypergraph.edges_by_member', S + 'atlas/integration/kag-hypergraph-reader-v1.ts', 'subquery verbatim', 'SELECT DISTINCT hyperedge_id FROM atlas_hyperedge_members WHERE member_id::text = ANY($1::text[])', 'mid'],
  ['lineage.proven_by_chunk', S + 'atlas/identity/retrieved-chunk-lineage-reader-v1.ts', 'representative', "SELECT c.id, l.packet_key FROM codebase_chunk_index c JOIN atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision AND l.revision_status='PROVEN' WHERE c.id::text = ANY($1)", 'chunk'],
  ['eg2.vectors_by_chunk', S + 'atlas/openspec-board/canonical-eg2-evidence-reader-v1.ts', 'representative', 'SELECT source_id, representation_id, model_revision, content_hash FROM codebase_chunk_eg2_embeddings WHERE source_id::text = ANY($1)', 'eg2'],
];
// Strip text casts from representative statements only; exact owner statements keep theirs.
for (const q of Q) if (q[2] === 'representative') for (const c of ['stable_symbol_id', 'c.id', 'source_id']) q[3] = stripTextCast(q[3], c);

const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.max(0, Math.ceil(p * a.length) - 1)];
async function measure(sql, params) {
  const runs = [];
  await db.query('BEGIN TRANSACTION READ ONLY');
  try {
    for (let i = 0; i <= REPS; i++) runs.push((await db.query(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) ${sql}`, params)).rows[0]['QUERY PLAN'][0]);
  } finally { await db.query('ROLLBACK'); }
  const [first, ...rest] = runs;
  const last = rest.at(-1);
  const nodes = planNodes(last.Plan);
  const ms = (k) => rest.map((r) => r[k]);
  return {
    planningMs: { p50: pct(ms('Planning Time'), 0.5), p95: pct(ms('Planning Time'), 0.95) },
    executionMs: { p50: pct(ms('Execution Time'), 0.5), p95: pct(ms('Execution Time'), 0.95), firstRun: first['Execution Time'] },
    buffers: { hit: last.Plan['Shared Hit Blocks'], read: last.Plan['Shared Read Blocks'], firstRunRead: first.Plan['Shared Read Blocks'] },
    rootRows: { estimated: last.Plan['Plan Rows'], actual: last.Plan['Actual Rows'] },
    nodes,
    scans: nodes.filter((n) => /Scan/.test(n.node)),
    maxQError: Math.max(...nodes.map((n) => n.qError ?? 1)),
    settings: last.Settings ?? {},
  };
}

const queries = [];
for (const [id, owner, fidelity, sql, key] of Q) {
  const entry = { id, owner, fidelity, sql, sqlSha256: createHash('sha256').update(sql).digest('hex'), parameterTypes: typeof key === 'string' ? ['array'] : ['text'], batches: [] };
  const sizes = typeof key === 'string' ? [...new Set(BATCHES.map((b) => Math.min(b, K[key].length)))].filter(Boolean) : [1];
  for (const size of sizes) {
    try { entry.batches.push({ size, ...(await measure(sql, typeof key === 'string' ? [K[key].slice(0, size)] : key.scalar)) }); }
    catch (e) { entry.batches.push({ size, error: e.message }); }
  }
  if (!sizes.length) entry.blocker = 'NO_SAMPLE_KEYS';
  queries.push(entry);
}

// Exact owner statements.
const PACKET_WRITER = 'scripts/atlas/write-task-context-packet-v1.mjs';
const ALIGN = S + 'atlas/indexing/symbol-ace-align-v1.ts';
const HG = S + 'atlas/integration/kag-hypergraph-reader-v1.ts';
const ACE_ASK = S + 'ace/ace-ask-grounded-v1.ts';
const SIZES = [1, 8, 32, 128, 512];
const versionKeys = await rows(`SELECT v.source_ref "sourceRef", v.source_revision "sourceRevision", v.byte_start "startByte", v.byte_end "endByte",
  regexp_replace(v.declaration_hash,'^sha256:','') "declarationSha256", r.canonical_name name, r.symbol_kind kind
  FROM atlas_symbol_versions v JOIN atlas_symbol_registry r USING (stable_symbol_id) WHERE r.status='active' ORDER BY md5(v.symbol_version_id::text) LIMIT 512`);
const tupleSql = `SELECT DISTINCT ON (source_ref, predicate, object_id) source_ref, predicate, object_id, confidence
       FROM feature_ontology_tuples WHERE source_ref = ANY($1) AND valid_to IS NULL
      ORDER BY source_ref, predicate, object_id, confidence DESC LIMIT $2`;
const memberSql = 'SELECT DISTINCT hyperedge_id FROM atlas_hyperedge_members WHERE member_id = ANY($1::text[])';
const hydrationSql = `SELECT h.hyperedge_id, h.contract_hyperedge_id, h.relation_type, h.packet_key,
  h.workspace_revision, h.source_revision, h.graph_revision, h.producer_revision,
  h.evidence_refs, h.checksum, h.properties, m.member_id, m.member_type, m.member_role, m.ordinal
  FROM atlas_hyperedges h JOIN atlas_hyperedge_members m ON m.hyperedge_id = h.hyperedge_id
  WHERE h.hyperedge_id IN (${memberSql})`;
const identSql = `SELECT source_ref, relative_path, content, count(*) OVER () AS total, content ~ $1 AS defines
  FROM codebase_chunk_index
  WHERE content &&& $2 AND position($3 IN content) > 0 AND coalesce(nullif(source_ref, ''), relative_path, '') !~ $4
  ORDER BY defines DESC, pdb.score(id) DESC LIMIT 12`;
const TERM = 'recognizeConceptV1';
const BACKUP = String.raw`(^|[\\/])(memory[\\/]runs[\\/]|phase104-backups[\\/]|api-cleanup[\\/]reports[\\/]backup-)`;
const exact = [
  ['symbol.versions_exact_byte_span', ALIGN, ownerSqlConstant(ALIGN, 'SYMBOL_VERSIONS_SQL'), 'read from owner constant', SIZES, (n) => [JSON.stringify(versionKeys.slice(0, n))], ['jsonb']],
  ['ontology.tuples_by_file_exact', PACKET_WRITER, tupleSql, ownerContains(PACKET_WRITER, tupleSql) ? 'verbatim, checked against owner' : 'OWNER_DRIFT', SIZES, (n) => [K.fref.slice(0, n), 64], ['text[]', 'int']],
  ['hypergraph.hydration_join_exact', HG, hydrationSql, ownerContains(HG, memberSql) ? 'member subquery checked against owner; outer revision filters omitted' : 'OWNER_DRIFT', SIZES, (n) => [K.mid.slice(0, n)], ['text[]']],
  ['lexical.exact_identifier_pg_search', ACE_ASK, identSql, ownerContains(ACE_ASK, 'ORDER BY defines DESC, pdb.score(id) DESC LIMIT 12') ? 'owner drizzle template rewritten with the same bound values' : 'OWNER_DRIFT', [1], () => [`(function|class|interface|type|enum|const|let)[[:space:]]+${TERM}\\M`, TERM, TERM, BACKUP], ['text', 'text', 'text', 'text']],
];
for (const [id, owner, sql, fidelity, sizes, params, types] of exact) {
  const entry = { id, owner, fidelity, sql, sqlSha256: createHash('sha256').update(sql).digest('hex'), parameterTypes: types, batches: [] };
  for (const size of sizes) {
    try { entry.batches.push({ size, ...(await measure(sql, params(size))) }); } catch (e) { entry.batches.push({ size, error: e.message }); }
  }
  queries.push(entry);
}

// Lexical owners, measured separately. Neither result says anything about relevance.
for (const [id, fidelity, sql] of [
  ['lexical.pg_search_bm25', 'installed challenger', 'SELECT id FROM codebase_chunk_index WHERE content @@@ $1 ORDER BY paradedb.score(id) DESC LIMIT 20'],
  ['lexical.native_fts_rank_cd', 'native tsvector', "SELECT id FROM codebase_chunk_index WHERE search_vector @@ plainto_tsquery('english',$1) ORDER BY ts_rank_cd(search_vector, plainto_tsquery('english',$1)) DESC LIMIT 20"],
]) {
  const entry = { id, owner: 'see docs: lexical lane', fidelity, sql, sqlSha256: createHash('sha256').update(sql).digest('hex'), parameterTypes: ['text'], batches: [] };
  try { entry.batches.push({ size: 1, ...(await measure(sql, ['workspace revision'])) }); } catch (e) { entry.batches.push({ size: 1, error: e.message }); }
  queries.push(entry);
}

const facts = {
  resolvedConceptIds: Number((await one('SELECT count(*) FROM feature_ontology_tuples WHERE resolved_concept_id IS NOT NULL'))[0]),
  projectionOutboxRows: Number((await one('SELECT count(*) FROM atlas_projection_outbox'))[0]),
  sampleKeys: Object.fromEntries(Object.entries(K).map(([k, v]) => [k, v.length])),
  avgSourceRefWidth: Number((await one("SELECT avg_width FROM pg_stats WHERE tablename='atlas_symbol_registry' AND attname='created_from_source_ref'"))[0] ?? 0),
};
db.release();
await pool.end();
mkdirSync(path.resolve(OUT), { recursive: true });
writeFileSync(path.join(OUT, 'evidence.json'), JSON.stringify({ schema: 'atlas.kparam09-index-evidence.v1', generatedAt: new Date().toISOString(), writesPerformed: false, reps: REPS, server, facts, tables, indexes, overlaps, queries }, null, 1) + '\n');

console.log('indexes', indexes.length, 'invalid', indexes.filter((i) => !i.valid).map((i) => i.name), JSON.stringify(facts));
for (const t of ['atlas_packets', 'codebase_chunk_index']) console.log(t, indexes.filter((i) => i.table === t).length, JSON.stringify(tables.find((x) => x.table === t)));
for (const o of overlaps) console.log('OVL', o.table, o.kind, o.covered, (o.coveredBytes / 1e6).toFixed(1) + 'MB', '<', o.coveredBy, o.extraInclude.length ? 'INCLUDE_DIFFERS' : '');
for (const q of queries) for (const b of q.batches) console.log(q.id, b.size, b.error ?? `p50=${b.executionMs.p50} p95=${b.executionMs.p95} plan=${b.planningMs.p50} hit=${b.buffers.hit} read=${b.buffers.read} rows=${b.rootRows.estimated}/${b.rootRows.actual} ${[...new Set(b.scans.map((s) => s.index ?? s.node + ':' + s.relation))].join(',')}`);
