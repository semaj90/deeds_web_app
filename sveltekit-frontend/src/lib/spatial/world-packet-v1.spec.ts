// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	SOURCE_CLASS_INFERRED_V1,
	SOURCE_CLASS_OBSERVED_V1,
	SOURCE_CLASS_SYNTHETIC_V1,
	WORLD_PACKET_MAX_BYTES_V1
} from './chr3d-world-tile-codec-v1.js';
import {
	PSW02_DECISIONS_V1,
	UNBOUND_EVIDENCE_ORDINAL_V1,
	assembleWorldPacketV1,
	decodeEvidenceDictV1,
	decodeFootprintStreamV1,
	decodeWorldPacketV1,
	encodeEvidenceDictV1,
	encodeFootprintStreamV1,
	mapArtifactFootprintsToPsw1V1,
	simplifyFootprintRingV1
} from './world-packet-v1.js';

const VALID_SHA = 'a'.repeat(64);

describe('world-packet-v1 (PSW-02, PSW-06, PSW-07, PSW-08)', () => {
	it('freezes PSW-02 decisions and round-trips a complete PSW1 packet with SHA-256 parity', () => {
		expect(PSW02_DECISIONS_V1).toMatchObject({
			targetBytes: 1_000_000,
			maxBytes: WORLD_PACKET_MAX_BYTES_V1,
			tileIndexSigned: true,
			localOffsetSigned: false,
			sourceClassByteOffset: 19
		});

		const assembled = assembleWorldPacketV1({
			anchorLatDeg: 37.7749,
			anchorLonDeg: -122.4194,
			tileWidthM: 100,
			quantBits: 16,
			grids: [
				{ layerId: 1, width: 4, height: 4, bitsPerCell: 4, cells: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] }
			],
			buildings: [
				{
					buildingId: 101,
					tileX: -2,
					tileY: 3,
					localXMm: 12000,
					localZMm: 24000,
					heightCm: 850,
					floors: 2,
					roofArchetype: 1,
					facadeDictId: 4,
					paletteId: 2,
					sourceClass: SOURCE_CLASS_OBSERVED_V1,
					yawQ16: 16384,
					roomTemplateId: 0,
					seed: 42,
					evidenceOrdinal: 0
				},
				{
					buildingId: 102,
					tileX: 0,
					tileY: 0,
					localXMm: 5000,
					localZMm: 5000,
					heightCm: 420,
					floors: 1,
					roofArchetype: 0,
					facadeDictId: 0,
					paletteId: 1,
					sourceClass: SOURCE_CLASS_SYNTHETIC_V1,
					yawQ16: 0,
					roomTemplateId: 0,
					seed: 99
				}
			],
			footprints: [
				{
					buildingId: 101,
					// Includes a collinear midpoint simplified out under 0.05 m tolerance
					ringXZ: [[0, 0], [5, 0.01], [10, 0], [10, 8], [0, 8], [0, 0]]
				}
			],
			evidenceDict: [
				{ ordinal: 0, evidenceId: 'ev-exhibit-01', sourceRevision: 'rev-1', contentSha256: VALID_SHA }
			]
		});

		expect(assembled.withinTargetBudget).toBe(true);
		const decoded = decodeWorldPacketV1(assembled.bytes);
		expect(decoded.payloadSha256).toBe(assembled.payloadSha256);
		expect(decoded.sourceClassCounts).toEqual({ synthetic: 1, inferred: 0, observed: 1 });
		expect(decoded.buildings[0]!.tileX).toBe(-2); // signed i16 verified
		expect(decoded.buildings[0]!.evidenceOrdinal).toBe(0);
		expect(decoded.buildings[1]!.evidenceOrdinal).toBe(UNBOUND_EVIDENCE_ORDINAL_V1);
		expect(decoded.grids[0]!.cells).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
		expect(decoded.footprints[0]!.ringXZ).toHaveLength(4); // simplified from closed 6-pt ring
		expect(decoded.evidenceDict[0]!.evidenceId).toBe('ev-exhibit-01');
	});

	it('simplifies collinear footprint points within tolerance and fails closed on bad streams', () => {
		const simplified = simplifyFootprintRingV1([[0, 0], [5, 0.02], [10, 0], [10, 10], [0, 10]], 0.05);
		expect(simplified).toHaveLength(4);

		const blob = encodeFootprintStreamV1([{ buildingId: 1, ringXZ: [[0, 0], [4, 0], [4, 4], [0, 4]] }]);
		expect(decodeFootprintStreamV1(blob)).toHaveLength(1);
		expect(() => decodeFootprintStreamV1(blob.subarray(0, blob.length - 1))).toThrow(/TRUNCATED/);
		expect(() => simplifyFootprintRingV1([[0, 0], [1, 1]])).toThrow(/TOO_FEW_VERTICES/);
	});

	it('fails closed on tampered checksum, missing observed evidence, duplicate ordinals, and invalid SHA', () => {
		expect(() =>
			encodeEvidenceDictV1([
				{ ordinal: 0, evidenceId: 'a', sourceRevision: 'r1', contentSha256: VALID_SHA },
				{ ordinal: 0, evidenceId: 'b', sourceRevision: 'r1', contentSha256: VALID_SHA }
			])
		).toThrow(/DUPLICATE/);
		expect(() =>
			encodeEvidenceDictV1([{ ordinal: 0, evidenceId: 'a', sourceRevision: 'r1', contentSha256: 'bad' }])
		).toThrow(/SHA256_INVALID/);
		const dict = encodeEvidenceDictV1([{ ordinal: 0, evidenceId: 'a', sourceRevision: 'r1', contentSha256: VALID_SHA }]);
		expect(decodeEvidenceDictV1(dict)).toHaveLength(1);

		expect(() =>
			assembleWorldPacketV1({
				anchorLatDeg: 0,
				anchorLonDeg: 0,
				tileWidthM: 100,
				quantBits: 16,
				grids: [],
				buildings: [
					{
						buildingId: 7,
						tileX: 0,
						tileY: 0,
						localXMm: 0,
						localZMm: 0,
						heightCm: 300,
						floors: 1,
						roofArchetype: 0,
						facadeDictId: 0,
						paletteId: 0,
						sourceClass: SOURCE_CLASS_OBSERVED_V1,
						yawQ16: 0,
						roomTemplateId: 0,
						seed: 1
					}
				],
				footprints: [],
				evidenceDict: []
			})
		).toThrow(/OBSERVED_MISSING_EVIDENCE/);

		const pkt = assembleWorldPacketV1({
			anchorLatDeg: 1,
			anchorLonDeg: 2,
			tileWidthM: 100,
			quantBits: 10,
			grids: [],
			buildings: [
				{
					buildingId: 1,
					tileX: 0,
					tileY: 0,
					localXMm: 100,
					localZMm: 200,
					heightCm: 300,
					floors: 1,
					roofArchetype: 0,
					facadeDictId: 0,
					paletteId: 0,
					sourceClass: SOURCE_CLASS_INFERRED_V1,
					yawQ16: 0,
					roomTemplateId: 0,
					seed: 1
				}
			],
			footprints: [],
			evidenceDict: []
		});
		const tampered = new Uint8Array(pkt.bytes);
		tampered[tampered.length - 1] ^= 0x01;
		expect(() => decodeWorldPacketV1(tampered)).toThrow(/SHA256_MISMATCH/);
	});

	it('PSW-03 aligns MAP-02 MapArtifactV1 building_footprint Polygon & MultiPolygon rings into PSW1', () => {
		const mapArtifact = {
			artifactSha256: `sha256:${VALID_SHA}`,
			sources: [
				{
					sourceId: 'osm-canary-01',
					kind: 'extract',
					provider: 'osm',
					license: 'ODbL',
					attribution: 'OSM',
					version: '2026-12',
					retrievedAt: '2026-12-28T00:00:00.000Z',
					contentSha256: `sha256:${VALID_SHA}`
				}
			],
			features: [
				{
					featureId: 'road-1',
					sourceId: 'osm-canary-01',
					kind: 'road' as const,
					name: 'Main St',
					geometryType: 'LineString' as const,
					points: [[0, 0], [10, 0]] as [number, number][],
					holes: [],
					parts: [],
					bounds: [0, 0, 10, 0] as [number, number, number, number]
				},
				{
					featureId: 'bldg-poly',
					sourceId: 'osm-canary-01',
					kind: 'building_footprint' as const,
					name: 'Block A',
					geometryType: 'Polygon' as const,
					points: [[0, 0], [5, 0], [10, 0], [10, 8], [0, 8]] as [number, number][],
					holes: [[[2, 2], [4, 2], [4, 4], [2, 4]] as [number, number][]],
					parts: [],
					bounds: [0, 0, 10, 8] as [number, number, number, number]
				},
				{
					featureId: 'bldg-multi',
					sourceId: 'osm-canary-01',
					kind: 'building_footprint' as const,
					name: 'Block B',
					geometryType: 'MultiPolygon' as const,
					points: [] as [number, number][],
					holes: [],
					parts: [
						{ points: [[20, 0], [26, 0], [26, 6], [20, 6]] as [number, number][], holes: [] },
						{ points: [[30, 0], [34, 0], [34, 4], [30, 4]] as [number, number][], holes: [] }
					],
					bounds: [20, 0, 34, 6] as [number, number, number, number]
				}
			]
		};

		const mapped = mapArtifactFootprintsToPsw1V1(mapArtifact, { buildingIdStart: 500 });
		expect(mapped.footprints.map((fp) => fp.buildingId)).toEqual([500, 501, 502]);
		expect(mapped.footprints[0]!.ringXZ).toHaveLength(4); // collinear (5,0) simplified
		expect(mapped.skippedFeatureIds).toEqual(['road-1']);
		expect(mapped.holeCountDropped).toBe(1);
		expect(mapped.evidenceDict[0]).toMatchObject({
			ordinal: 0,
			evidenceId: 'osm-canary-01',
			contentSha256: VALID_SHA
		});
	});
});
