import { decode } from '@msgpack/msgpack';
import { inflateSync } from 'node:zlib';
import { ArpcCodecId, FORBIDDEN_HOT_PATH_KEYS, parseAndVerifyArpcEnvelopeV1 } from '$lib/gpu/arpc-envelope-v1.js';

const MAX_BYTES = 64 * 1024;

export interface CandidateArpcIdentityV1 {
  candidateId: string;
  candidateOrdinal: number;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  contentHash: string;
  representationId: string;
  representationRevision: string;
}

// Transport verification supplements the caller's current ordinal and ACL fence.
export async function verifyCandidateArpcV1(packet: Uint8Array, candidate: CandidateArpcIdentityV1,
  requestedCodec: 'none' | 'zlib'): Promise<void> {
  if (!(packet instanceof Uint8Array) || packet.byteLength > MAX_BYTES + 42) {
    throw new Error('ATLAS_GO_CANDIDATE_ARPC_SIZE_INVALID');
  }
  const frame = await parseAndVerifyArpcEnvelopeV1(packet);
  if (frame.codecId !== (requestedCodec === 'none' ? ArpcCodecId.MSGPACK : ArpcCodecId.ZLIB_FRAMED)) {
    throw new Error('ATLAS_GO_CANDIDATE_ARPC_CODEC_MISMATCH');
  }
  const bytes = requestedCodec === 'zlib' ? inflateSync(frame.bodySlice, { maxOutputLength: MAX_BYTES }) : frame.bodySlice;
  const payload = decode(bytes, { maxStrLength: MAX_BYTES, maxBinLength: MAX_BYTES,
    maxArrayLength: 256, maxMapLength: 32, maxExtLength: 0 });
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload instanceof Uint8Array) {
    throw new Error('ATLAS_GO_CANDIDATE_ARPC_PAYLOAD_INVALID');
  }
  const fields = payload as Record<string, unknown>;
  // Only the scalar metadata contract emitted by Go is accepted here.
  for (const [key, value] of Object.entries(fields)) {
    if (FORBIDDEN_HOT_PATH_KEYS.has(key.toLowerCase()) ||
      (typeof value !== 'string' && typeof value !== 'number')) {
      throw new Error('ATLAS_GO_CANDIDATE_ARPC_PAYLOAD_INVALID');
    }
  }
  const expected = { candidateOrdinal: candidate.candidateOrdinal, chunkId: candidate.candidateId,
    sourceRef: candidate.sourceRef, sourceRevision: candidate.sourceRevision,
    workspaceRevision: candidate.workspaceRevision, chunkSha256: candidate.contentHash,
    representationId: candidate.representationId, representationRevision: candidate.representationRevision };
  if (!Number.isSafeInteger(candidate.candidateOrdinal) || candidate.candidateOrdinal < 0 ||
    Object.entries(expected).some(([key, value]) => value === '' || fields[key] !== value)) {
    throw new Error('ATLAS_GO_CANDIDATE_ARPC_BINDING_MISMATCH');
  }
}
