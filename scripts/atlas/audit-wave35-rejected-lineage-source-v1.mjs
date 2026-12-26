import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const prior = JSON.parse(readFileSync('.tmp/review/wave35-lineage-cas-v5.json', 'utf8'));
const requestedReportPath = process.argv[2] ?? '.tmp/review/wave35-rejected-lineage-source-v1.json';
const reviewRoot = resolve(REPO_ROOT, '.tmp/review');
const reportPath = resolve(REPO_ROOT, requestedReportPath);
const reportRelativePath = relative(reviewRoot, reportPath);
if (reportRelativePath === '' || reportRelativePath.startsWith('..') || isAbsolute(reportRelativePath)) {
  throw Error('REPORT_PATH_MUST_BE_UNDER_TMP_REVIEW');
}
const keys = prior.rejected.map(r => r.packetKey);
if (!keys.length || keys.length > 8) throw Error('REJECTION_SCOPE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
let rows;
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  rows = (await db.query(`SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,
    c.id,c.chunk_id,c.content FROM public.atlas_packets p JOIN public.codebase_chunk_index c
    ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision
      AND c.workspace_revision=p.workspace_revision_key
    WHERE p.packet_key=ANY($1::text[]) ORDER BY p.packet_key,c.chunk_id LIMIT 513`, [keys])).rows;
  await db.query('ROLLBACK');
} finally { await db.end(); }
if (rows.length > 512) throw Error('ROW_LIMIT');
const cache = new Map(), results = [];
for (const row of rows) {
  const path = row.source_ref;
  if (!path || path.includes('\\') || path.startsWith('/') || path.split('/').includes('..') ||
      path.startsWith('-') || /^[A-Za-z]:/.test(path)) throw Error('UNSAFE_SOURCE_PATH');
  if (!cache.has(path)) {
    const commits = execFileSync('git', ['log','--all','-n','50','--format=%H','--',path],
      { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 }).trim().split(/\r?\n/).filter(Boolean);
    const versions = [];
    for (const commit of commits) {
      try {
        const bytes = execFileSync('git', ['show', commit + ':' + path], { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore','pipe','ignore'] });
        // Git may store LF while the original Windows checkout used CRLF.
        // Keep the exact candidate byte encoding in every witness.
        const text = bytes.toString('utf8');
        const variants = [{ encoding: 'GIT_BLOB', bytes }];
        if (Buffer.from(text, 'utf8').equals(bytes)) {
          for (const [encoding, body] of [
            ['LF', text.replaceAll('\r\n', '\n')],
            ['CRLF', text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')]
          ]) variants.push({ encoding, bytes: Buffer.from(body) });
        }
        const seen = new Set();
        for (const variant of variants) {
          const revision = 'sha256:' + sha(variant.bytes);
          if (!seen.has(revision)) versions.push({ commit, ...variant, revision });
          seen.add(revision);
        }
      } catch { /* File may be absent at a deletion commit. */ }
    }
    cache.set(path, versions);
  }
  const matching = cache.get(path).filter(v => v.revision === row.source_revision);
  const witnesses = [];
  for (const version of matching) {
    const descriptor = qualifyNormalizedLineEndingSpanV1({ sourceBytes: version.bytes, chunkContent: row.content, sourceRef: path });
    if (descriptor.status === 'BYTE_MATCH_NOT_ADMITTED' &&
        verifyNormalizedLineEndingSpanReadbackV1({ descriptor, sourceBytes: version.bytes,
          chunkBytes: Buffer.from(row.content), expectedSourceRef: path, expectedSourceRevision: row.source_revision }).verified)
      witnesses.push({ commit: version.commit, encoding: version.encoding,
        startByte: descriptor.startByte, endByte: descriptor.endByte });
  }
  results.push({ packetKey: row.packet_key, chunkRowId: row.id, canonicalChunkId: row.chunk_id,
    sourceRef: path, sourceRevision: row.source_revision, workspaceRevision: row.workspace_revision_key,
    chunkSha256: sha(row.content), chunkBytes: Buffer.byteLength(row.content),
    canonicalCardHashMatches: row.chunk_id.startsWith('card:') &&
      sha(row.content).startsWith(row.chunk_id.split(':').at(-1)),
    matchingGitRevisions: matching.length, witnesses,
    classification: witnesses.length ? 'HISTORICAL_SOURCE_MATCH_NOT_ADMITTED' :
      matching.length ? 'CHUNK_ABSENT_FROM_RECORDED_SOURCE' : 'SOURCE_REVISION_NOT_FOUND_IN_BOUNDED_GIT_HISTORY' });
}
const report = { schema: 'atlas.wave35.rejected-lineage-source.v1', packetKeys: keys,
  gitHistoryLimitPerPath: 50, rows: results.length,
  distinctCanonicalChunkIds: new Set(results.map(r => r.canonicalChunkId)).size,
  canonicalCardHashMatches: results.filter(r => r.canonicalCardHashMatches).length,
  results, writesPerformed: false,
  canonicalAuthority: false, productionAdmission: false };
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: results.length, matched: results.filter(r => r.witnesses.length).length,
  classifications: [...new Set(results.map(r => r.classification))] }));
