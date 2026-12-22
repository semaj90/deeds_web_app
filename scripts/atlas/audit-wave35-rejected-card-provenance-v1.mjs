import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const prior = JSON.parse(readFileSync('.tmp/review/wave35-rejected-lineage-source-v1.json'));
const keys = prior.packetKeys;
if (keys.length !== 1) throw Error('SCOPE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const rows = (await db.query(`SELECT p.packet_key,p.source_ref,p.source_revision,c.id,c.chunk_id,c.content
    FROM public.atlas_packets p JOIN public.codebase_chunk_index c ON c.source_ref=p.source_ref
      AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
    WHERE p.packet_key=ANY($1::text[]) ORDER BY c.id LIMIT 513`, [keys])).rows;
  if (rows.length > 512) throw Error('ROW_LIMIT');
  await db.query('ROLLBACK');
  const results = rows.map(r => {
    let source = null;
    try { source = readContainedSourceBytesV1('.', r.source_ref); } catch { /* Historical path. */ }
    const content = Buffer.from(r.content);
    const contentHash = sha(content);
    const sourceLines = new Set((source?.toString('utf8') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean));
    const contentLines = r.content.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const matchingLines = contentLines.filter(s => sourceLines.has(s)).length;
    return { chunkRowId: r.id, canonicalChunkId: r.chunk_id, contentSha256: contentHash,
      cardDigestMatches: r.chunk_id === 'card:' + r.source_ref + ':' + contentHash.slice(0, 16),
      currentSourceRevisionMatches: source ? 'sha256:' + sha(source) === r.source_revision : false,
      currentSourceContainsContent: source ? source.includes(content) : false,
      nonemptyLines: contentLines.length, matchingSourceLines: matchingLines,
      normalizedLineEndingsMatch: source ? source.toString('utf8').replaceAll('\r\n', '\n').includes(r.content.replaceAll('\r\n', '\n')) : false };
  });
  const report = { schema: 'atlas.wave35.rejected-card-provenance.v1', packetKeys: keys, rows: results.length,
    distinctContent: new Set(results.map(r => r.contentSha256)).size,
    cardDigestMatches: results.filter(r => r.cardDigestMatches).length,
    currentSourceRevisionMatches: results.filter(r => r.currentSourceRevisionMatches).length,
    currentSourceContainsContent: results.filter(r => r.currentSourceContainsContent).length,
    normalizedLineEndingsMatches: results.filter(r => r.normalizedLineEndingsMatch).length,
    anyMatchingSourceLines: results.filter(r => r.matchingSourceLines > 0).length,
    results, canonicalAuthority: false, writesPerformed: false };
  writeFileSync('.tmp/review/wave35-rejected-card-provenance-v1.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, results: undefined }));
} finally { await db.end(); }
