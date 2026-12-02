import { describe, expect, it } from 'vitest';
import { DEPTH_MODEL_ID_V1, DEPTH_MODEL_REVISION_V1 } from '../depth-producer-v1.js';
import { sealVideoCvObservationPacketV1 } from './video-cv-packet-sealer-v1.js';

describe('Video CV Packet Sealer (v1, Gate I)', () => {
  it('seals dHash keyframes + detections + SAM2 + Depth spans through validatePacketAssemblyPlanV1', () => {
    const corpusWordsLe = new Uint8Array(16);
    corpusWordsLe[0] = 0xab;
    corpusWordsLe[8] = 0xcd;

    const result = sealVideoCvObservationPacketV1({
      planId: 'video-cv-plan:1',
      packetKey: 'packet:video-frame-001',
      sourceRevision: 'sha256:' + '1'.repeat(64),
      keyframeResult: {
        engine: 'ts-fallback',
        corpusWordsLe,
        keyframes: [
          { frameIndex: 0, timestampMs: 0, dhashHex: '00000000000000ab', word64: 0xabn, hammingFromPrev: 64 },
          { frameIndex: 30, timestampMs: 1000, dhashHex: '00000000000000cd', word64: 0xcdn, hammingFromPrev: 18 },
        ],
      },
      detections: [{ label: 'document', confidence: 0.92, bbox: [10, 20, 120, 240] }],
      sam2Silhouettes: [{ maskId: 'mask-1', areaPx: 4200 }],
      depthAttachment: { modelId: DEPTH_MODEL_ID_V1, modelRevision: DEPTH_MODEL_REVISION_V1, width: 640, height: 360 },
    });

    expect(result.status).toBe('SEALED');
    expect(result.validation).toEqual({ valid: true, failures: [] });
    expect(result.plan.sections.map((s) => s.name)).toEqual([
      'dhashCorpusWordsLe',
      'keyframeMetadata',
      'detections',
      'sam2Silhouettes',
      'depthAttachment',
    ]);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);
  });

  it('rejects forbidden chainOfThought / hiddenThoughts / kv_cache keys before assembly', () => {
    expect(() =>
      sealVideoCvObservationPacketV1({
        planId: 'video-cv-plan:bad',
        packetKey: 'packet:video-frame-bad',
        sourceRevision: 'sha256:' + '2'.repeat(64),
        keyframeResult: { engine: 'ts-fallback', corpusWordsLe: new Uint8Array(8), keyframes: [] },
        detections: [{ label: 'person', chainOfThought: 'forbidden' }],
      }),
    ).toThrow(/FORBIDDEN_RUNTIME_STATE_KEY:chainOfThought/);
  });
});
