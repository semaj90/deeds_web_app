import {
  buildHllRegisterKeys,
  type HllRedisAdapter,
} from './telemetry/atlas-hll-telemetry.js';

export const MAX_SOM_RADIX_CANDIDATES_V1 = 65_536;
export const MAX_SOM_BMU_ID_V1 = 399;

export type GanGateStateV1 = 'CREATED' | 'WIRED' | 'PROVEN' | 'BLOCKED' | 'DONE';

export interface SomTileSortEntryV1 {
  kmeansClusterId: number;
  somBmuId: number;
  candidateOrdinal: number;
  sourceIndex: number;
}

export interface AlignedSomTileSortEntryV1 extends SomTileSortEntryV1 {
  compositeKey: bigint;
}

export interface NapiAlignmentCheckV1 {
  aligned: boolean;
  byteOffset: number;
  byteLength: number;
  requiredAlignmentBytes: 8 | 16 | 256;
  reason: string | null;
}

export interface GanValidationHookResultV1 {
  schema: 'atlas.gan-validation-hook.v1';
  lane: 'service' | 'web_worker';
  state: GanGateStateV1;
  napiAlignment: NapiAlignmentCheckV1;
  radixSortedCount: number;
  radixFirstKeyHex: string | null;
  hllTelemetry: {
    monitoringOnly: true;
    exactDedupAuthority: false;
    workflowKey: string;
    symbolCountEstimate: number;
    sourceCountEstimate: number;
    pfaddAttemptedCount: number;
    pfaddConfirmedCount: number;
    pfaddChangedRegisterCount: number;
    pfaddFailedCount: number;
  };
  canonicalAuthority: false;
  writesPerformed: boolean;
}

/**
 * Verify N-API / WebGPU buffer alignment (8B uint64, 16B uniform, or 256B texture pitch).
 */
export function assertNapiBufferAlignmentV1(
  view: ArrayBufferView,
  requiredAlignmentBytes: 8 | 16 | 256 = 16,
): NapiAlignmentCheckV1 {
  const offsetAligned = view.byteOffset % requiredAlignmentBytes === 0;
  const lengthAligned = view.byteLength % requiredAlignmentBytes === 0;
  if (!offsetAligned) {
    return {
      aligned: false,
      byteOffset: view.byteOffset,
      byteLength: view.byteLength,
      requiredAlignmentBytes,
      reason: `NAPI_OFFSET_MISALIGNED:${view.byteOffset}%${requiredAlignmentBytes}`,
    };
  }
  if (!lengthAligned) {
    return {
      aligned: false,
      byteOffset: view.byteOffset,
      byteLength: view.byteLength,
      requiredAlignmentBytes,
      reason: `NAPI_LENGTH_MISALIGNED:${view.byteLength}%${requiredAlignmentBytes}`,
    };
  }
  return {
    aligned: true,
    byteOffset: view.byteOffset,
    byteLength: view.byteLength,
    requiredAlignmentBytes,
    reason: null,
  };
}

/**
 * Exact TypeScript/CPU oracle matching C++ `atlas::native::pack_som_radix_key`:
 * `[kmeans_cluster_id : 16][som_bmu_id : 16][candidate_ordinal : 32]`.
 */
export function packSomRadixKeyV1(
  kmeansClusterId: number,
  somBmuId: number,
  candidateOrdinal: number,
): bigint {
  if (!Number.isInteger(kmeansClusterId) || kmeansClusterId < 0 || kmeansClusterId > 0xffff) {
    throw new Error(`INVALID_KMEANS_CLUSTER_ID:${kmeansClusterId}`);
  }
  if (!Number.isInteger(somBmuId) || somBmuId < 0 || somBmuId > MAX_SOM_BMU_ID_V1) {
    throw new Error(`INVALID_SOM_BMU_ID:${somBmuId}`);
  }
  if (!Number.isInteger(candidateOrdinal) || candidateOrdinal < 0 || candidateOrdinal > 0xffff_ffff) {
    throw new Error(`INVALID_CANDIDATE_ORDINAL:${candidateOrdinal}`);
  }
  return (
    (BigInt(kmeansClusterId) << 48n) |
    (BigInt(somBmuId) << 32n) |
    BigInt(candidateOrdinal)
  );
}

/**
 * Deterministic 8-pass (8-bit LSD) radix sort matching `packages/atlas-native-core/include/radix_sort.hpp`.
 */
export function radixSortSomEntriesV1(
  entries: ReadonlyArray<SomTileSortEntryV1>,
): AlignedSomTileSortEntryV1[] {
  if (entries.length > MAX_SOM_RADIX_CANDIDATES_V1) {
    throw new Error(`MAX_SOM_RADIX_CANDIDATES_EXCEEDED:${entries.length}`);
  }
  let buf: AlignedSomTileSortEntryV1[] = entries.map((e) => ({
    ...e,
    compositeKey: packSomRadixKeyV1(e.kmeansClusterId, e.somBmuId, e.candidateOrdinal),
  }));
  let tmp = new Array<AlignedSomTileSortEntryV1>(buf.length);

  for (let pass = 0; pass < 8; pass += 1) {
    const shift = BigInt(pass * 8);
    const counts = new Int32Array(256);
    for (let i = 0; i < buf.length; i += 1) {
      const bucket = Number((buf[i]!.compositeKey >> shift) & 0xffn);
      counts[bucket] += 1;
    }
    let offset = 0;
    for (let b = 0; b < 256; b += 1) {
      const c = counts[b]!;
      counts[b] = offset;
      offset += c;
    }
    for (let i = 0; i < buf.length; i += 1) {
      const item = buf[i]!;
      const bucket = Number((item.compositeKey >> shift) & 0xffn);
      tmp[counts[bucket]++] = item;
    }
    const swap = buf;
    buf = tmp;
    tmp = swap;
  }
  return buf;
}

export async function runGanValidationHookV1(input: {
  lane: 'service' | 'web_worker';
  namespace: string;
  windowId: string;
  workflowId: string;
  bufferView: ArrayBufferView;
  requiredAlignmentBytes?: 8 | 16 | 256;
  somEntries: ReadonlyArray<SomTileSortEntryV1>;
  symbolIds: ReadonlyArray<string>;
  sourceRefs: ReadonlyArray<string>;
  hllAdapter?: HllRedisAdapter;
}): Promise<GanValidationHookResultV1> {
  const napiAlignment = assertNapiBufferAlignmentV1(
    input.bufferView,
    input.requiredAlignmentBytes ?? 16,
  );
  const sorted = napiAlignment.aligned ? radixSortSomEntriesV1(input.somEntries) : [];

  const keys = buildHllRegisterKeys(input.namespace, input.windowId);
  let symbolCountEstimate = new Set(input.symbolIds).size;
  let sourceCountEstimate = new Set(input.sourceRefs).size;
  let pfaddAttemptedCount = 0;
  let pfaddConfirmedCount = 0;
  let pfaddChangedRegisterCount = 0;
  let pfaddFailedCount = 0;

  async function safePfadd(key: string, ...elements: string[]): Promise<boolean> {
    if (!input.hllAdapter) return false;
    pfaddAttemptedCount += 1;
    try {
      const changed = await input.hllAdapter.pfadd(key, ...elements);
      pfaddConfirmedCount += 1;
      if (Number(changed) > 0) pfaddChangedRegisterCount += 1;
      return true;
    } catch {
      pfaddFailedCount += 1;
      return false;
    }
  }

  if (input.hllAdapter) {
    await safePfadd(keys.workflowHllKey, input.workflowId);
    if (input.symbolIds.length > 0) {
      if (await safePfadd(keys.symbolHllKey, ...input.symbolIds)) {
        try {
          symbolCountEstimate = await input.hllAdapter.pfcount(keys.symbolHllKey);
        } catch {
          // Keep local distinct count fallback if pfcount fails.
        }
      }
    }
    if (input.sourceRefs.length > 0) {
      if (await safePfadd(keys.sourceHllKey, ...input.sourceRefs)) {
        try {
          sourceCountEstimate = await input.hllAdapter.pfcount(keys.sourceHllKey);
        } catch {
          // Keep local distinct count fallback if pfcount fails.
        }
      }
    }
  }

  // Alignment and deterministic sorting prove only this helper's local behavior.
  // Live execution must be established by an independent execution owner, never a boolean input.
  const state: GanGateStateV1 = napiAlignment.aligned ? 'WIRED' : 'BLOCKED';

  return {
    schema: 'atlas.gan-validation-hook.v1',
    lane: input.lane,
    state,
    napiAlignment,
    radixSortedCount: sorted.length,
    radixFirstKeyHex: sorted[0] ? `0x${sorted[0].compositeKey.toString(16).padStart(16, '0')}` : null,
    hllTelemetry: {
      monitoringOnly: true,
      exactDedupAuthority: false,
      workflowKey: keys.workflowHllKey,
      symbolCountEstimate,
      sourceCountEstimate,
      pfaddAttemptedCount,
      pfaddConfirmedCount,
      pfaddChangedRegisterCount,
      pfaddFailedCount,
    },
    canonicalAuthority: false,
    writesPerformed: pfaddConfirmedCount > 0,
  };
}
