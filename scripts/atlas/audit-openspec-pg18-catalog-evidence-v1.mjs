#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';
import { buildOpenSpecEvidenceMaskV1, OPENSPEC_EVIDENCE_MASK_BITS_V1 } from './lib/openspec-evidence-mask-v1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const taskFiles = [
  'legal/openspec/changes/crime-scene-reconstruction/tasks.md',
  'legal/openspec/changes/legal-corpus-california-codes/tasks.md',
  'legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md',
  'legal/openspec/changes/parent-atlas-evidence-agent-proposals/tasks.md',
  'legal/openspec/changes/evidence-analysis-bdd-pipeline/tasks.md',
];

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
// Historical text may disambiguate a checklist occurrence. It cannot create a registry ID.
export function resolveCatalogOccurrence(lines, id, historicalLine, archived = []) {
  const candidates = lines.flatMap((s, i) => {
    const match = s.match(/^\s*- \[( |x|~)\]\s+([^\s:]+)(.*)$/);
    if (!match || match[2].replace(/^\*\*|\*\*$/g, '') !== id) return [];
    return [{ line: i + 1, state: match[1], text: match[3].trim() }];
  });
  const uniqueId = candidates.length === 1 && !['Stage', 'Inventory'].includes(id);
  const prior = archived.filter(r => (r.taskId ?? r.catalogAnchor) === id && r.mappingReview.reportedLine === historicalLine);
  const matches = uniqueId ? candidates : prior.length === 1
    ? candidates.filter(c => lines[c.line - 1] === prior[0].ledger.text) : [];
  return { currentTask: matches.length === 1 ? matches[0] : null, currentTaskMatches: matches.length,
    declaredIdCandidates: candidates.length, pairJoinEligible: uniqueId,
    mappingMethod: uniqueId ? 'UNIQUE_DECLARATION' : matches.length === 1 ? 'EXACT_ARCHIVED_CHECKLIST_TEXT' : 'UNRESOLVED' };
}

const readTaskEvidence = (archive) => {
  const rows = [];
  const sourceFiles = {};
  for (const tasksPath of taskFiles) {
    const bytes = fs.readFileSync(path.join(root, tasksPath));
    const lines = bytes.toString('utf8').split(/\r?\n/);
    sourceFiles[tasksPath] = `sha256:${sha256(bytes)}`;
    const sectionIndex = lines.findIndex((line) => line.trim() === '## PG18 catalog evidence 2026-12-31');
    if (sectionIndex < 0) continue;
    for (let index = sectionIndex + 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (/^##\s/.test(line)) break;
      const header = line.match(/^- (.*?) \(line (\d+)\):/);
      if (!header) continue;
      const objects = [];
      for (const match of line.matchAll(/table `([^`]+)` \((\d+) rows?\b[^)]*\)/g)) {
        objects.push({ kind: 'table', name: match[1], claimedRows: match[2] });
      }
      for (const match of line.matchAll(/column `([^`]+)`/g)) {
        const parts = match[1].split('.');
        objects.push({ kind: 'column', table: parts.slice(0, -1).join('.'), name: parts.at(-1) });
      }
      if (objects.length === 0) continue;
      const id = header[1].trim();
      const binding = resolveCatalogOccurrence(lines, id, Number(header[2]), archive.filter(r => r.ledger.path === tasksPath));
      const { currentTask } = binding;
      rows.push({
        tasksPath,
        taskId: id,
        historicalTaskLine: Number(header[2]),
        evidenceLine: line.trim(),
        objects,
        ...binding,
        currentTaskBlockHash: currentTask ? blockHash(taskBlock(lines, currentTask.line - 1)) : null,
      });
    }
  }
  if (rows.length !== 46) throw new Error(`TASK_EVIDENCE_MATCH_COUNT:${rows.length}`);
  return { rows, sourceFiles };
};

const main = async () => {
  const archivePath = '.tmp/review/openspec-pg18-inline-evidence-v5.ndjson';
  const bytes = fs.existsSync(path.join(root, archivePath)) ? fs.readFileSync(path.join(root, archivePath)) : null;
  if (bytes && sha256(bytes) !== '8e0de62e780185d316f0cee25e7bcede11e5ab54d74b460e4c86403dc10b734a') throw new Error('ARCHIVE_CHECKSUM_MISMATCH');
  const archive = bytes ? bytes.toString('utf8').trim().split(/\r?\n/).map(JSON.parse).filter(r => r.recordType === 'catalog-match') : [];
  const workspaceContentRevision = computeOpenSpecWorkspaceRevisionV1(root);
  const { rows, sourceFiles } = readTaskEvidence(archive);
  const refs = rows.filter(r => r.currentTask).map(r => r.tasksPath + '#' + r.currentTask.line);
  if (new Set(refs).size !== refs.length) throw new Error('REPEATED_CATALOG_BINDING');
  const tableNames = [...new Set(rows.flatMap((row) => row.objects
    .map((object) => object.kind === 'table' ? object.name : object.table).filter(Boolean)))].sort();
  const url = new URL(resolveDatabaseUrl(loadRepoEnv(process.env)));
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!allowedHosts.has(url.hostname.toLowerCase()) || Number(url.port || 5432) !== 5434
    || decodeURIComponent(url.pathname.slice(1)) !== 'legal_ai_db') {
    throw new Error('PG18_CATALOG_TARGET_GUARD_FAILED');
  }

  const client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  let database;
  let tables;
  let indexes;
  let columnMatches;
  let taskEvidenceSchema;
  let sourceIndexByRef;
  let sourceIndexByHash;
  let summariesByHash;
  let receiptsByHash;
  let sourceIndexCandidates;
  let summaryCandidates;
  let receiptCandidates;
  let exactTaskRowsByPair;
  let exactEvidenceRowsByPair;
  let exactChunkRowsByPair;
  let exactReceiptRowsByPair;
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const identity = (await client.query(`SELECT current_database() AS name,
      current_user AS current_user, current_schema() AS current_schema, current_setting('search_path') AS search_path,
      current_setting('server_version_num')::int AS server_version_num,
      inet_server_port() AS server_port, current_setting('transaction_read_only')::boolean AS transaction_read_only`)).rows[0];
    if (identity.name !== 'legal_ai_db' || Math.floor(identity.server_version_num / 10000) !== 18 || !identity.transaction_read_only) {
      throw new Error('PG18_READ_ONLY_IDENTITY_MISMATCH');
    }
    database = { ...identity, hostPort: Number(url.port || 5432) };
    const present = new Set((await client.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_name=ANY($1::text[])`, [tableNames])).rows.map((row) => row.table_name));
    const columns = (await client.query(`SELECT table_name,column_name,udt_name,is_nullable,column_default
      FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
      ORDER BY table_name,ordinal_position`, [tableNames])).rows;
    indexes = (await client.query(`SELECT tablename,indexname,indexdef,i.indisvalid,i.indisready,pg_relation_size(i.indexrelid)::text AS bytes
      FROM pg_indexes p JOIN pg_index i ON i.indexrelid=to_regclass(format('%I.%I',p.schemaname,p.indexname))
      WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`, [tableNames])).rows;
    tables = [];
    for (const name of tableNames) {
      const exists = present.has(name);
      const rowCount = exists
        ? (await client.query(`SELECT count(*)::text AS count FROM public.${'"'}${name}${'"'}`)).rows[0].count
        : null;
      tables.push({
        name,
        exists,
        rowCount,
        columns: columns.filter((column) => column.table_name === name).map((column) => ({
          name: column.column_name, type: column.udt_name, nullable: column.is_nullable === 'YES', default: column.column_default,
        })),
        indexes: indexes.filter((index) => index.tablename === name).map((index) => ({ name: index.indexname, definition: index.indexdef, valid: index.indisvalid, ready: index.indisready, bytes: index.bytes })),
      });
    }
    columnMatches = rows.flatMap((row) => row.objects.filter((object) => object.kind === 'column').map((object) => {
      const table = tables.find((candidate) => candidate.name === object.table);
      return { tasksPath: row.tasksPath, taskId: row.taskId, table: object.table, column: object.name,
        present: Boolean(table?.columns.some((column) => column.name === object.name)) };
    }));
    const workflowRelations = (await client.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND (table_name LIKE 'openspec%' OR table_name IN
      ('task_evidence','evidence_receipts','openspec_task_validation_receipt_v1'))
      ORDER BY table_name`)).rows.map((row) => row.table_name);
    const workflowColumns = (await client.query(`SELECT table_name,column_name,udt_name,is_nullable
      FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
      ORDER BY table_name,ordinal_position`, [workflowRelations])).rows;
    const workflowIndexes = (await client.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`, [workflowRelations])).rows;
    taskEvidenceSchema = [];
    for (const name of workflowRelations) {
      const rowCount = (await client.query(`SELECT count(*)::text AS count FROM public.${'"'}${name}${'"'}`)).rows[0].count;
      taskEvidenceSchema.push({ name, rowCount,
        columns: workflowColumns.filter((column) => column.table_name === name).map((column) => ({ name: column.column_name, type: column.udt_name, nullable: column.is_nullable === 'YES' })),
        indexes: workflowIndexes.filter((index) => index.tablename === name).map((index) => ({ name: index.indexname, definition: index.indexdef })) });
    }
    const currentRows = rows.filter((row) => row.currentTaskMatches === 1 && row.currentTaskBlockHash);
    const currentRefs = currentRows.map((row) => `${row.tasksPath}#L${row.currentTask.line}`);
    const currentHashes = currentRows.map((row) => row.currentTaskBlockHash);
    const refCounts = (await client.query(`SELECT source_ref,count(*)::int AS count
      FROM public.openspec_task_source_index_v1 WHERE source_ref=ANY($1::text[])
      GROUP BY source_ref ORDER BY source_ref`, [currentRefs])).rows;
    sourceIndexByRef = Object.fromEntries(refCounts.map((row) => [row.source_ref, row.count]));
    const hashCounts = (await client.query(`SELECT task_hash,count(*)::int AS count
      FROM public.openspec_task_source_index_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash ORDER BY task_hash`, [currentHashes])).rows;
    sourceIndexByHash = Object.fromEntries(hashCounts.map((row) => [row.task_hash, row.count]));
    const summaryCounts = (await client.query(`SELECT task_hash,count(*)::int AS count
      FROM public.openspec_task_summary_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash ORDER BY task_hash`, [currentHashes])).rows;
    summariesByHash = Object.fromEntries(summaryCounts.map((row) => [row.task_hash, row.count]));
    const receiptCounts = (await client.query(`SELECT task_hash,count(*)::int AS count
      FROM public.openspec_task_validation_receipt_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash ORDER BY task_hash`, [currentHashes])).rows;
    receiptsByHash = Object.fromEntries(receiptCounts.map((row) => [row.task_hash, row.count]));
    sourceIndexCandidates = (await client.query(`SELECT task_hash,source_ref,change_id,source_line,task_status,identity_status,
      count(*)::int AS row_count,max(snapshot_id) AS latest_snapshot_id
      FROM public.openspec_task_source_index_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash,source_ref,change_id,source_line,task_status,identity_status
      ORDER BY task_hash,source_ref LIMIT 500`, [currentHashes])).rows;
    summaryCandidates = (await client.query(`SELECT task_hash,source_ref,change_id,summary_kind,producer,canonical_authority,
      count(*)::int AS row_count,max(updated_at) AS latest_updated_at
      FROM public.openspec_task_summary_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash,source_ref,change_id,summary_kind,producer,canonical_authority
      ORDER BY task_hash,source_ref LIMIT 500`, [currentHashes])).rows;
    receiptCandidates = (await client.query(`SELECT task_hash,receipt_sha256,result,source_ref,receipt_path,canonical_authority,
      count(*)::int AS row_count,max(validated_at) AS latest_validated_at
      FROM public.openspec_task_validation_receipt_v1 WHERE task_hash=ANY($1::text[])
      GROUP BY task_hash,receipt_sha256,result,source_ref,receipt_path,canonical_authority
      ORDER BY task_hash,receipt_sha256 LIMIT 500`, [currentHashes])).rows;
    const pairs = currentRows.filter(row => row.pairJoinEligible).map((row) => ({ changeId: path.basename(path.dirname(row.tasksPath)), taskId: row.taskId }));
    const pairSql = (tableName) => {
      if (!pairs.length) return { rows: [] };
      const params = [];
      const tupleSql = pairs.map((pair, index) => {
        const first = index * 2 + 1;
        params.push(pair.changeId, pair.taskId);
        return `($${first}::text,$${first + 1}::text)`;
      }).join(',');
      return client.query(`SELECT change_id,task_id,count(*)::int AS count FROM public.${tableName}
        WHERE (change_id,task_id) IN (VALUES ${tupleSql}) GROUP BY change_id,task_id`, params);
    };
    // pg clients serialize wire-protocol requests. Keep this one connection
    // strictly sequential so pg@9 does not queue overlapping queries.
    const registryRows = await pairSql('openspec_tasks');
    const evidenceRows = await pairSql('task_evidence');
    const chunkRows = await pairSql('openspec_evidence_chunks');
    const receiptRows = await pairSql('evidence_receipts');
    const makePairMap = (result) => Object.fromEntries(result.rows.map((row) => [`${row.change_id}\u0000${row.task_id}`, row.count]));
    exactTaskRowsByPair = makePairMap(registryRows);
    exactEvidenceRowsByPair = makePairMap(evidenceRows);
    exactChunkRowsByPair = makePairMap(chunkRows);
    exactReceiptRowsByPair = makePairMap(receiptRows);
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }

  const taskEvidence = rows.map((row) => {
    const objects = row.objects.map((object) => {
      const tableName = object.kind === 'table' ? object.name : object.table;
      const table = tables.find((candidate) => candidate.name === tableName);
      if (object.kind === 'table') return { ...object, present: table?.exists === true,
        observedRows: table?.rowCount ?? null, rowCountMatches: table?.rowCount === object.claimedRows,
        rowEvidence: { kind: 'aggregate_count', privacySafe: true } };
      return { ...object, present: Boolean(table?.columns.some((column) => column.name === object.name)) };
    });
    const matchedReferences = objects.filter((object) => object.present && (!('rowCountMatches' in object) || object.rowCountMatches)).length;
    const currentTaskRef = row.currentTaskMatches === 1 ? `${row.tasksPath}#L${row.currentTask.line}` : null;
    const currentTaskHash = row.currentTaskBlockHash ?? null;
    const pairKey = `${path.basename(path.dirname(row.tasksPath))}\u0000${row.taskId}`;
    const catalogReferencePresent = objects.length > 0 && objects.every((object) => object.present);
    const tableObjects = objects.filter((object) => object.kind === 'table');
    const rowCountsMatch = tableObjects.length > 0 && tableObjects.every((object) => object.rowCountMatches);
    const evidenceMask = buildOpenSpecEvidenceMaskV1({
      catalogReferenceCount: objects.length,
      catalogReferencePresent,
      tableReferenceCount: tableObjects.length,
      rowCountsMatch,
      currentSourceRefIndexed: Boolean(currentTaskRef && (sourceIndexByRef[currentTaskRef] ?? 0) > 0),
      currentTaskHashIndexed: Boolean(currentTaskHash && (sourceIndexByHash[currentTaskHash] ?? 0) > 0),
      validationReceiptBound: Boolean(currentTaskHash && (receiptsByHash[currentTaskHash] ?? 0) > 0),
      taskEvidenceRelationBound: (exactEvidenceRowsByPair[pairKey] ?? 0) > 0,
      evidenceChunkBound: (exactChunkRowsByPair[pairKey] ?? 0) > 0,
      canonicalTaskRowBound: (exactTaskRowsByPair[pairKey] ?? 0) > 0,
    });
    return { ...row, objects, currentTaskRef,
      evidenceMask,
      retrievalLineage: { sourceIndexExactRefRows: currentTaskRef ? sourceIndexByRef[currentTaskRef] ?? 0 : 0,
        sourceIndexExactHashRows: currentTaskHash ? sourceIndexByHash[currentTaskHash] ?? 0 : 0,
        summaryExactHashRows: currentTaskHash ? summariesByHash[currentTaskHash] ?? 0 : 0,
        validationReceiptExactHashRows: currentTaskHash ? receiptsByHash[currentTaskHash] ?? 0 : 0,
        canonicalTaskRows: exactTaskRowsByPair[pairKey] ?? 0,
        exactTaskEvidenceRows: exactEvidenceRowsByPair[pairKey] ?? 0,
        exactEvidenceChunkRows: exactChunkRowsByPair[pairKey] ?? 0,
        exactEvidenceReceiptRows: exactReceiptRowsByPair[pairKey] ?? 0,
        sourceIndexCandidates: currentTaskHash ? sourceIndexCandidates.filter((candidate) => candidate.task_hash === currentTaskHash).slice(0, 5) : [],
        summaryCandidates: currentTaskHash ? summaryCandidates.filter((candidate) => candidate.task_hash === currentTaskHash).slice(0, 5) : [],
        validationReceiptCandidates: currentTaskHash ? receiptCandidates.filter((candidate) => candidate.task_hash === currentTaskHash).slice(0, 5) : [],
        taskEvidenceRelationTableRows: taskEvidenceSchema.find((table) => table.name === 'task_evidence')?.rowCount ?? null,
        evidenceChunkTableRows: taskEvidenceSchema.find((table) => table.name === 'openspec_evidence_chunks')?.rowCount ?? null,
        evidenceReceiptTableRows: taskEvidenceSchema.find((table) => table.name === 'evidence_receipts')?.rowCount ?? null,
        status: currentTaskRef ? 'OBSERVED_INDEX_OR_RECEIPT_CANDIDATE' : 'TASK_ID_UNRESOLVED' },
      inlineEvidenceText: `${row.taskId} | ${row.evidenceLine} | currentSourceRef=${currentTaskRef ?? 'unresolved'} | sourceIndex=${currentTaskRef ? sourceIndexByRef[currentTaskRef] ?? 0 : 0} | taskHashSummary=${currentTaskHash ? summariesByHash[currentTaskHash] ?? 0 : 0} | taskHashReceipts=${currentTaskHash ? receiptsByHash[currentTaskHash] ?? 0 : 0}`,
      catalogValidation: { score: objects.length ? matchedReferences / objects.length : 0,
      matchedReferences, totalReferences: objects.length, taskAcceptanceScore: null,
      interpretation: 'PG18 catalog and aggregate-row-count evidence only; not implementation acceptance or task completion.' } };
  });
  if (workspaceContentRevision !== computeOpenSpecWorkspaceRevisionV1(root)
      || Object.entries(sourceFiles).some(([file, hash]) => hash !== 'sha256:' + sha256(fs.readFileSync(path.join(root, file))))) throw new Error('LEDGER_CHANGED_DURING_QUERY');
  const report = {
    schema: 'atlas.openspec-pg18-task-catalog-reconciliation.v3',
    generatedAtUtc: new Date().toISOString(),
    database,
    workspaceHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    workspaceContentRevision, revisionScope: 'OPENSPEC_CHANGE_FILES_ONLY',
    archivedChecklist: bytes ? { path: archivePath, sha256: 'sha256:' + sha256(bytes) } : null,
    sourceFiles,
    taskEvidenceCount: taskEvidence.length,
    taskEvidence,
    evidenceMaskBits: OPENSPEC_EVIDENCE_MASK_BITS_V1,
    tableCount: tables.length,
    indexCount: indexes.length,
    missingTables: tables.filter((table) => !table.exists).map((table) => table.name),
    missingColumns: columnMatches.filter((match) => !match.present),
    tables,
    taskEvidenceSchema,
    writesPerformed: false,
    canonicalAuthority: false,
    taskCompletionAuthority: false,
  };
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const digest = `sha256:${sha256(serialized)}`;
  const requested = process.argv.slice(2).find((argument) => argument.startsWith('--output='))?.slice('--output='.length);
  const outPath = path.resolve(root, requested ?? `.tmp/review/openspec-pg18-catalog-evidence-${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${process.pid}.json`);
  const relative = path.relative(root, outPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('OUTPUT_PATH_OUTSIDE_WORKSPACE');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, serialized, { flag: 'wx' });
  console.log(JSON.stringify({ status: 'READ_ONLY_RECONCILIATION_COMPLETE', database,
    taskEvidenceCount: taskEvidence.length, tableCount: tables.length, indexCount: indexes.length,
    missingTables: report.missingTables, missingColumns: report.missingColumns,
    taskEvidenceEntriesWithoutOneChecklistIdentity: taskEvidence.filter((row) => row.currentTaskMatches !== 1).map((row) => row.taskId),
    reportPath: path.relative(root, outPath).replaceAll('\\', '/'), sha256: digest, writesPerformed: false }, null, 2));
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { console.error(error.stack ?? error); process.exitCode = 1; });
