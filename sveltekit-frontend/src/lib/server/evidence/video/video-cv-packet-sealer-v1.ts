import { createHash } from 'node:crypto';
import {
  assembleParameterPlanV1,
  type AssemblySectionKindV1,
  type ParameterAssemblyPlanV1,
} from '../../atlas/parameter-assembly-plan-v1.js';
import {
  validatePacketAssemblyPlanV1,
  type PacketValidationResultV1,
} from '../../atlas/packet-validator-v1.js';
import type { SceneCutKeyframeResultV1 } from './dhash-keyframe-filter-v1.js';

const FORBIDDEN_REASONING_KEYS = new Set([
  'hiddenthoughts',
  'chainofthought',
  'kv_cache',
  'kvcache',
  'hidden_state',
  'hiddenstate',
  'device_ptr',
]);

function assertNoForbiddenKeys(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertNoForbiddenKeys);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_REASONING_KEYS.has(key.trim().toLowerCase())) {
        throw new Error(`FORBIDDEN_RUNTIME_STATE_KEY:${key}`);
      }
      assertNoForbiddenKeys(entry);
    }
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface VideoCvObservationSealInputV1 {
  planId: string;
  packetKey: string;
  sourceRevision: string;
  keyframeResult: SceneCutKeyframeResultV1;
  detections?: ReadonlyArray<Record<string, unknown>>;
  sam2Silhouettes?: ReadonlyArray<Record<string, unknown>>;
  depthAttachment?: Record<string, unknown>;
}

export interface VideoCvObservationSealResultV1 {
  schema: 'atlas.video-cv-packet-seal-result.v1';
  status: 'SEALED' | 'BLOCKED_PACKET_VALIDATION';
  plan: ParameterAssemblyPlanV1;
  validation: PacketValidationResultV1;
  resolvedBuffer: Uint8Array;
  canonicalAuthority: false;
  writesPerformed: false;
}

/**
 * Assemble and seal a video CV observation (dHash keyframes + optional YOLOX/SAM2/Depth spans)
 * through Gate I (`validatePacketAssemblyPlanV1` with `sealing: true`), rejecting hidden-thought keys.
 */
export function sealVideoCvObservationPacketV1(
  input: VideoCvObservationSealInputV1,
): VideoCvObservationSealResultV1 {
  assertNoForbiddenKeys(input.detections);
  assertNoForbiddenKeys(input.sam2Silhouettes);
  assertNoForbiddenKeys(input.depthAttachment);

  const encoder = new TextEncoder();
  const stagedSections: Array<{
    kind: AssemblySectionKindV1;
    name: string;
    bytes: Uint8Array;
  }> = [
    {
      kind: 'FEATURE_COLUMN',
      name: 'dhashCorpusWordsLe',
      bytes: input.keyframeResult.corpusWordsLe,
    },
    {
      kind: 'SOURCE_SPAN',
      name: 'keyframeMetadata',
      bytes: encoder.encode(
        JSON.stringify(
          input.keyframeResult.keyframes.map((k) => ({
            frameIndex: k.frameIndex,
            timestampMs: k.timestampMs,
            dhashHex: k.dhashHex,
            hammingFromPrev: k.hammingFromPrev,
          })),
        ),
      ),
    },
  ];

  if (input.detections) {
    stagedSections.push({
      kind: 'SOURCE_SPAN',
      name: 'detections',
      bytes: encoder.encode(JSON.stringify(input.detections)),
    });
  }
  if (input.sam2Silhouettes) {
    stagedSections.push({
      kind: 'SOURCE_SPAN',
      name: 'sam2Silhouettes',
      bytes: encoder.encode(JSON.stringify(input.sam2Silhouettes)),
    });
  }
  if (input.depthAttachment) {
    stagedSections.push({
      kind: 'SOURCE_SPAN',
      name: 'depthAttachment',
      bytes: encoder.encode(JSON.stringify(input.depthAttachment)),
    });
  }

  const plan = assembleParameterPlanV1({
    planId: input.planId,
    packetKeys: [input.packetKey],
    revisions: { [input.packetKey]: input.sourceRevision },
    alignmentBytes: 16,
    sections: stagedSections.map((section) => ({
      kind: section.kind,
      name: section.name,
      byteLength: section.bytes.byteLength,
      checksum: sha256Hex(section.bytes),
    })),
  });

  const resolvedBuffer = new Uint8Array(plan.totalByteLength);
  plan.sections.forEach((section, index) => {
    const bytes = stagedSections[index]?.bytes;
    if (bytes) resolvedBuffer.set(bytes, section.offset);
  });

  const ordinalMap = plan.packetKeys.map((_, idx) => idx);
  const validation = validatePacketAssemblyPlanV1(plan, {
    sealing: true,
    resolvedBuffer,
    expectedRevisions: { [input.packetKey]: input.sourceRevision },
    expectedOrdinalMap: ordinalMap,
    actualOrdinalMap: ordinalMap,
    requiredRepresentations: stagedSections.map((s) => s.name),
  });

  return {
    schema: 'atlas.video-cv-packet-seal-result.v1',
    status: validation.valid ? 'SEALED' : 'BLOCKED_PACKET_VALIDATION',
    plan,
    validation,
    resolvedBuffer,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
