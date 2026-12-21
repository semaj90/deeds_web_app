import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from '../connection-config.mjs';
import { qualifyChunkSourceSpanV1, spanWithinRecordedLinesV1, verifyChunkSourceSpanReadbackV1 } from './chunk-source-span-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Diagnostic only. The supplied local snapshot digest conveys no workspace admission.
export function matchCurrentChunkV1(row, file, diagnosticRevision) {
  const revision = `sha256:${sha(file.bytes)}`;
  if (row.source_revision !== revision || String(row.file_content_hash ?? '').replace(/^sha256:/i, '').toLowerCase() !== revision.slice(7)) {
    return { reason: 'SOURCE_REVISION_MISMATCH' };
  }
  const span = qualifyChunkSourceSpanV1({ sourceBytes: file.bytes, chunkContent: row.content, sourceRef: file.ref });
  if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') return { reason: span.reason };
  if (!spanWithinRecordedLinesV1(file.bytes, span, Number(row.line_start), Number(row.line_end))) return { reason: 'RECORDED_LINES_MISMATCH' };
  if (!verifyChunkSourceSpanReadbackV1({ descriptor: span, sourceBytes: file.bytes, chunkBytes: Buffer.from(row.content),
    expectedSourceRef: file.ref, expectedSourceRevision: revision }).verified) return { reason: 'SPAN_READBACK_FAILED' };
  return { document: { candidateId: String(row.id), sourceRef: file.ref, sourceRevision: revision,
    workspaceRevision: diagnosticRevision, byteStart: span.startByte, byteEnd: span.endByte,
    text: row.content, sourceBytes: file.bytes, contentSha256: sha(row.content) },
    evidence: { rowId: String(row.id), chunkId: row.chunk_id, recordedWorkspaceRevision: row.workspace_revision,
      byteStart: span.startByte, byteEnd: span.endByte, spanDigest: span.sourceSpanDigest } };
}

export async function readCurrentByteMatchedChunkBaselineV1(files, diagnosticRevision) {
  const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000,
    query_timeout: 10000, options: '-c default_transaction_read_only=on -c statement_timeout=8000' });
  await db.connect();
  let rows;
  try {
    await db.query('BEGIN READ ONLY');
    rows = (await db.query(`SELECT id::text,chunk_id,relative_path,source_revision,file_content_hash,workspace_revision,
      line_start,line_end,content FROM public.codebase_chunk_index WHERE relative_path=ANY($1::text[]) ORDER BY relative_path,id LIMIT 1001`,
    [files.map(f => f.ref)])).rows;
    await db.query('ROLLBACK');
  } finally { await db.end(); }
  if (rows.length > 1000) throw Error('DATABASE_BASELINE_BOUND_EXCEEDED');
  const byRef = new Map(files.map(f => [f.ref, f]));
  const documents = [], evidence = [], rejected = {};
  for (const row of rows) {
    const match = matchCurrentChunkV1(row, byRef.get(row.relative_path), diagnosticRevision);
    if (!match.document) { rejected[match.reason] = (rejected[match.reason] ?? 0) + 1; continue; }
    documents.push({ ...match.document, ordinal: documents.length });
    evidence.push(match.evidence);
  }
  return { documents, receipt: { status: 'BYTE_MATCHED_DIAGNOSTIC_ONLY', inspected: rows.length, matched: documents.length,
    missingRecordedWorkspace: evidence.filter(e => !e.recordedWorkspaceRevision).length, rejected, evidence,
    workspaceAdmission: 'NOT_VERIFIED', diagnosticSnapshot: diagnosticRevision } };
}
