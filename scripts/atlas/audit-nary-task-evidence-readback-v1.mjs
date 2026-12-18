import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { parse as parseYaml } from 'yaml';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const reportPath = 'docs/reports/packet-chunk-lineage-backfill-dry-01-results.json';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const predicateRegistry = parseYaml(readFileSync(resolve(root, '.okf/predicates/feature-relationships.yaml'), 'utf8'));

// Evidence kind is a proposal classification. It never promotes a relation.
export function classifyTaskEvidencePredicateV1({ sourceRef, evidenceKind, predicate }) {
  if (!['specification', 'implementation', 'test', 'verification'].includes(evidenceKind)) return 'UNRESOLVED';
  const expected = { specification: 'specifies', implementation: 'implements', test: 'validates', verification: 'validates' }[evidenceKind];
  if (!predicateRegistry.predicates[expected] || predicate !== expected) return 'PREDICATE_MISMATCH';
  if (typeof sourceRef !== 'string' || !sourceRef) return 'UNRESOLVED';
  if (sourceRef.toLowerCase().endsWith('.md') && evidenceKind === 'implementation') return 'UNRESOLVED';
  return 'PROPOSAL_ONLY';
}

export function checkNaryTaskEvidenceRowV1(row, reportRows, sourceHash, reportVerdict) {
  const matches = reportRows.filter((r) => r.packetKey === row.packet
    && r.chunkRowId === row.chunk && r.sourceRef === row.sourceRef
    && r.sourceRevision === row.sourceRevision && r.revisionStatus === 'PROVEN');
  const issues = [];
  if (row.lifecycle !== 'ADMITTED') issues.push('LIFECYCLE_NOT_ADMITTED');
  if (row.provenanceState !== 'ADMITTED') issues.push('PROVENANCE_NOT_ADMITTED');
  if (row.lifecycle !== row.provenanceState) issues.push('LIFECYCLE_PROVENANCE_CONFLICT');
  if (reportVerdict !== 'PASS') issues.push('REPORT_RECONCILIATION_UNQUALIFIED');
  if (row.roleCount !== 4 || row.distinctRoles !== 4 || row.relationType !== 'IMPLEMENTS_TASK_EVIDENCE') issues.push('ROLE_SHAPE');
  if (!row.taskExists) issues.push('TASK_MISSING');
  if (!row.lineageExists) issues.push('LINEAGE_MISMATCH');
  if (matches.length !== 1) issues.push('REPORT_MEMBERSHIP_NOT_UNIQUE');
  if (sourceHash !== row.sourceRevision) issues.push('SOURCE_BYTES_MISMATCH');
  if (row.chunkSourceRevision !== row.sourceRevision) issues.push('CHUNK_REVISION_MISMATCH');
  if (row.evidenceRef !== reportPath) issues.push('EVIDENCE_REFERENCE_MISMATCH');
  // Resolution of a symbol alone would still not establish the task relationship.
  if (!row.symbol || row.symbol === 'module' || row.symbolVersionCount !== 1) issues.push('SYMBOL_UNRESOLVED');
  if (!row.taskSourceRevision) issues.push('TASK_REVISION_MISSING');
  issues.push('TASK_RELATION_REVIEW_REQUIRED');
  return issues;
}

function readSourceHash(sourceRef) {
  try {
    const target = realpathSync(resolve(root, sourceRef));
    const rel = relative(root, target);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    return 'sha256:' + hash(readFileSync(target));
  } catch { return null; }
}

async function main() {
  const reportBytes = readFileSync(resolve(root, reportPath));
  const report = JSON.parse(reportBytes.toString('utf8'));
  const reportRows = report.proposedMembershipRows;
  if (!Array.isArray(reportRows)) throw new Error('REPORT_MEMBERSHIP_MISSING');
  const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query('SET LOCAL jit = off');
    const profile = (await client.query("SELECT current_database() AS database, current_user AS role, current_schema() AS schema, current_setting('transaction_read_only') AS read_only")).rows[0];
    if (profile.database !== 'legal_ai_db' || profile.read_only !== 'on') throw new Error('DB_PROFILE_MISMATCH');
    const candidateCount = Number((await client.query(`
      SELECT count(*) FROM (
        SELECT e.hyperedge_id FROM public.atlas_hyperedges e
        JOIN public.atlas_hyperedge_members m USING(hyperedge_id)
        WHERE e.relation_type='IMPLEMENTS_TASK_EVIDENCE'
        GROUP BY e.hyperedge_id HAVING count(*) >= 3
      ) candidates
    `)).rows[0].count);
    const { rows } = candidateCount === 0 ? { rows: [] } : await client.query(`
      WITH scoped AS MATERIALIZED (SELECT hyperedge_id FROM public.atlas_hyperedges
        WHERE relation_type='IMPLEMENTS_TASK_EVIDENCE'),
      n AS (SELECT m.hyperedge_id FROM public.atlas_hyperedge_members m JOIN scoped USING(hyperedge_id)
        GROUP BY 1 HAVING count(*) >= 3),
      m AS (
        SELECT x.hyperedge_id, count(*)::int AS role_count, count(DISTINCT member_role)::int AS distinct_roles,
          max(member_id) FILTER (WHERE member_role='Task') AS task,
          max(member_id) FILTER (WHERE member_role='SourceChunk') AS chunk,
          max(member_id) FILTER (WHERE member_role='PacketLineage') AS packet,
          max(member_id) FILTER (WHERE member_role='SymbolOrKind') AS symbol
        FROM public.atlas_hyperedge_members x JOIN n USING(hyperedge_id) GROUP BY 1
      )
      SELECT e.hyperedge_id AS "edgeId", e.relation_type AS "relationType", e.lifecycle,
        e.provenance->>'state' AS "provenanceState",
        m.role_count AS "roleCount", m.distinct_roles AS "distinctRoles",
        m.task, m.chunk, m.packet, m.symbol, e.source_revision AS "sourceRevision",
        c.source_revision AS "chunkSourceRevision", l.source_ref AS "sourceRef", e.evidence_refs[1] AS "evidenceRef",
        (SELECT count(*)::int FROM public.atlas_symbol_versions s
          WHERE s.packet_key=m.packet AND s.source_ref=l.source_ref
            AND s.source_revision=e.source_revision AND s.workspace_revision=e.workspace_revision
            AND s.stable_symbol_id=m.symbol AND s.byte_start>=0 AND s.byte_end>s.byte_start) AS "symbolVersionCount",
        (SELECT t.source_revision FROM public.kanban_tasks t WHERE 'kanban:' || t.task_id=m.task) AS "taskSourceRevision",
        EXISTS(SELECT 1 FROM public.kanban_tasks t WHERE 'kanban:' || t.task_id=m.task) AS "taskExists",
        (l.id IS NOT NULL AND l.revision_status='PROVEN' AND l.source_revision=e.source_revision) AS "lineageExists"
      FROM m JOIN public.atlas_hyperedges e USING(hyperedge_id)
      LEFT JOIN public.codebase_chunk_index c ON c.id::text=m.chunk
      LEFT JOIN LATERAL (SELECT id, source_ref, source_revision, revision_status
        FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=m.packet AND l.chunk_row_id=c.id
        ORDER BY (l.revision_status='PROVEN') DESC, l.id LIMIT 1) l ON true
      WHERE e.relation_type='IMPLEMENTS_TASK_EVIDENCE' ORDER BY e.hyperedge_id
    `);
    const hashes = new Map();
    const results = rows.map((row) => {
      if (row.sourceRef && !hashes.has(row.sourceRef)) hashes.set(row.sourceRef, readSourceHash(row.sourceRef));
      return { edgeId: row.edgeId, issues: checkNaryTaskEvidenceRowV1(row, reportRows, hashes.get(row.sourceRef) ?? null, report.verdict) };
    });
    const counts = {};
    for (const result of results) for (const issue of result.issues) counts[issue] = (counts[issue] ?? 0) + 1;
    console.log(JSON.stringify({ schema: 'atlas.nary-task-evidence-readback.v1', profile, readOnly: true,
      writesPerformed: false, reportSha256: hash(reportBytes),
      reportVerdict: report.verdict, examined: rows.length, issues: counts, results }, null, 2));
  } finally {
    try { await client.query('ROLLBACK'); } finally { await client.end(); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
