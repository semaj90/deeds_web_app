import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compareExternalDocReadbackV1, externalDocFrozenCohortChecksumV1 } from './lib/external-doc-projection-readback-v1.mjs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const connectionString = resolveDatabaseUrl(loadRepoEnv(process.env));
if (!connectionString) throw new Error('DATABASE_URL_MISSING');
const client = new pg.Client({ connectionString, options: '-c default_transaction_read_only=on' });
const collection = 'external_programming_docs_768';
const manifest = JSON.parse(readFileSync(new URL('../../docs/reports/semantic-doc-01-embedding-cohort-manifest-v1.json', import.meta.url), 'utf8'));
if (manifest.schema !== 'atlas.semantic-doc-embedding-cohort-manifest.v1' ||
    !manifest.representation || !manifest.representationRevision || !manifest.model ||
    !/^[a-f0-9]{64}$/.test(manifest.cohortChecksum ?? '')) throw new Error('FROZEN_COHORT_MANIFEST_INVALID');
const checksum = createHash('sha256');
const counts = {}, representations = {}, seenChunks = new Set(), seenPoints = new Set();
let count = 0, cosineCount = 0, cosineSum = 0, cosineMin = 1, offset;
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_user AS role, current_setting('transaction_read_only') AS read_only, current_setting('server_version') AS version")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  if (identity.database !== 'legal_ai_db') throw new Error('DATABASE_PROFILE_MISMATCH');
  const rows = (await client.query(`
    SELECT c.chunk_id, c.page_id::text AS page_id, c.evidence_revision,
      c.chunk_checksum, c.qdrant_point_id, c.content_embedding::text AS vector_literal,
      p.content_hash AS page_checksum, p.evidence_revision AS page_evidence
    FROM public.atlas_external_doc_chunks c
    JOIN public.atlas_external_doc_pages p ON p.id = c.page_id
    ORDER BY c.evidence_revision
  `)).rows;
  const byChunk = new Map(rows.map(row => [row.chunk_id, row]));
  if (byChunk.size !== rows.length) throw new Error('DUPLICATE_CANONICAL_CHUNK');
  do {
    const response = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/scroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 64, with_payload: true, with_vector: true, ...(offset == null ? {} : { offset }) }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`QDRANT_SCROLL_HTTP_${response.status}`);
    const page = (await response.json()).result;
    for (const point of page.points) {
      const chunk = point.payload?.chunk_id;
      const representation = JSON.stringify([
        point.payload?.representation_id ?? null,
        point.payload?.representation_revision ?? null,
        point.payload?.embedding_model_revision ?? null,
      ]);
      representations[representation] = (representations[representation] ?? 0) + 1;
      const issues = [];
      if (seenPoints.has(String(point.id))) issues.push('DUPLICATE_POINT');
      if (seenChunks.has(chunk)) issues.push('DUPLICATE_CHUNK');
      seenPoints.add(String(point.id));
      seenChunks.add(chunk);
      const result = compareExternalDocReadbackV1(byChunk.get(chunk), point, manifest);
      for (const issue of [...issues, ...result.issues]) counts[issue] = (counts[issue] ?? 0) + 1;
      if (result.cosine !== null) {
        cosineCount++; cosineSum += result.cosine; cosineMin = Math.min(cosineMin, result.cosine);
      }
      checksum.update(JSON.stringify([point.id, chunk, result.issues, result.cosine]) + '\n');
      count++;
    }
    offset = page.next_page_offset;
  } while (offset != null);
  const projectedRows = [...seenChunks].map(chunkId => byChunk.get(chunkId)).filter(Boolean);
  const frozenCohort = externalDocFrozenCohortChecksumV1(projectedRows);
  const cohortChecksum = frozenCohort.checksum;
  if (count !== manifest.chunkCount || seenChunks.size !== manifest.chunkCount ||
      projectedRows.length !== manifest.chunkCount || frozenCohort.embeddedRows !== manifest.chunkCount ||
      cohortChecksum !== manifest.cohortChecksum) {
    counts.FROZEN_COHORT_DRIFT = 1;
  }
  const embeddedWithoutPoint = rows.filter(row => row.vector_literal != null && !seenChunks.has(row.chunk_id)).length;
  await client.query('ROLLBACK');
  console.log(JSON.stringify({
    schema: 'atlas.external-doc-qdrant-readback.v1', identity, collection,
    canonicalRows: rows.length, pointsRead: count, uniqueChunks: seenChunks.size,
    frozenRepresentation: manifest.representationRevision,
    manifestCohortChecksum: manifest.cohortChecksum, projectedCohortChecksum: cohortChecksum,
    projectedCohortRows: frozenCohort.embeddedRows,
    canonicalRowsWithoutPoint: rows.filter(row => !seenChunks.has(row.chunk_id)).length,
    embeddedWithoutPoint,
    storedPointIds: rows.filter(row => row.qdrant_point_id).length,
    pointIdentityScheme: 'legacy-md5-first-u32be-mod-2^31-v1',
    derivedPointIdsVerified: count - (counts.DERIVED_POINT_ID_MISMATCH ?? 0) - (counts.CHUNK_NOT_FOUND ?? 0),
    issueCounts: counts, payloadRepresentationCounts: representations,
    cosine: { count: cosineCount, min: cosineCount ? cosineMin : null, mean: cosineCount ? cosineSum / cosineCount : null },
    readbackSha256: checksum.digest('hex'), writesPerformed: false,
    qualification: Object.keys(counts).length || count === 0
      ? 'READBACK_FAILED' : embeddedWithoutPoint
        ? 'FROZEN_COHORT_IDENTITY_AND_VECTOR_READBACK_ONLY_UNPROJECTED_ROWS_PRESENT'
        : 'FROZEN_COHORT_IDENTITY_AND_VECTOR_READBACK_ONLY',
    canonicalAuthority: false,
    productionAdmission: false,
    limitations: ['No inference precision or model-revision admission established for rows outside the frozen cohort', 'Qdrant scroll and PostgreSQL snapshot are not atomic'],
  }, null, 2));
  if (Object.keys(counts).length || count === 0) process.exitCode = 1;
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally {
  await client.end();
}
