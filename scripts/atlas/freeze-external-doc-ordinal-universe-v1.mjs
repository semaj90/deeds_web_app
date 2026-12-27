import pg from 'pg';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import {
  isQualifiedExternalDocChunkEvidenceRevisionV1,
  isQualifiedExternalDocPageEvidenceRevisionV1,
} from './lib/external-doc-frozen-universe-v1.mjs';

const sha = x => 'sha256:' + createHash('sha256').update(x).digest('hex');
const norm = x => String(x ?? '').replace(/^sha256:/, '');
const output = process.argv[2] ?? '.tmp/review/external-doc-ordinal-universe-v1.json';
const connectionString = resolveDatabaseUrl(loadRepoEnv(process.env));
if (!connectionString) throw new Error('DATABASE_URL_MISSING');
const client = new pg.Client({ connectionString, options: '-c default_transaction_read_only=on' });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_user AS role, current_setting('transaction_read_only') AS read_only, current_setting('server_version') AS version")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const rows = (await client.query(`
    SELECT c.chunk_id, c.page_id::text AS page_id, c.ordinal, c.text,
      c.start_byte, c.end_byte, c.chunk_checksum, c.evidence_revision,
      c.content_embedding IS NOT NULL AS embedded, c.search_vector IS NOT NULL AS lexical,
      p.url, p.content_hash, p.evidence_revision AS page_revision, p.parser_revision
    FROM public.atlas_external_doc_chunks c
    JOIN public.atlas_external_doc_pages p ON p.id = c.page_id
    ORDER BY c.chunk_id COLLATE "C"
  `)).rows;
  const seen = new Set();
  const entries = rows.map((row, ordinal) => {
    if (!row.chunk_id || seen.has(row.chunk_id)) throw new Error('DUPLICATE_OR_MISSING_CHUNK_ID');
    seen.add(row.chunk_id);
    const issues = [];
    if (norm(row.chunk_checksum) !== norm(sha(row.text))) issues.push('CHUNK_DIGEST_MISMATCH');
    if (!Number.isSafeInteger(row.start_byte) || !Number.isSafeInteger(row.end_byte)
      || row.start_byte < 0 || row.end_byte - row.start_byte !== Buffer.byteLength(row.text)) issues.push('INVALID_BYTE_SPAN');
    if (!isQualifiedExternalDocChunkEvidenceRevisionV1(row.evidence_revision, row.chunk_id)) issues.push('CHUNK_REVISION_MISSING');
    if (!isQualifiedExternalDocPageEvidenceRevisionV1(row.page_revision, row.content_hash)) issues.push('PAGE_REVISION_MISSING');
    if (!/^[a-f0-9]{64}$/.test(norm(row.content_hash))) issues.push('PAGE_DIGEST_MISSING');
    return {
      ordinal, chunkId: row.chunk_id, pageId: row.page_id, canonicalUrl: row.url,
      documentOrdinal: row.ordinal, chunkEvidenceRevision: row.evidence_revision,
      pageEvidenceRevision: row.page_revision, pageDigest: row.content_hash,
      chunkDigest: sha(row.text), startByte: row.start_byte, endByte: row.end_byte,
      parserRevision: row.parser_revision, lexicalPresent: row.lexical,
      embeddingPresent: row.embedded, embeddingRepresentation: null,
      embeddingQualification: row.embedded ? 'MODEL_LINEAGE_UNQUALIFIED' : 'MISSING_EMBEDDING',
      workspaceRevision: null, workspaceReason: 'EXTERNAL_DOCUMENT_SCOPE',
      pageByteReadback: 'NOT_VERIFIED', issues,
    };
  });
  const body = {
    schema: 'atlas.external-doc-ordinal-universe.v1',
    universe: 'EXTERNAL_DOC_CHUNK', identity, proposalOnly: true, canonicalAuthority: false,
    writesPerformed: false, ordinalOrder: 'chunk_id COLLATE C',
    ordinalMapSha256: sha(JSON.stringify(entries.map(({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte }) =>
      ({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte })))),
    counts: { total: entries.length, embedded: entries.filter(x => x.embeddingPresent).length,
      embeddingNull: entries.filter(x => !x.embeddingPresent).length,
      lexical: entries.filter(x => x.lexicalPresent).length, invalid: entries.filter(x => x.issues.length).length },
    entries,
  };
  body.checksum = sha(JSON.stringify(body));
  await client.query('ROLLBACK');
  fs.writeFileSync(output, JSON.stringify(body) + '\n');
  console.log(JSON.stringify({ output, checksum: body.checksum, ordinalMapSha256: body.ordinalMapSha256, counts: body.counts }));
} finally {
  try { await client.query('ROLLBACK'); } catch {}
  await client.end();
}
