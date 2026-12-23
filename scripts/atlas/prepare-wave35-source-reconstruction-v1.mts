import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { chunkFileContent } from '../../sveltekit-frontend/src/lib/server/indexer/ast-chunker.js';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyChunkSourceSpanV1, verifyChunkSourceSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { chunkTextAtUtf8BoundariesV1 } from './lib/source-span-aware-chunk-metadata-v1.mjs';
import { REPO_ROOT } from './connection-config.mjs';

const sha = (bytes: Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const input = readFileSync('.tmp/review/wave35-historical-workspace-overlap-v1.json');
const report = JSON.parse(input.toString('utf8'));
if (report.schema !== 'atlas.wave35.historical-workspace-overlap.v1' || !Array.isArray(report.rows)
  || report.rows.length > 128 || !/^sha256:[0-9a-f]{64}$/.test(report.workspace)) throw Error('INVALID_OVERLAP_REPORT');
const proposals = report.rows.map((row: any) => {
  if (row.disposition !== 'CANONICAL_REBUILD_REQUIRED' || row.chunkEvidence.length) {
    return { packetKey: row.packet_key, status: 'OUT_OF_SCOPE' };
  }
  const bytes = Buffer.from(readContainedSourceBytesV1(REPO_ROOT, row.source_ref));
  if (sha(bytes) !== row.source_revision) return { packetKey: row.packet_key, status: 'SOURCE_DRIFTED' };
  const content = bytes.toString('utf8');
  if (!Buffer.from(content).equals(bytes)) return { packetKey: row.packet_key, status: 'INVALID_UTF8' };
  let chunks = chunkFileContent(content, resolve(REPO_ROOT, row.source_ref), REPO_ROOT);
  // Markdown is outside the code chunker's supported extensions. Reuse the
  // source-span window owner for prose without inventing canonical chunk IDs.
  // Retain structural chunks and supplement uncovered source bytes with exact
  // UTF-8 windows. The verifier measures coverage independently.
  const ranges = chunks.flatMap(chunk => {
    const span = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: chunk.content, sourceRef: row.source_ref });
    return span.status === 'BYTE_MATCH_NOT_ADMITTED' ? [[span.startByte, span.endByte]] : [];
  }).sort((a, b) => a[0] - b[0]);
  let coveredEnd = 0, hasGap = false;
  for (const [start, end] of ranges) {
    if (start > coveredEnd) hasGap = true;
    coveredEnd = Math.max(coveredEnd, end);
  }
  if (coveredEnd < bytes.length) hasGap = true;
  if (hasGap) {
    const windows = chunkTextAtUtf8BoundariesV1(content, 1600, 160).map((window: any, ordinal: number) => ({
      id: `proposal-window:${ordinal}`, content: window.text,
      sourceByteStart: window.sourceByteStart, sourceByteEnd: window.sourceByteEnd,
      metadata: { kind: 'source-window', symbol: null }
    })) as any;
    chunks = [...chunks, ...windows];
  }
  const observations = chunks.map(chunk => {
    const span = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: chunk.content, sourceRef: row.source_ref,
      ...(chunk.sourceByteStart === undefined ? {} : { startByte: chunk.sourceByteStart, endByte: chunk.sourceByteEnd }) });
    const verified = verifyChunkSourceSpanReadbackV1({ descriptor: span, sourceBytes: bytes,
      chunkBytes: Buffer.from(chunk.content), expectedSourceRef: row.source_ref,
      expectedSourceRevision: row.source_revision }).verified;
    return { producerChunkId: chunk.id, kind: chunk.metadata.kind, symbol: chunk.metadata.symbol,
      contentSha256: sha(Buffer.from(chunk.content)), verified, span: verified ? span : null };
  });
  return { packetKey: row.packet_key, sourceRef: row.source_ref, sourceRevision: row.source_revision,
    historicalWorkspace: row.packet_workspace, targetWorkspace: report.workspace,
    status: observations.length && observations.every(c => c.verified) ? 'SOURCE_CHUNK_PROPOSAL_ONLY' : 'CHUNK_QUALIFICATION_REQUIRED',
    observations, canonicalChunkIdsAssigned: false, rebindAuthorized: false };
});
const result = { schema: 'atlas.wave35.source-reconstruction-proposal.v1', inputSha256: sha(input),
  workspace: report.workspace, proposals, canonicalAuthority: false, productionAdmission: false,
  trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-source-reconstruction-proposal-v1.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ packets: proposals.length, sourceChunkProposals: proposals.filter((p: any) => p.status === 'SOURCE_CHUNK_PROPOSAL_ONLY').length,
  chunks: proposals.reduce((n: number, p: any) => n + (p.observations?.length ?? 0), 0) }));
