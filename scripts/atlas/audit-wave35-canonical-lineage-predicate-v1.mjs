import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Read-only inventory matching canonicalChunkLineageSQLByID(canonicalRowID=true)
// plus classifyCanonicalChunkLineage and the caller's exactly-one-match rule.
// This is an inventory, not source-byte or embedding qualification.
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 30000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const pageSize = 8192;
  let lastId = null;
  let pageCount = 0;
  let candidateRows = 0;
  const aggregate = new Map();
  const classificationSql = `WITH owner_rows AS (
    SELECT c.id::text AS canonical_row_id, c.id::text AS lookup_id,
      COALESCE(c.chunk_id, '') AS chunk_id,
      COALESCE(l.packet_key, '') AS packet_key,
      COALESCE(l.canonical_chunk_id, '') AS canonical_chunk_id,
      COALESCE(l.source_ref, '') AS source_ref,
      COALESCE(l.source_revision, '') AS source_revision,
      COALESCE(c.workspace_revision, '') AS workspace_revision,
      COALESCE(c.representation_revision, '') AS representation_revision,
      COALESCE(c.content_hash, '') AS content_hash,
      COALESCE(c.lineage_binding_checksum, '') AS lineage_binding_checksum,
      COALESCE(c.lineage_producer_revision, '') AS lineage_producer_revision,
      COALESCE(l.membership_status, '') AS membership_status,
      COALESCE(l.revision_status, '') AS revision_status,
      COUNT(b.canonical_source_ref)::int AS binding_count
    FROM public.codebase_chunk_index c
    LEFT JOIN public.atlas_packet_chunk_lineage l
      ON l.chunk_row_id = c.id AND l.revision_status = 'PROVEN'
      AND l.source_revision = c.source_revision AND l.source_ref = c.source_ref
      AND l.canonical_chunk_id = c.chunk_id
      AND EXISTS (SELECT 1 FROM public.atlas_packets p
        WHERE p.packet_key = l.packet_key AND p.source_ref = l.source_ref
          AND p.source_revision = l.source_revision
          AND p.workspace_revision_key = c.workspace_revision
          AND p.lineage_binding_checksum = c.lineage_binding_checksum
          AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
          AND COALESCE(l.lineage_producer_revision, '') <> '')
    LEFT JOIN public.atlas_workspace_source_bindings b
      ON b.repo_id = 'deeds-web-app' AND b.canonical_source_ref = l.source_ref
      AND b.workspace_revision = c.workspace_revision
      AND b.source_revision = l.source_revision
    WHERE c.id = ANY($1::uuid[])
    GROUP BY c.id, c.chunk_id, l.packet_key, l.canonical_chunk_id,
      l.source_ref, l.source_revision, c.workspace_revision,
      c.representation_revision, c.content_hash, c.lineage_binding_checksum,
      c.lineage_producer_revision, l.membership_status, l.revision_status
  ), classified_matches AS (
    SELECT owner_rows.*,
      CASE
        WHEN revision_status <> 'PROVEN' THEN 'NO_PROVEN_LINEAGE'
        WHEN binding_count <> 1 THEN 'SOURCE_BINDING_MISSING_OR_MISMATCH'
        WHEN chunk_id = '' THEN 'MISSING_CHUNK_ID'
        WHEN canonical_chunk_id = '' THEN 'MISSING_CANONICAL_CHUNK_ID'
        WHEN membership_status NOT IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') THEN 'UNQUALIFIED_CHUNK_MEMBERSHIP'
        WHEN packet_key = '' THEN 'MISSING_PACKET_KEY'
        WHEN source_revision = '' THEN 'MISSING_SOURCE_REVISION'
        WHEN workspace_revision = '' THEN 'MISSING_WORKSPACE_REVISION'
        WHEN representation_revision = '' THEN 'MISSING_REPRESENTATION_REVISION'
        ELSE 'QUALIFIED'
      END AS match_reason
    FROM owner_rows
  ), per_chunk AS (
    SELECT canonical_row_id, lookup_id,
      CASE WHEN COUNT(*) <> 1 THEN 'AMBIGUOUS_PROVEN_LINEAGE' ELSE MAX(match_reason) END AS classification,
      BOOL_OR(representation_revision <> '') AS representation_present,
      BOOL_OR(lineage_binding_checksum <> '' AND lineage_producer_revision <> '') AS binding_present
    FROM classified_matches
    GROUP BY canonical_row_id, lookup_id
  )
  SELECT classification, representation_present, binding_present, COUNT(*)::text AS rows
  FROM per_chunk
  GROUP BY classification, representation_present, binding_present
  ORDER BY classification, representation_present, binding_present`;

  while (true) {
    const page = lastId == null
      ? await db.query('SELECT id::text FROM public.codebase_chunk_index ORDER BY id LIMIT $1', [pageSize])
      : await db.query('SELECT id::text FROM public.codebase_chunk_index WHERE id > $1::uuid ORDER BY id LIMIT $2', [lastId, pageSize]);
    const ids = page.rows.map((row) => row.id);
    if (ids.length === 0) break;
    const grouped = await db.query(classificationSql, [ids]);
    for (const row of grouped.rows) {
      const key = `${row.classification}|${row.representation_present}|${row.binding_present}`;
      const prior = aggregate.get(key) ?? { classification: row.classification,
        representation_present: row.representation_present, binding_present: row.binding_present, rows: 0 };
      prior.rows += Number(row.rows);
      aggregate.set(key, prior);
    }
    candidateRows += ids.length;
    pageCount += 1;
    lastId = ids.at(-1);
  }
  const rows = [...aggregate.values()].sort((a, b) =>
    a.classification.localeCompare(b.classification)
      || Number(a.representation_present) - Number(b.representation_present)
      || Number(a.binding_present) - Number(b.binding_present));
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.canonical-lineage-predicate.v1', readOnly: true,
    scope: 'Go canonicalChunkLineageSQLByID(canonicalRowID=true, requestedRevision="", representationVersion="") plus classifyCanonicalChunkLineage and exactly-one-match caller rule; deeds-web-app',
    candidateRows, pageSize, pageCount, rows, sourceBytesVerified: false, writesPerformed: false, productionAdmission: false };
  const output = process.argv[2];
  if (output) {
    if (!/^\.tmp\/review\/wave48-canonical-lineage-census-v\d+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
  console.log(JSON.stringify(report, null, 2));
} finally { await db.end(); }
