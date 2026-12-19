import { describe, expect, it } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { deflateSync } from 'node:zlib';
import { ArpcCodecId, encodeArpcEnvelopeV1 } from '$lib/gpu/arpc-envelope-v1.js';
import { verifyCandidateArpcV1 } from './qualified-candidate-arpc-v1.js';

const candidate = { candidateId: 'chunk-1', candidateOrdinal: 0, sourceRef: 'src/a.ts',
  sourceRevision: 'source-1', workspaceRevision: 'workspace-1', contentHash: 'hash-1',
  representationId: 'eg2', representationRevision: 'model-1' };
const payload = { candidateOrdinal: 0, chunkId: candidate.candidateId, sourceRef: candidate.sourceRef,
  sourceRevision: candidate.sourceRevision, workspaceRevision: candidate.workspaceRevision,
  chunkSha256: candidate.contentHash, representationId: candidate.representationId,
  representationRevision: candidate.representationRevision };

describe('qualified candidate ARPC', () => {
  it.each(['none', 'zlib'] as const)('verifies %s and refuses substituted identities', async codec => {
    const body = encode(payload);
    const packet = await encodeArpcEnvelopeV1(codec === 'zlib' ? deflateSync(body) : body,
      codec === 'zlib' ? ArpcCodecId.ZLIB_FRAMED : ArpcCodecId.MSGPACK);
    await expect(verifyCandidateArpcV1(packet, candidate, codec)).resolves.toBeUndefined();
    await expect(verifyCandidateArpcV1(packet, { ...candidate, candidateOrdinal: 1 }, codec)).rejects.toThrow('BINDING_MISMATCH');
    await expect(verifyCandidateArpcV1(packet, { ...candidate, workspaceRevision: 'stale' }, codec)).rejects.toThrow('BINDING_MISMATCH');
    packet[packet.length - 1] ^= 1;
    await expect(verifyCandidateArpcV1(packet, candidate, codec)).rejects.toThrow('CHECKSUM_MISMATCH');
  });
  it('rejects unexpected codecs, runtime data and decompression bombs', async () => {
    const bad = await encodeArpcEnvelopeV1(encode({ ...payload, hiddenThoughts: 'forbidden' }));
    await expect(verifyCandidateArpcV1(bad, candidate, 'none')).rejects.toThrow('PAYLOAD_INVALID');
    await expect(verifyCandidateArpcV1(bad, candidate, 'zlib')).rejects.toThrow('CODEC_MISMATCH');
    const bomb = await encodeArpcEnvelopeV1(deflateSync(Buffer.alloc(65537)), ArpcCodecId.ZLIB_FRAMED);
    await expect(verifyCandidateArpcV1(bomb, candidate, 'zlib')).rejects.toThrow();
  });
});
