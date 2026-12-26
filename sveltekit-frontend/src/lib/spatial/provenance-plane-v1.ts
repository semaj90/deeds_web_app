/**
 * Packet-parallel 2-bit source provenance plane & media derivation envelope (v1).
 *
 * Leaves the frozen 32-byte `BuildingDescriptor32B_v1` layout completely untouched:
 *   - 10,000 objects × 2 bits / 8 = 2,500 bytes (LSB0 via `packSpatialMatrixV1`)
 *   - `0b00` UNKNOWN
 *   - `0b01` SYNTHETIC_PLACEHOLDER
 *   - `0b10` INFERRED_RECONSTRUCTION
 *   - `0b11` OBSERVED_BOUND (MUST resolve in sparse evidence dictionary)
 *
 * Plus the 13-field `DERIVED_STYLIZED_VIDEO` provenance envelope (PSW-15/16)
 * and the 4 independent memory counters.
 */
import { packSpatialMatrixV1, unpackSpatialMatrixV1 } from './chr3d-world-tile-codec-v1.js';

export const SOURCE_PLANE_UNKNOWN_V1 = 0b00;
export const SOURCE_PLANE_SYNTHETIC_V1 = 0b01;
export const SOURCE_PLANE_INFERRED_V1 = 0b10;
export const SOURCE_PLANE_OBSERVED_V1 = 0b11;

export type SourcePlaneCodeV1 = 0 | 1 | 2 | 3;

export type MediaDerivationKindV1 =
	| 'ORIGINAL'
	| 'DERIVED_STYLIZED_VIDEO'
	| 'DERIVED_RECONSTRUCTION'
	| 'DERIVED_VISUALIZATION'
	| 'SYNTHETIC_PLACEHOLDER'
	| 'GENERATED';

export interface EvidenceBindingEntryV1 {
	evidenceId: string;
	evidenceRevision: string;
}

/**
 * Pack a parallel 2-bit source provenance plane (LSB0) and fail closed if any
 * `OBSERVED_BOUND` ordinal lacks a resolved sparse evidence dictionary entry.
 */
export function packSourcePlane2BitV1(
	codes: readonly SourcePlaneCodeV1[],
	evidenceBindings: ReadonlyMap<number, EvidenceBindingEntryV1>,
) {
	for (let i = 0; i < codes.length; i++) {
		const c = codes[i];
		if (c === SOURCE_PLANE_OBSERVED_V1) {
			const binding = evidenceBindings.get(i);
			if (!binding || !binding.evidenceId.trim() || !binding.evidenceRevision.trim()) {
				throw new Error(`OBSERVED_BOUND_MISSING_EVIDENCE_BINDING:ordinal=${i}`);
			}
		}
	}
	const packedBlob = packSpatialMatrixV1(codes, {
		width: codes.length,
		height: 1,
		bitsPerCell: 2,
	});
	return {
		schema: 'atlas.chr3d-source-plane-2bit.v1' as const,
		objectCount: codes.length,
		packedBytes: packedBlob.byteLength,
		packedBlob,
		canonicalAuthority: false as const,
	};
}

export function unpackSourcePlane2BitV1(blob: Uint8Array, objectCount: number): SourcePlaneCodeV1[] {
	return unpackSpatialMatrixV1(blob, {
		width: objectCount,
		height: 1,
		bitsPerCell: 2,
	}) as SourcePlaneCodeV1[];
}

export interface StylizedVideoProvenanceEnvelopeV1 {
	source_asset_id: string;
	source_sha256: string;
	source_revision: string;
	source_stream_index: number;
	source_time_base: string;
	input_pts_range: readonly [number, number];
	derivation_kind: 'DERIVED_STYLIZED_VIDEO';
	ffmpeg_build_id: string;
	filtergraph_canonical: string;
	output_codec: string;
	output_sha256: string;
	created_by_pipeline_revision: string;
	evidence_authority: 'NON_AUTHORITATIVE_VISUALIZATION';
}

export function buildStylizedVideoProvenanceV1(
	input: Omit<StylizedVideoProvenanceEnvelopeV1, 'derivation_kind' | 'evidence_authority'>,
): StylizedVideoProvenanceEnvelopeV1 {
	if (!/^sha256:[a-f0-9]{64}$/.test(input.source_sha256)) {
		throw new Error('INVALID_SOURCE_SHA256');
	}
	if (!/^sha256:[a-f0-9]{64}$/.test(input.output_sha256)) {
		throw new Error('INVALID_OUTPUT_SHA256');
	}
	return Object.freeze({
		...input,
		derivation_kind: 'DERIVED_STYLIZED_VIDEO',
		evidence_authority: 'NON_AUTHORITATIVE_VISUALIZATION',
	});
}

/** Four independent memory counters (never conflate encoded packet size with GPU allocation). */
export interface IndependentMemoryCountersV1 {
	portable_packet_encoded_bytes: number;
	decoded_cpu_bytes: number;
	gpu_logical_allocation_bytes: number;
	peak_scratch_bytes: number;
}
