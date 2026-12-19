import pg from 'pg';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifiedExactSymbolHitsV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { writeFileSync } from 'node:fs';

const [query, output] = process.argv.slice(2);
if (!/^[A-Za-z_$][\w$]{2,100}$/.test(query ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const hash = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const url = resolveDatabaseUrl(loadRepoEnv());
const db = new pg.Client({ connectionString: url, options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  const result = await db.query(`SELECT DISTINCT v.source_ref,v.source_revision,v.workspace_revision,v.byte_start::int,v.byte_end::int,
      v.symbol_version_id,v.qualified_name,c.id::text AS chunk_row_id,c.chunk_id,c.content,
      c.content_hash_scope,c.content_hash_algorithm,c.content_hash_version
    FROM atlas_symbol_versions v JOIN atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
    JOIN atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
    JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id AND c.workspace_revision=v.workspace_revision
    JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=v.source_ref
      AND b.source_revision=v.source_revision AND b.workspace_revision=v.workspace_revision
      AND lower(regexp_replace(b.content_digest,'^sha256:','','i'))=lower(regexp_replace(v.source_revision,'^sha256:','','i'))
      AND nullif(b.binding_checksum,'') IS NOT NULL
    WHERE v.qualified_name=$1 AND v.byte_end>v.byte_start ORDER BY v.source_ref,c.id::text LIMIT 16`, [query]);
  let scope;
  const diagnostics = [];
  for (const r of result.rows) {
    try {
      const path = realpathSync(resolve(REPO_ROOT, r.source_ref)), rel = relative(realpathSync(REPO_ROOT), path);
      if (rel.startsWith('..') || isAbsolute(rel)) continue;
      const bytes = readFileSync(path);
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
      if (hash(bytes) !== r.source_revision || span.status !== 'BYTE_MATCH_NOT_ADMITTED') continue;
      const readback = verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes,
        chunkBytes: Buffer.from(r.content), expectedSourceRef: r.source_ref, expectedSourceRevision: r.source_revision });
      if (!readback.verified) continue;
      const lfBytes = Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'));
      if (r.byte_start < 0 || r.byte_end > lfBytes.length || r.byte_end <= r.byte_start) continue;
      const symbolText = new TextDecoder('utf-8', { fatal: true }).decode(lfBytes.subarray(r.byte_start, r.byte_end));
      if (!symbolText.includes(query)) continue;
      const symbolSpan = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: symbolText, sourceRef: r.source_ref });
      if (symbolSpan.status !== 'BYTE_MATCH_NOT_ADMITTED') continue;
      const symbolReadback = verifyNormalizedLineEndingSpanReadbackV1({ descriptor: symbolSpan, sourceBytes: bytes,
        chunkBytes: Buffer.from(symbolText), expectedSourceRef: r.source_ref, expectedSourceRevision: r.source_revision });
      if (!symbolReadback.verified) continue;
      const start = span.startByte;
      const doc = { candidateId: r.chunk_row_id, sourceRef: r.source_ref, sourceRevision: r.source_revision,
        workspaceRevision: r.workspace_revision, byteStart: start, byteEnd: span.endByte, sourceBytes: bytes };
      const rawSymbol = { ...r, byte_start: symbolSpan.startByte, byte_end: symbolSpan.endByte };
      const hits = qualifiedExactSymbolHitsV1(doc, [rawSymbol], query).length;
      diagnostics.push({ chunkId: r.chunk_id, chunkRowId: r.chunk_row_id, sourceRef: r.source_ref,
        sourceRevision: r.source_revision, workspaceRevision: r.workspace_revision, symbolVersionId: r.symbol_version_id,
        byteStart: doc.byteStart, byteEnd: doc.byteEnd, chunkRecipeRevision: span.chunkRecipeRevision,
        rawSpanSha256: span.rawSpanSha256, chunkContentSha256: span.chunkContentSha256, exactHits: hits,
        symbolCoordinateSpace: 'crlf_to_lf_v1', symbolRawStart: symbolSpan.startByte, symbolRawEnd: symbolSpan.endByte,
        hashRecipeMetadataPresent: r.content_hash_scope === 'chunk' && r.content_hash_algorithm === 'sha256' && r.content_hash_version === 1 });
      if (hits && diagnostics.at(-1).hashRecipeMetadataPresent) scope = r;
    } catch { /* unavailable source */ }
  }
  if (!scope) {
    const report = { schema: 'atlas.symbol-replay-preflight.v1', query, rows: diagnostics, goReplay: 'BLOCKED_HASH_METADATA_OR_SCOPE', writesPerformed: false };
    writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ rows: diagnostics.length, exactHits: diagnostics.filter(x => x.exactHits).length, goReplay: report.goReplay }));
    process.exitCode = 2;
  } else {
  const run = spawnSync('go', ['test', '-count=1', '-run', '^TestQualifiedParadeDBReadOnlyLive$', '-v', '.'], {
    cwd: 'services/go-retrieval-service', stdio: 'inherit', timeout: 180000,
    env: { ...process.env, ATLAS_TEST_READONLY_DATABASE_URL: url, ATLAS_TEST_READONLY_QUERY: query,
      ATLAS_TEST_READONLY_RESPONSE_PATH: resolve(REPO_ROOT, output), ATLAS_TEST_READONLY_SCOPE: JSON.stringify(scope) }
  });
  if (run.error || run.status !== 0) throw Error('GO_SYMBOL_REPLAY_INPUT_FAILED');
  }
} finally { await db.end(); }
