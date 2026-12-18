import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const [symbolsPath, evidencePath, output] = process.argv.slice(2);
if (!symbolsPath || !evidencePath || !output) throw new Error('INPUTS_REQUIRED');
const out = resolve(output), local = relative(resolve('.tmp/review'), out);
if (local.startsWith('..') || isAbsolute(local)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const hash = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(symbolsPath), evidenceRaw = readFileSync(evidencePath);
const report = JSON.parse(raw);
if (report.schema !== 'atlas.file-semantic-symbol-probe.v1') throw new Error('INVALID_SYMBOL_REPORT');
const evidence = new Map(evidenceRaw.toString().trim().split(/\r?\n/).map(s => {
  const e = JSON.parse(s); return [e.sourceRef, e];
}));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=20000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('DATABASE_SCOPE_INVALID');
  const results = [];
  for (const row of report.observations) {
    const e = evidence.get(row.sourceRef);
    if (!e?.verified || e.sourceRevision !== row.sourceRevision) throw new Error('SOURCE_EVIDENCE_MISMATCH');
    const path = resolve(row.sourceRef), rel = relative(process.cwd(), path);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('SOURCE_OUTSIDE_REPO');
    const source = readFileSync(path);
    if ('sha256:' + hash(source) !== row.sourceRevision) throw new Error('SOURCE_CHANGED');
    const chunk = (await db.query(`SELECT c.content, c.metadata->'source_span' descriptor, c.chunk_id, c.id
      FROM public.codebase_chunk_index c
      WHERE c.source_ref=$1 AND c.source_revision=$2 AND EXISTS (
        SELECT 1 FROM public.atlas_packet_chunk_lineage l
        WHERE l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
        AND l.revision_status='PROVEN') LIMIT 129`,
    [row.sourceRef,row.sourceRevision])).rows;
    if (chunk.length > 128) throw new Error('SOURCE_CHUNK_BOUND_EXCEEDED');
    const checked = chunk.map(c => {
      const descriptor = c.descriptor ?? (typeof c.content === 'string'
        ? qualifyNormalizedLineEndingSpanV1({ sourceBytes: source, chunkContent: c.content, sourceRef: row.sourceRef }) : null);
      const verified = typeof c.content === 'string' ? verifyNormalizedLineEndingSpanReadbackV1({
        descriptor, sourceBytes: source, chunkBytes: Buffer.from(c.content),
        expectedSourceRef: row.sourceRef, expectedSourceRevision: row.sourceRevision
      }) : null;
      return { c, verified };
    });
    const containing = checked.filter(({ verified }) => verified?.verified &&
      verified.startByte <= row.startByte && verified.endByte >= row.endByte);
    const compilerDeclaration = row.exactCompilerNode && row.symbolName === row.observedName &&
      row.declarations.some(d => d.path === row.sourceRef && d.startByte === row.startByte &&
        d.endByte === row.endByte && d.sourceSha256 === hash(source));
    const contained = containing.length === 1;
    results.push({ sourceRef: row.sourceRef, startByte: row.startByte, endByte: row.endByte,
      compilerDeclaration: !!compilerDeclaration, checkedChunks: checked.length,
      verifiedChunks: checked.filter(x => x.verified?.verified).length,
      containingChunks: containing.length, selectedChunkContains: containing.some(x => x.c.id === e.chunkRowId),
      contained, chunkId: contained ? containing[0].c.chunk_id : null,
      status: !compilerDeclaration ? 'COMPILER_DECLARATION_UNRESOLVED' :
        containing.length > 1 ? 'AMBIGUOUS_CONTAINING_CHUNKS' : !contained ? 'NO_VERIFIED_CONTAINING_CHUNK' :
        'SOURCE_SPAN_CONTAINED_NOT_ADMITTED' });
  }
  await db.query('ROLLBACK');
  const summary = Object.fromEntries([...new Set(results.map(r => r.status))]
    .map(s => [s, results.filter(r => r.status === s).length]));
  writeFileSync(out, JSON.stringify({ schema: 'atlas.file-symbol-span-containment.v1',
    inputSha256: hash(raw), evidenceSha256: hash(evidenceRaw), identity, summary, results,
    writesPerformed: false, aceAdmission: false }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(summary));
} catch (error) {
  try { await db.query('ROLLBACK'); } catch {}
  throw error;
} finally { await db.end(); }
