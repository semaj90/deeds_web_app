import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildAceContextPacketV1, type AceContextPacketV1 } from '../agentic/hermes-adaptive-pipeline-v1.js';
import { filterNesLutMask } from '../../gpu/simdjson-bridge.js';
import { loadAtlasNativeCoreAddon } from '../fsm/nes-fsm-native-runtime-v1.js';
import { selectTopKDaryV1 } from './dary-topk-heap-v1.js';
import {
  buildPg18ByteRangeOverlapV1,
  buildPg18LineRangeOverlapV1,
  type Pg18RangePredicateV1,
} from './pg18-range-overlap-query-v1.js';

/**
 * End-to-end binary / LUT / N-API / D-ary / PG18-range / ACE JSON packet synthesizer.
 *
 * Strictly matches Python `python/atlas_graph_runtime/packed_feature_block_v1.py` (`PFB1`):
 *   Header `<4sIIIIBBBBQQ32s32s` = 104 bytes little-endian
 *   Bit order: LSB0 (unused tail bits strictly zero)
 *   Nibble order: low-then-high (unused high nibble strictly zero)
 *   Integer endianness: little-endian
 *
 * Reuses existing owners:
 *   - `loadAtlasNativeCoreAddon` (`packages/atlas-native-core/build/Release/atlas_native_core.node`)
 *   - `buildAceContextPacketV1` (`hermes-adaptive-pipeline-v1.ts`, NES-LUT sanitized)
 *   - `selectTopKDaryV1` (`d=4` bounded min-heap)
 *   - `buildPg18LineRangeOverlapV1` / `buildPg18ByteRangeOverlapV1` (zero DDL)
 *
 * Never persists hidden thoughts, KV cache, or raw tensors.
 * Always emits `canonicalAuthority: false` and `writesPerformed: false`.
 */

export const PFB1_MAGIC = 'PFB1';
export const PFB1_SCHEMA_VERSION = 1;
export const PFB1_HEADER_BYTES = 104;

const sha256Bytes = (buf: Uint8Array) => createHash('sha256').update(buf).digest();
const sha256Hex = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');

export function packBitsLsb0V1(bits: readonly (boolean | 0 | 1)[]): Buffer {
  const out = Buffer.alloc(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i += 1) {
    const bit = bits[i];
    if (bit !== true && bit !== false && bit !== 0 && bit !== 1) {
      throw new Error(`PFB1_INVALID_BIT_AT:${i}`);
    }
    if (bit === true || bit === 1) {
      out[i >> 3]! |= 1 << (i & 7);
    }
  }
  return out;
}

export function packNibblesLowThenHighV1(nibbles: readonly number[]): Buffer {
  const out = Buffer.alloc(Math.ceil(nibbles.length / 2));
  for (let i = 0; i < nibbles.length; i += 1) {
    const val = nibbles[i]!;
    if (!Number.isSafeInteger(val) || val < 0 || val > 15) {
      throw new Error(`PFB1_INVALID_NIBBLE_AT:${i}:${val}`);
    }
    if ((i & 1) === 0) {
      out[i >> 1]! = val & 0x0f;
    } else {
      out[i >> 1]! |= (val & 0x0f) << 4;
    }
  }
  return out;
}

/**
 * Concatenate low-then-high nibble streams. An odd-length part leaves a free high nibble, so the
 * bytes cannot simply be appended: every later nibble moves half a byte.
 */
export function concatNibbleStreamsV1(parts: readonly { bytes: Uint8Array; count: number }[]): { bytes: Buffer; count: number } {
	let total = 0;
	for (const [index, { bytes, count }] of parts.entries()) {
		if (!Number.isSafeInteger(count) || count < 0 || bytes.length !== Math.ceil(count / 2)) {
			throw new Error(`PFB1_INVALID_NIBBLE_STREAM_LENGTH:${index}`);
		}
		if (count & 1 && bytes[bytes.length - 1]! >> 4) throw new Error(`PFB1_NONZERO_UNUSED_NIBBLE:${index}`);
		total += count;
	}
	const out = Buffer.alloc(Math.ceil(total / 2));
	let at = 0;
	for (const { bytes, count } of parts) {
		if ((at & 1) === 0) {
			out.set(bytes, at >> 1);
			at += count;
			continue;
		}
		for (let i = 0; i < count; i += 1, at += 1) {
			const value = (bytes[i >> 1]! >> ((i & 1) * 4)) & 0x0f;
			out[at >> 1]! |= value << ((at & 1) * 4);
		}
	}
	return { bytes: out, count: total };
}

export function packPfb1BlockV1(input: {
  featureMapRev: number;
  candidateCount: number;
  featureCount: number;
  bits: readonly (boolean | 0 | 1)[];
  nibbles: readonly number[];
}): Buffer {
  const capacity = input.candidateCount * input.featureCount;
  if (!Number.isSafeInteger(input.featureMapRev) || input.featureMapRev < 0) {
    throw new Error('PFB1_INVALID_FEATURE_MAP_REV');
  }
  if (input.bits.length > capacity || input.nibbles.length > capacity) {
    throw new Error('PFB1_LOGICAL_COUNT_EXCEEDS_CAPACITY');
  }

  const maskBytes = packBitsLsb0V1(input.bits);
  const nibbleBytes = packNibblesLowThenHighV1(input.nibbles);
  const maskHash = sha256Bytes(maskBytes);
  const nibbleHash = sha256Bytes(nibbleBytes);

  const header = Buffer.alloc(PFB1_HEADER_BYTES);
  header.write(PFB1_MAGIC, 0, 4, 'ascii');
  header.writeUInt32LE(PFB1_SCHEMA_VERSION, 4);
  header.writeUInt32LE(input.featureMapRev, 8);
  header.writeUInt32LE(input.candidateCount, 12);
  header.writeUInt32LE(input.featureCount, 16);
  header.writeUInt8(0, 20); // BIT_ORDER_LSB0
  header.writeUInt8(0, 21); // NIBBLE_ORDER_LOW_THEN_HIGH
  header.writeUInt8(0, 22); // INTEGER_ENDIAN_LITTLE
  header.writeUInt8(0, 23); // reserved
  header.writeBigUInt64LE(BigInt(input.bits.length), 24);
  header.writeBigUInt64LE(BigInt(input.nibbles.length), 32);
  maskHash.copy(header, 40);
  nibbleHash.copy(header, 72);

  return Buffer.concat([header, maskBytes, nibbleBytes]);
}

export interface DecodedPfb1BlockV1 {
  featureMapRev: number;
  candidateCount: number;
  featureCount: number;
  logicalBitCount: number;
  nibbleCount: number;
  bits: number[];
  nibbles: number[];
  tailBitsZeroed: true;
  highNibbleZeroed: true;
  blockSha256: string;
}

export function decodePfb1BlockV1(
  blob: Uint8Array,
  expectedFeatureMapRev?: number,
): DecodedPfb1BlockV1 {
  const buf = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  if (buf.length < PFB1_HEADER_BYTES) throw new Error('PFB1_HEADER_TRUNCATED');

  const magic = buf.subarray(0, 4).toString('ascii');
  const schemaVersion = buf.readUInt32LE(4);
  const featureMapRev = buf.readUInt32LE(8);
  const candidateCount = buf.readUInt32LE(12);
  const featureCount = buf.readUInt32LE(16);
  const bitOrder = buf.readUInt8(20);
  const nibbleOrder = buf.readUInt8(21);
  const endian = buf.readUInt8(22);
  const logicalBitCount = Number(buf.readBigUInt64LE(24));
  const nibbleCount = Number(buf.readBigUInt64LE(32));
  const maskHash = buf.subarray(40, 72);
  const nibbleHash = buf.subarray(72, 104);

  if (magic !== PFB1_MAGIC || schemaVersion !== PFB1_SCHEMA_VERSION) {
    throw new Error('PFB1_INVALID_MAGIC_OR_VERSION');
  }
  if (bitOrder !== 0 || nibbleOrder !== 0 || endian !== 0) {
    throw new Error('PFB1_UNSUPPORTED_ENCODING_FLAGS');
  }
  if (expectedFeatureMapRev !== undefined && featureMapRev !== expectedFeatureMapRev) {
    throw new Error('PFB1_FEATURE_MAP_REV_MISMATCH');
  }
  if (logicalBitCount > candidateCount * featureCount || nibbleCount > candidateCount * featureCount) {
    throw new Error('PFB1_LOGICAL_COUNT_EXCEEDS_CAPACITY');
  }

  const maskByteLen = Math.ceil(logicalBitCount / 8);
  const nibbleByteLen = Math.ceil(nibbleCount / 2);
  const expectedLen = PFB1_HEADER_BYTES + maskByteLen + nibbleByteLen;
  if (buf.length !== expectedLen) {
    throw new Error(`PFB1_PAYLOAD_LENGTH_MISMATCH:${buf.length}!=${expectedLen}`);
  }

  const maskBytes = buf.subarray(PFB1_HEADER_BYTES, PFB1_HEADER_BYTES + maskByteLen);
  const nibbleBytes = buf.subarray(PFB1_HEADER_BYTES + maskByteLen);

  const remBits = logicalBitCount % 8;
  if (remBits !== 0 && maskBytes.length > 0 && (maskBytes[maskBytes.length - 1]! >> remBits) !== 0) {
    throw new Error('PFB1_DIRTY_BITSET_TAIL');
  }
  if (nibbleCount % 2 === 1 && nibbleBytes.length > 0 && (nibbleBytes[nibbleBytes.length - 1]! & 0xf0) !== 0) {
    throw new Error('PFB1_DIRTY_HIGH_NIBBLE');
  }
  if (!sha256Bytes(maskBytes).equals(maskHash)) throw new Error('PFB1_MASK_SHA256_MISMATCH');
  if (!sha256Bytes(nibbleBytes).equals(nibbleHash)) throw new Error('PFB1_NIBBLE_SHA256_MISMATCH');

  const bits: number[] = [];
  for (let i = 0; i < logicalBitCount; i += 1) {
    bits.push((maskBytes[i >> 3]! >> (i & 7)) & 1);
  }
  const nibbles: number[] = [];
  for (let i = 0; i < nibbleCount; i += 1) {
    const byte = nibbleBytes[i >> 1]!;
    nibbles.push((i & 1) === 0 ? byte & 0x0f : (byte >> 4) & 0x0f);
  }

  return {
    featureMapRev,
    candidateCount,
    featureCount,
    logicalBitCount,
    nibbleCount,
    bits,
    nibbles,
    tailBitsZeroed: true,
    highNibbleZeroed: true,
    blockSha256: sha256Hex(buf),
  };
}

export const SynthesisCandidateInputV1Schema = z.object({
  candidateOrdinal: z.number().int().min(0),
  canonicalId: z.string().min(1),
  sourceRef: z.string().min(1),
  eligible: z.boolean(),
  nesLutByte: z.number().int().min(0).max(15),
  nibbleScore: z.number().int().min(0).max(15),
  kmeansClusterId: z.number().int().min(0).max(65535),
  somBmuId: z.number().int().min(0).max(65535),
  semanticScore: z.number().finite(),
  evidenceExcerpt: z.string(),
  hamming128: z.instanceof(Uint8Array).refine((u) => u.byteLength === 16, 'EXPECTED_16_BYTES').optional(),
}).strict();

export type SynthesisCandidateInputV1 = z.infer<typeof SynthesisCandidateInputV1Schema>;

export interface EndToEndBinaryAceResultV1 {
  readonly schema: 'atlas.binary-ace-synthesis-result.v1';
  readonly nativeBackend: 'atlas_native_core_napi' | 'js_oracle';
  readonly nesLutFilterBackend: 'avx2' | 'scalar' | 'js_oracle' | null;
  readonly nesLutMatchedIndices: number[] | null;
  readonly radixOrderedOrdinals: number[];
  readonly hammingDistances: number[] | null;
  readonly pfb1Hex: string;
  readonly pfb1Sha256: string;
  readonly pfb1ByteLength: number;
  readonly pfb1Verified: DecodedPfb1BlockV1;
  readonly topK: Array<{
    candidateOrdinal: number;
    canonicalId: string;
    sourceRef: string;
    score: number;
    nesLutByte: number;
    nibbleScore: number;
  }>;
  readonly pg18RangePredicate: Pg18RangePredicateV1 | null;
  readonly aceContextPacket: AceContextPacketV1;
  readonly canonicalAuthority: false;
  readonly writesPerformed: false;
  readonly hiddenThoughtsPersisted: false;
  readonly kvCachePersisted: false;
}

interface OptionalNativeBindings {
  radixSortSomCandidateIndicesV1?: (
    clusters: Uint16Array,
    somCells: Uint16Array,
    ordinals: Uint32Array,
  ) => Uint32Array;
  scoreHamming128Batch?: (
    query: Uint8Array,
    candidates: Uint8Array,
  ) => { distances: Uint16Array | Uint8Array | Uint32Array };
}

function tryLoadNativeBindings(): OptionalNativeBindings | null {
  try {
    return loadAtlasNativeCoreAddon().addon as unknown as OptionalNativeBindings;
  } catch {
    return null;
  }
}

function popcountByte(b: number): number {
  let x = b & 0xff;
  let c = 0;
  while (x) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

export function runEndToEndBinaryAceSynthesisV1(input: {
  runId: string;
  conceptId: string;
  featureMapRev: number;
  featureCount?: number;
  candidates: readonly SynthesisCandidateInputV1[];
  topK: number;
  daryArity?: number;
  nesLutDomainMask?: number;
  queryHamming128?: Uint8Array;
  lineRange?: { startLine: number; endLine: number };
  byteRange?: { startByte: number; endByte: number };
  preferNative?: boolean;
}): EndToEndBinaryAceResultV1 {
  const candidates = input.candidates.map((c) => SynthesisCandidateInputV1Schema.parse(c));
  if (candidates.length === 0) throw new Error('SYNTHESIS_CANDIDATES_EMPTY');

  const native = input.preferNative === false ? null : tryLoadNativeBindings();
  const useNativeRadix = typeof native?.radixSortSomCandidateIndicesV1 === 'function';

  // 1. Radix order by (kmeansClusterId, somBmuId, candidateOrdinal)
  const clusters = Uint16Array.from(candidates.map((c) => c.kmeansClusterId));
  const somCells = Uint16Array.from(candidates.map((c) => c.somBmuId));
  const ordinals = Uint32Array.from(candidates.map((c) => c.candidateOrdinal));

  let radixIndices: number[];
  if (useNativeRadix) {
    radixIndices = Array.from(native!.radixSortSomCandidateIndicesV1!(clusters, somCells, ordinals));
  } else {
    radixIndices = candidates
      .map((_, i) => i)
      .sort((a, b) =>
        (clusters[a]! - clusters[b]!)
        || (somCells[a]! - somCells[b]!)
        || (ordinals[a]! - ordinals[b]!));
  }
  const radixOrderedOrdinals = radixIndices.map((idx) => candidates[idx]!.candidateOrdinal);

  // 2. Optional Hamming-128 batch distance via real N-API C++ addon
  let hammingDistances: number[] | null = null;
  let usedNativeHamming = false;
  if (input.queryHamming128) {
    if (input.queryHamming128.byteLength !== 16) throw new Error('HAMMING128_QUERY_LENGTH_INVALID');
    if (candidates.some((c) => !c.hamming128)) throw new Error('HAMMING128_CANDIDATE_SIGNATURE_MISSING');
    const packed = Buffer.concat(candidates.map((c) => Buffer.from(c.hamming128!)));
    if (typeof native?.scoreHamming128Batch === 'function') {
      hammingDistances = Array.from(native.scoreHamming128Batch(input.queryHamming128, packed).distances);
      usedNativeHamming = true;
    } else {
      hammingDistances = candidates.map((c) => {
        let dist = 0;
        for (let i = 0; i < 16; i += 1) {
          dist += popcountByte(input.queryHamming128![i]! ^ c.hamming128![i]!);
        }
        return dist;
      });
    }
  }

  // 3. Optional hardware AVX2 NES-LUT domain mask filter via tensorrt_bridge.node
  let nesLutFilterBackend: 'avx2' | 'scalar' | 'js_oracle' | null = null;
  let nesLutMatchedIndices: number[] | null = null;
  let nesLutAllowedSet: Set<number> | null = null;
  if (input.nesLutDomainMask !== undefined) {
    const lutBytes = Uint8Array.from(candidates.map((c) => c.nesLutByte));
    const filtered = filterNesLutMask(lutBytes, input.nesLutDomainMask, input.preferNative === false ? 'scalar' : 'auto');
    nesLutFilterBackend = filtered.backend;
    nesLutMatchedIndices = Array.from(filtered.indices);
    nesLutAllowedSet = new Set(nesLutMatchedIndices);
  }

  // 4. Pack LSB0 eligibility bits + 4-bit nibble scores into exact 104B-header PFB1 LE binary
  const effectiveEligible = candidates.map((c, idx) =>
    Boolean(c.eligible && (nesLutAllowedSet === null || nesLutAllowedSet.has(idx))));
  const pfb1 = packPfb1BlockV1({
    featureMapRev: input.featureMapRev,
    candidateCount: candidates.length,
    featureCount: input.featureCount ?? 1,
    bits: effectiveEligible,
    nibbles: candidates.map((c) => c.nibbleScore),
  });
  const pfb1Verified = decodePfb1BlockV1(pfb1, input.featureMapRev);

  // 5. Bounded D-ary (d=4) Top-K selection over eligible candidates
  const scoredEligible = candidates
    .map((c, idx) => ({
      ...c,
      eligible: effectiveEligible[idx]!,
      score: hammingDistances
        ? c.semanticScore + (1 - hammingDistances[idx]! / 128) * 0.1 + (c.nibbleScore / 15) * 0.05
        : c.semanticScore + (c.nibbleScore / 15) * 0.05,
    }))
    .filter((c) => c.eligible);

  const topK = selectTopKDaryV1(scoredEligible, {
    k: input.topK,
    arity: input.daryArity ?? 4,
  }).map((item) => ({
    candidateOrdinal: item.candidateOrdinal,
    canonicalId: item.canonicalId,
    sourceRef: item.sourceRef,
    score: Number(item.score.toFixed(6)),
    nesLutByte: item.nesLutByte,
    nibbleScore: item.nibbleScore,
  }));

  // 5. Dynamic PG18 range-overlap predicate (zero DDL required)
  let pg18RangePredicate: Pg18RangePredicateV1 | null = null;
  if (input.byteRange) {
    pg18RangePredicate = buildPg18ByteRangeOverlapV1({
      table: 'atlas_ast_nodes_v2',
      startByte: input.byteRange.startByte,
      endByte: input.byteRange.endByte,
    });
  } else if (input.lineRange) {
    pg18RangePredicate = buildPg18LineRangeOverlapV1({
      table: 'codebase_chunk_index',
      startLine: input.lineRange.startLine,
      endLine: input.lineRange.endLine,
    });
  }

  // 6. Synthesize NES-LUT-sanitized descriptor ACE JSON packet via existing owner
  const primary = topK[0];
  const rawEvidence = [
    `PFB1_SHA256=${pfb1Verified.blockSha256}`,
    `RADIX_ORDINALS=${radixOrderedOrdinals.join(',')}`,
    ...topK.map((item) =>
      `CAND=${item.canonicalId} LUT=${item.nesLutByte} NIB=${item.nibbleScore} SCORE=${item.score}`),
    ...candidates.filter((c) => c.eligible).map((c) => c.evidenceExcerpt),
  ].join('\n');

  const aceContextPacket = buildAceContextPacketV1({
    runId: input.runId,
    sourceRef: primary?.sourceRef ?? candidates[0]!.sourceRef,
    conceptId: input.conceptId,
    confidenceScore: 0,
    rawEvidence,
  });

  return {
    schema: 'atlas.binary-ace-synthesis-result.v1',
    nativeBackend: useNativeRadix && (!input.queryHamming128 || usedNativeHamming)
      ? 'atlas_native_core_napi'
      : 'js_oracle',
    nesLutFilterBackend,
    nesLutMatchedIndices,
    radixOrderedOrdinals,
    hammingDistances,
    pfb1Hex: pfb1.toString('hex'),
    pfb1Sha256: pfb1Verified.blockSha256,
    pfb1ByteLength: pfb1.length,
    pfb1Verified,
    topK,
    pg18RangePredicate,
    aceContextPacket,
    canonicalAuthority: false,
    writesPerformed: false,
    hiddenThoughtsPersisted: false,
    kvCachePersisted: false,
  };
}
