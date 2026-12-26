import { describe, expect, it } from 'vitest';
import {
	buildStylizedVideoProvenanceV1,
	packSourcePlane2BitV1,
	SOURCE_PLANE_INFERRED_V1,
	SOURCE_PLANE_OBSERVED_V1,
	SOURCE_PLANE_SYNTHETIC_V1,
	SOURCE_PLANE_UNKNOWN_V1,
	unpackSourcePlane2BitV1,
	type SourcePlaneCodeV1,
} from './provenance-plane-v1.js';

const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;

describe('provenance-plane-v1', () => {
	it('packs 10,000 object source classes into exactly 2,500 bytes (LSB0)', () => {
		const codes: SourcePlaneCodeV1[] = Array.from(
			{ length: 10_000 },
			(_, i) => (i % 4 === 3 ? SOURCE_PLANE_INFERRED_V1 : (i % 3) as SourcePlaneCodeV1),
		);
		const bindings = new Map<number, { evidenceId: string; evidenceRevision: string }>();
		codes.forEach((c, i) => {
			if (c === SOURCE_PLANE_OBSERVED_V1) {
				bindings.set(i, { evidenceId: `ev-${i}`, evidenceRevision: 'rev-1' });
			}
		});
		const packed = packSourcePlane2BitV1(codes, bindings);
		expect(packed.packedBytes).toBe(2500);
		expect(packed.canonicalAuthority).toBe(false);
		expect(unpackSourcePlane2BitV1(packed.packedBlob, 10_000)).toEqual(codes);
	});

	it('fails closed when an OBSERVED_BOUND ordinal lacks an evidence binding', () => {
		expect(() =>
			packSourcePlane2BitV1(
				[SOURCE_PLANE_UNKNOWN_V1, SOURCE_PLANE_SYNTHETIC_V1, SOURCE_PLANE_OBSERVED_V1],
				new Map(),
			),
		).toThrow(/OBSERVED_BOUND_MISSING_EVIDENCE_BINDING:ordinal=2/);
	});

	it('builds an immutable 13-field DERIVED_STYLIZED_VIDEO provenance envelope', () => {
		const env = buildStylizedVideoProvenanceV1({
			source_asset_id: 'exh-004',
			source_sha256: SHA_A,
			source_revision: 'rev-2',
			source_stream_index: 0,
			source_time_base: '1/90000',
			input_pts_range: [0, 90000],
			ffmpeg_build_id: 'ffmpeg-8.0',
			filtergraph_canonical: 'palettegen,paletteuse',
			output_codec: 'h264',
			output_sha256: SHA_B,
			created_by_pipeline_revision: 'psw-16-v1',
		});
		expect(env.derivation_kind).toBe('DERIVED_STYLIZED_VIDEO');
		expect(env.evidence_authority).toBe('NON_AUTHORITATIVE_VISUALIZATION');
		expect(() =>
			buildStylizedVideoProvenanceV1({ ...env, source_sha256: 'bad' }),
		).toThrow(/INVALID_SOURCE_SHA256/);
	});
});
