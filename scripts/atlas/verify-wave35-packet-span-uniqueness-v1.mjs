import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const reviewBytes = readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json');
const review = JSON.parse(reviewBytes);
if (review.reviews.length !== 5 || review.writesPerformed !== false) throw Error('REVIEW_SCOPE');

// Track offsets into original UTF-8 bytes even when the stored chunk uses LF.
function normalizedSource(bytes) {
  const output = [], originalOffsets = [0];
  for (let i = 0; i < bytes.length;) {
    if (bytes[i] === 13 && bytes[i + 1] === 10) { output.push(10); i += 2; }
    else { output.push(bytes[i]); i++; }
    originalOffsets.push(i);
  }
  return { bytes: Buffer.from(output), originalOffsets };
}
function locate(source, content) {
  if (!content.length) return [];
  const hits = [];
  for (let offset = 0; offset <= source.length - content.length;) {
    const found = source.indexOf(content, offset);
    if (found < 0) break;
    hits.push(found);
    if (hits.length > 128) throw Error('SPAN_MATCH_LIMIT');
    offset = found + 1;
  }
  return hits;
}
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const packets = [];
  for (const r of review.reviews) {
    const p = (await db.query('SELECT source_ref,source_revision,lineage_binding_checksum,workspace_revision_key FROM public.atlas_packets WHERE packet_key=$1', [r.packetKey])).rows;
    if (p.length !== 1 || p[0].source_ref !== r.sourceRef || p[0].source_revision !== r.sourceRevision ||
        p[0].lineage_binding_checksum !== r.expected.bindingChecksum || p[0].workspace_revision_key !== r.expected.workspaceRevision) throw Error('PACKET_DRIFT');
    const source = readContainedSourceBytesV1(REPO_ROOT, r.sourceRef);
    new TextDecoder('utf-8', { fatal: true }).decode(source);
    if ('sha256:' + sha(source) !== r.sourceRevision) throw Error('SOURCE_DRIFT');
    const normalized = normalizedSource(source);
    const members = (await db.query(`SELECT l.canonical_chunk_id,l.chunk_row_id::text,c.content,c.content_hash,
      c.source_revision,c.workspace_revision,c.lineage_binding_checksum FROM public.atlas_packet_chunk_lineage l
      JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id WHERE l.packet_key=$1
      ORDER BY l.canonical_chunk_id LIMIT 129`, [r.packetKey])).rows;
    const expected = new Map(r.members.map(m => [m.chunkRowId, m]));
    if (members.length !== expected.size || members.length > 128) throw Error('MEMBER_DRIFT');
    const spans = members.map(m => {
      const e = expected.get(m.chunk_row_id);
      if (!e || e.canonicalChunkId !== m.canonical_chunk_id || e.expected.contentHash !== m.content_hash ||
          e.expected.sourceRevision !== m.source_revision || e.expected.workspaceRevision !== m.workspace_revision ||
          e.expected.bindingChecksum !== m.lineage_binding_checksum) throw Error('MEMBER_IDENTITY_DRIFT');
      const content = Buffer.from(m.content, 'utf8');
      const exact = locate(source, content);
      const lf = locate(normalized.bytes, content);
      const ranges = new Map();
      for (const start of exact) ranges.set(`${start}:${start + content.length}`, { start, end: start + content.length });
      for (const start of lf) {
        const a = normalized.originalOffsets[start], b = normalized.originalOffsets[start + content.length];
        ranges.set(`${a}:${b}`, { start: a, end: b });
      }
      return { chunkId: m.canonical_chunk_id, contentSha256: sha(content), exactOccurrences: exact.length,
        normalizedOccurrences: lf.length, status: ranges.size === 1 ? 'UNIQUE_SOURCE_SPAN' : ranges.size ? 'AMBIGUOUS_SOURCE_SPAN' : 'SOURCE_SPAN_MISSING',
        ranges: [...ranges.values()] };
    });
    packets.push({ packetKey: r.packetKey, sourceRef: r.sourceRef, sourceRevision: r.sourceRevision, spans });
  }
  await db.query('ROLLBACK');
  const spans = packets.flatMap(p => p.spans);
  const report = { schema: 'atlas.wave35.packet-span-uniqueness.v1', reviewSha256: sha(reviewBytes), packets,
    counts: { members: spans.length, unique: spans.filter(s => s.status === 'UNIQUE_SOURCE_SPAN').length,
      ambiguous: spans.filter(s => s.status === 'AMBIGUOUS_SOURCE_SPAN').length,
      missing: spans.filter(s => s.status === 'SOURCE_SPAN_MISSING').length },
    canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
  writeFileSync('.tmp/review/wave35-packet-span-uniqueness-v1.json', JSON.stringify(report,null,2)+'\n', { flag: 'wx' });
  console.log(JSON.stringify(report.counts));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
