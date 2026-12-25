#!/usr/bin/env node
/**
 * Add AST declaration rows for TS/JS files that have EG2 chunk vectors, so chunks can bind to code.
 * Reuses the existing writer (writeAtlasAstNodes): insert-only, ON CONFLICT DO NOTHING, nothing overwritten.
 * A file is used only if its bytes hash to the chunk's source_revision and it has no declaration rows yet.
 * --paths-from=<json array> with --snapshot=<snapshot json> replaces the EG2 selection with exact snapshot members.
 * Default is a rehearsal that ROLLS BACK; --apply commits. Rows are checksum-proven, NOT workspace-admitted.
 * Rollback of committed rows is by superseded_by (never DELETE); inserted ids are written to the ids file.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { writeAtlasAstNodes } from './lib/atlas-ast-nodes-writer.mjs';
import { selectSnapshotPathsV1 } from './lib/ast-declaration-path-selection-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(ROOT, 'sveltekit-frontend', 'package.json'));
const { parse, Lang } = require('@ast-grep/napi');
const PARSER_VERSION = JSON.parse(readFileSync(path.join(path.dirname(require.resolve('@ast-grep/napi')), 'package.json'), 'utf8')).version;
const WORKSPACE_ID = '625743d2-092b-4fa8-abe0-9dc094920c80';
const APPLY = process.argv.includes('--apply');
const optionValue = (name) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
const PATHS_FROM = optionValue('--paths-from');
const SNAPSHOT_PATH = optionValue('--snapshot');
if (Boolean(PATHS_FROM) !== Boolean(SNAPSHOT_PATH) || process.argv.some((a) => a === '--paths-from' || a === '--snapshot')) {
  throw new Error('PATHS_FROM_AND_SNAPSHOT_REQUIRED_TOGETHER_AS_NAME=VALUE');
}
const snapshot = SNAPSHOT_PATH ? JSON.parse(readFileSync(path.resolve(ROOT, SNAPSHOT_PATH), 'utf8')) : null;
const explicitPaths = snapshot ? selectSnapshotPathsV1({ paths: JSON.parse(readFileSync(path.resolve(ROOT, PATHS_FROM), 'utf8')), snapshot }) : null;
const KINDS = {
  function_declaration: 'function', generator_function_declaration: 'function',
  class_declaration: 'class', abstract_class_declaration: 'class', method_definition: 'method',
  interface_declaration: 'interface', type_alias_declaration: 'type', enum_declaration: 'type',
  variable_declarator: 'function',
};

function declarations(text, language) {
  const out = [];
  const visit = (node, classIndex) => {
    const type = node.kind();
    let kind = KINDS[type];
    if (type === 'variable_declarator' && !['arrow_function', 'function_expression'].includes(node.field('value')?.kind())) kind = undefined;
    if (kind === 'method' && classIndex === null) kind = undefined;
    const name = kind ? node.field('name')?.text() : undefined;
    let nextClass = classIndex;
    if (kind && name) {
      out.push({ node, kind, name, classIndex: kind === 'method' ? classIndex : null });
      if (kind === 'class') nextClass = out.length - 1;
    }
    for (const child of node.children()) visit(child, nextClass);
  };
  visit(parse(language, text).root(), null);
  return out;
}

/** Returns writer nodes for one file (index 0 = file row unless one exists), deferring ambiguous names. */
function buildNodes(np, bytes, digest, language, existingFileId) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) return { refusal: 'not_utf8' };
  const found = declarations(text, language);
  const seen = new Map();
  for (const d of found) seen.set(`${d.kind}\0${d.name}`, (seen.get(`${d.kind}\0${d.name}`) ?? 0) + 1);
  const nodes = [];
  if (!existingFileId) {
    nodes.push({ kind: 'file', qualifiedSymbol: np.split('/').pop(), startByte: 0, endByte: bytes.length,
      startLine: 1, endLine: text.split('\n').length, sourceContentDigest: digest, parentIndex: null });
  }
  const written = new Map();
  let deferred = 0;
  for (let i = 0; i < found.length; i += 1) {
    const d = found[i];
    const classAt = d.classIndex === null ? null : written.get(d.classIndex);
    if (seen.get(`${d.kind}\0${d.name}`) > 1 || (d.kind === 'method' && classAt === undefined)) { deferred += 1; continue; }
    const range = d.node.range();
    const startByte = Buffer.byteLength(text.slice(0, range.start.index), 'utf8');
    const endByte = Buffer.byteLength(text.slice(0, range.end.index), 'utf8');
    if (bytes.subarray(startByte, endByte).toString('utf8') !== d.node.text()) return { refusal: 'span_mismatch' };
    const parentIndex = d.kind === 'method' ? classAt : existingFileId ? null : 0;
    written.set(i, nodes.length);
    nodes.push({ kind: d.kind, qualifiedSymbol: d.name, startByte, endByte, startLine: range.start.line + 1,
      endLine: range.end.line + 1, sourceContentDigest: digest, parentIndex,
      ...(parentIndex === null && existingFileId ? { parentTreeNodeId: existingFileId } : {}) });
  }
  return { nodes: found.length - deferred > 0 ? nodes : [], deferred };
}

const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
const counts = { paths: 0, fileNotFoundOrChanged: 0, alreadyHasDeclarations: 0, refused: {}, noDeclarations: 0, filesWritten: 0, rowsOffered: 0, rowsInserted: 0, rowsSkippedByConflict: 0, ambiguousNamesDeferred: 0, fileErrors: 0 };
const insertedIds = [];
let committed = false;
try {
  await client.query('BEGIN');
  await client.query("SET LOCAL statement_timeout = '600s'");
  const wanted = explicitPaths ? { rows: explicitPaths } : await client.query(
    `select c.relative_path as p, array_agg(distinct c.source_revision) as revisions
       from codebase_chunk_eg2_embeddings g join codebase_chunk_index c on c.id = g.source_id
      where g.representation_id = 'semantic_768_eg2_trt_rtx_v1' and c.source_revision is not null
        and c.relative_path ~* '\\.(ts|mts|cts|js|mjs|cjs)$'
      group by 1 order by 1`);
  const existing = await client.query(
    `select relative_path as p, bool_or(node_kind <> 'file') as has_decl,
            min(tree_node_id) filter (where node_kind = 'file') as file_id
       from atlas_ast_nodes where superseded_by is null group by 1`);
  const have = new Map(existing.rows.map((r) => [r.p, r]));
  const done = new Set();
  for (const { p, revisions } of wanted.rows) {
    counts.paths += 1;
    const np = p.replace(/\\/g, '/').replace(/^\//, '').toLowerCase();
    let bytes = null;
    let digest = null;
    for (const candidate of [p, `sveltekit-frontend/${p}`]) {
      try {
        const read = readFileSync(path.join(ROOT, candidate));
        const hex = createHash('sha256').update(read).digest('hex');
        if (revisions.includes(`sha256:${hex}`)) { bytes = read; digest = hex; break; }
      } catch { /* not at this path */ }
    }
    if (!bytes) { counts.fileNotFoundOrChanged += 1; continue; }
    const prior = have.get(np);
    if (prior?.has_decl || done.has(np)) { counts.alreadyHasDeclarations += 1; continue; }
    const language = /\.[mc]?ts$/i.test(p) ? Lang.TypeScript : Lang.JavaScript;
    await client.query('SAVEPOINT file_rows');
    try {
      const built = buildNodes(np, bytes, digest, language, prior?.file_id ?? null);
      if (built.refusal) { counts.refused[built.refusal] = (counts.refused[built.refusal] ?? 0) + 1; continue; }
      counts.ambiguousNamesDeferred += built.deferred;
      if (!built.nodes.length) { counts.noDeclarations += 1; continue; }
      const result = await writeAtlasAstNodes(client, { sourceRef: p, parserLanguage: language === Lang.TypeScript ? 'typescript' : 'javascript',
        parserName: 'ast-grep-napi', parserVersion: PARSER_VERSION, sourceRevision: `sha256:${digest}`, workspaceId: WORKSPACE_ID, nodes: built.nodes });
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
      done.add(np);
      counts.filesWritten += 1;
      counts.rowsOffered += built.nodes.length;
      counts.rowsInserted += result.inserted;
      counts.rowsSkippedByConflict += built.nodes.length - result.inserted;
      result.treeNodeIds.forEach((id, i) => { if (result.insertedFlags[i]) insertedIds.push(id); });
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT file_rows');
      counts.fileErrors += 1;
      if (counts.fileErrors <= 3) console.error(`${p}: ${error.message}`);
    }
  }
  const readback = await client.query('select count(*)::int as n from atlas_ast_nodes where tree_node_id = any($1::text[])', [insertedIds]);
  if (readback.rows[0].n !== insertedIds.length) throw new Error('READBACK_COUNT_MISMATCH');
  await client.query(APPLY ? 'COMMIT' : 'ROLLBACK');
  committed = APPLY;
  const after = await client.query('select count(*)::int as n from atlas_ast_nodes where tree_node_id = any($1::text[])', [insertedIds]);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  mkdirSync(path.join(ROOT, '.tmp', 'atlas'), { recursive: true });
  const idsFile = `.tmp/atlas/eg2-ast-upsert-ids-${stamp}.json`;
  writeFileSync(path.join(ROOT, idsFile), JSON.stringify(insertedIds), { flag: 'wx' });
  const receipt = { schema: 'atlas.eg2-ast-declaration-upsert.v1', generatedAt: new Date().toISOString(), mode: APPLY ? 'APPLY' : 'REHEARSAL_ROLLBACK',
    parser: `ast-grep-napi@${PARSER_VERSION}`, workspaceId: WORKSPACE_ID, counts, rowsPresentAfterTransaction: after.rows[0].n,
    idsFile, idsSha256: createHash('sha256').update(JSON.stringify(insertedIds)).digest('hex'),
    selection: explicitPaths ? { kind: 'EXPLICIT_SNAPSHOT_PATHS', snapshotRevision: snapshot.snapshotRevision, paths: explicitPaths.length } : { kind: 'EG2_CHUNK_VECTORS' },
    identity: 'per-file sha256 match only; no admitted workspace snapshot', canonicalAuthority: false, writesPerformed: committed };
  writeFileSync(path.join(ROOT, `docs/reports/eg2-ast-declaration-upsert-${APPLY ? 'apply' : 'rehearsal'}-${stamp}.json`), `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify(receipt, null, 1));
} catch (error) {
  if (!committed) await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end();
}
