import { createHash } from 'node:crypto';
import type { AtlasRuntimeContext } from '../atlas-runtime-context.js';

export function goCodebaseCandidateSnapshotChecksumV1(chunks: readonly Record<string, any>[]): string {
  const hash = createHash('sha256');
  const write = (value: string) => {
    const bytes = Buffer.from(value, 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);
    hash.update(size).update(bytes);
  };
  write('atlas.go-codebase-candidate-snapshot.v1');
  for (const chunk of chunks) {
    for (const key of ['candidateId', 'packetKey', 'sourceRef', 'sourceRevision',
      'workspaceRevision', 'contentHash', 'representationId', 'representationRevision']) {
      if (typeof chunk[key] !== 'string') throw new Error('ATLAS_GO_CANDIDATE_SNAPSHOT_INVALID');
      write(chunk[key]);
    }
    if (!Number.isSafeInteger(chunk.candidateOrdinal) || typeof chunk.score !== 'number' ||
      !Number.isFinite(chunk.score) || typeof chunk.canonicalLineageStatus !== 'string') {
      throw new Error('ATLAS_GO_CANDIDATE_SNAPSHOT_INVALID');
    }
    const scoreBytes = Buffer.alloc(4);
    scoreBytes.writeFloatBE(chunk.score);
    write(String(chunk.candidateOrdinal));
    write(scoreBytes.readUInt32BE().toString(16));
    write(chunk.canonicalLineageStatus);
  }
  return 'sha256:' + hash.digest('hex');
}

export function verifyGoCodebasePassReceiptV1(
  receipt: Record<string, any>, chunks: readonly Record<string, any>[],
  runtime: Pick<AtlasRuntimeContext, 'runId' | 'workspaceId' | 'workspaceRevision' | 'packetKey' | 'packetRevision' | 'sourceRevision'>
): void {
  if (!receipt.succeeded || receipt.schema !== 'atlas.tool-receipt.v2' ||
    receipt.toolName !== 'atlas.retrieve' || receipt.writesPerformed !== false ||
    receipt.canonicalAuthority !== false || receipt.runId !== runtime.runId ||
    receipt.workspaceId !== runtime.workspaceId || receipt.workspaceRevision !== runtime.workspaceRevision ||
    receipt.packetKey !== runtime.packetKey || receipt.packetRevision !== runtime.packetRevision ||
    (receipt.sourceRevision ?? '') !== (runtime.sourceRevision ?? '') ||
    receipt.evidenceCount !== chunks.length ||
    receipt.outputChecksum !== goCodebaseCandidateSnapshotChecksumV1(chunks)) {
    throw new Error('ATLAS_GO_CANDIDATE_SNAPSHOT_MISMATCH');
  }
  const input = [receipt.schema, receipt.receiptId, receipt.toolCallId, receipt.toolName,
    receipt.runId, receipt.workspaceId, receipt.workspaceRevision, receipt.packetKey,
    receipt.packetRevision, receipt.sourceRevision ?? '', String(receipt.succeeded),
    String(receipt.evidenceCount), receipt.validationStatus, receipt.outputChecksum,
    receipt.errorCode ?? ''].join(String.fromCharCode(0));
  if (receipt.receiptChecksum !== 'sha256:' + createHash('sha256').update(input).digest('hex')) {
    throw new Error('ATLAS_GO_CANDIDATE_SNAPSHOT_RECEIPT_MISMATCH');
  }
}
