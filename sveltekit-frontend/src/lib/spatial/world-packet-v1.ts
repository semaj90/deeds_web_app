/**
 * Portable `PSW1` Procedural Spatial World packet codec (PSW-02, PSW-06, PSW-07, PSW-08).
 *
 * Reuses `chr3d-world-tile-codec-v1.ts` (`packSpatialMatrixV1`, `packBuildingDescriptor32bV1`,
 * `WORLD_PACKET_TARGET_BYTES_V1`, `WORLD_PACKET_MAX_BYTES_V1`, `SOURCE_CLASS_*`) and
 * browser-safe `sha256BytesHexSync`. Zero DB/DOM/GPU side effects.
 *
 * PSW-02 frozen decisions:
 *   - Byte budget: target `1,000,000 B`, hard limit `1,048,576 B` (`1 MiB`).
 *   - Tile coordinates `(tileX, tileY)`: signed `i16` relative to world origin.
 *   - Intra-tile offsets `(localXMm, localZMm, heightCm)`: unsigned `u16` from SW tile corner.
 *   - Source class: byte `@19` of `BuildingDescriptor32B_v1` (`0=synthetic, 1=inferred, 2=observed`).
 *     Every `observed` (`2`) record must carry an `evidenceOrdinal` present in the packet dictionary.
 */
import { sha256BytesHexSync } from '$lib/reconstruction/sha256-sync-v1.js';
import type { MapArtifactV1, MapPointV1 } from '$lib/server/scene/source-to-map-contract-v1.js';
import {
	BUILDING_DESCRIPTOR_BYTES_V1,
	SOURCE_CLASS_OBSERVED_V1,
	WORLD_PACKET_MAX_BYTES_V1,
	WORLD_PACKET_TARGET_BYTES_V1,
	packBuildingDescriptor32bV1,
	packSpatialMatrixV1,
	unpackBuildingDescriptor32bV1,
	unpackSpatialMatrixV1,
	type BitsPerCellV1,
	type BuildingDescriptorV1
} from './chr3d-world-tile-codec-v1.js';

export const PSW_PACKET_MAGIC_V1 = 0x31575350; // 'PSW1' little-endian
export const PSW_PACKET_VERSION_V1 = 1;
export const PSW_PACKET_HEADER_BYTES_V1 = 80;
export const UNBOUND_EVIDENCE_ORDINAL_V1 = 0xffff;
export const DEFAULT_FOOTPRINT_TOLERANCE_M_V1 = 0.05;

export const PSW02_DECISIONS_V1 = Object.freeze({
	targetBytes: WORLD_PACKET_TARGET_BYTES_V1,
	maxBytes: WORLD_PACKET_MAX_BYTES_V1,
	tileIndexSigned: true,
	localOffsetSigned: false,
	sourceClassByteOffset: 19,
	defaultFootprintToleranceM: DEFAULT_FOOTPRINT_TOLERANCE_M_V1
});

export interface FootprintPolygonV1 {
	readonly buildingId: number;
	/** Closed or open ring of local `(x, z)` metre points relative to tile SW corner (`>= 3` vertices). */
	readonly ringXZ: ReadonlyArray<readonly [number, number]>;
}

export interface EvidenceDictEntryV1 {
	readonly ordinal: number; // 0..65534 (0xFFFF reserved for unbound)
	readonly evidenceId: string;
	readonly sourceRevision: string;
	readonly contentSha256: string; // 64 lowercase hex chars
}

export interface TileGridLayerInputV1 {
	readonly layerId: number; // u8
	readonly width: number; // u16
	readonly height: number; // u16
	readonly bitsPerCell: BitsPerCellV1;
	readonly cells: readonly number[];
}

export interface WorldPacketBuildingInputV1 extends BuildingDescriptorV1 {
	/** Packet-local ordinal into `evidenceDict`; required for `sourceClass === 2` (`observed`). */
	readonly evidenceOrdinal?: number;
}

export interface WorldPacketInputV1 {
	readonly anchorLatDeg: number;
	readonly anchorLonDeg: number;
	readonly tileWidthM: number;
	readonly quantBits: number;
	readonly grids: readonly TileGridLayerInputV1[];
	readonly buildings: readonly WorldPacketBuildingInputV1[];
	readonly footprints: readonly FootprintPolygonV1[];
	readonly evidenceDict: readonly EvidenceDictEntryV1[];
	readonly simplifyToleranceM?: number;
}

export interface DecodedWorldPacketV1 {
	readonly version: number;
	readonly anchorLatDeg: number;
	readonly anchorLonDeg: number;
	readonly tileWidthM: number;
	readonly quantBits: number;
	readonly payloadSha256: string;
	readonly totalBytes: number;
	readonly withinTargetBudget: boolean;
	readonly sourceClassCounts: { readonly synthetic: number; readonly inferred: number; readonly observed: number };
	readonly grids: readonly TileGridLayerInputV1[];
	readonly buildings: readonly (Required<BuildingDescriptorV1> & { readonly evidenceOrdinal: number })[];
	readonly footprints: readonly FootprintPolygonV1[];
	readonly evidenceDict: readonly EvidenceDictEntryV1[];
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function perpDistSq(
	p: readonly [number, number],
	a: readonly [number, number],
	b: readonly [number, number]
): number {
	const dx = b[0] - a[0];
	const dz = b[1] - a[1];
	const lenSq = dx * dx + dz * dz;
	if (lenSq < 1e-12) {
		return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2;
	}
	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq));
	const projX = a[0] + t * dx;
	const projZ = a[1] + t * dz;
	return (p[0] - projX) ** 2 + (p[1] - projZ) ** 2;
}

function rdpOpen(
	pts: ReadonlyArray<readonly [number, number]>,
	tolSq: number
): Array<readonly [number, number]> {
	if (pts.length <= 2) return [...pts];
	let maxD = -1;
	let split = 0;
	const first = pts[0]!;
	const last = pts[pts.length - 1]!;
	for (let i = 1; i < pts.length - 1; i++) {
		const d = perpDistSq(pts[i]!, first, last);
		if (d > maxD) {
			maxD = d;
			split = i;
		}
	}
	if (maxD > tolSq) {
		const left = rdpOpen(pts.slice(0, split + 1), tolSq);
		const right = rdpOpen(pts.slice(split), tolSq);
		return [...left.slice(0, -1), ...right];
	}
	return [first, last];
}

/**
 * Ramer–Douglas–Peucker polygon ring simplification (`PSW-06`).
 * Guarantees `>= 3` vertices and max perpendicular deviation `<= toleranceM` when vertices are kept.
 */
export function simplifyFootprintRingV1(
	ringXZ: ReadonlyArray<readonly [number, number]>,
	toleranceM = DEFAULT_FOOTPRINT_TOLERANCE_M_V1
): Array<readonly [number, number]> {
	if (!Number.isFinite(toleranceM) || toleranceM < 0) {
		throw new RangeError(`FOOTPRINT_TOLERANCE_INVALID:${toleranceM}`);
	}
	if (ringXZ.length < 3) {
		throw new RangeError(`FOOTPRINT_TOO_FEW_VERTICES:${ringXZ.length}`);
	}
	for (const [x, z] of ringXZ) {
		if (!Number.isFinite(x) || !Number.isFinite(z)) {
			throw new RangeError('FOOTPRINT_COORDINATE_NOT_FINITE');
		}
	}
	const isClosed =
		ringXZ.length >= 4 &&
		Math.abs(ringXZ[0]![0] - ringXZ[ringXZ.length - 1]![0]) < 1e-9 &&
		Math.abs(ringXZ[0]![1] - ringXZ[ringXZ.length - 1]![1]) < 1e-9;
	const open = isClosed ? ringXZ.slice(0, -1) : [...ringXZ];
	if (toleranceM === 0 || open.length <= 3) return open;

	// Split at farthest vertex from index 0 for symmetric closed-ring simplification.
	let farIdx = 1;
	let farDist = -1;
	for (let i = 1; i < open.length; i++) {
		const d = (open[i]![0] - open[0]![0]) ** 2 + (open[i]![1] - open[0]![1]) ** 2;
		if (d > farDist) {
			farDist = d;
			farIdx = i;
		}
	}
	const tolSq = toleranceM * toleranceM;
	const h1 = rdpOpen(open.slice(0, farIdx + 1), tolSq);
	const h2 = rdpOpen([...open.slice(farIdx), open[0]!], tolSq);
	const merged = [...h1.slice(0, -1), ...h2.slice(0, -1)];
	return merged.length >= 3 ? merged : open.slice(0, 3);
}

/** Encode footprint polygon stream (`PSW-06`): `u32 count`, then `u32 buildingId, u16 n, n*(f32 x, f32 z)`. */
export function encodeFootprintStreamV1(
	footprints: readonly FootprintPolygonV1[],
	toleranceM = DEFAULT_FOOTPRINT_TOLERANCE_M_V1
): Uint8Array {
	const simplified = footprints.map((fp) => ({
		buildingId: fp.buildingId >>> 0,
		ring: simplifyFootprintRingV1(fp.ringXZ, toleranceM)
	}));
	let totalBytes = 4;
	for (const s of simplified) {
		if (s.ring.length > 0xffff) throw new RangeError(`FOOTPRINT_TOO_MANY_VERTICES:${s.ring.length}`);
		totalBytes += 6 + s.ring.length * 8;
	}
	const out = new Uint8Array(totalBytes);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, simplified.length, true);
	let off = 4;
	for (const s of simplified) {
		dv.setUint32(off, s.buildingId, true);
		dv.setUint16(off + 4, s.ring.length, true);
		off += 6;
		for (const [x, z] of s.ring) {
			dv.setFloat32(off, x, true);
			dv.setFloat32(off + 4, z, true);
			off += 8;
		}
	}
	return out;
}

export function decodeFootprintStreamV1(blob: Uint8Array): FootprintPolygonV1[] {
	if (blob.byteLength < 4) throw new Error('FOOTPRINT_STREAM_TRUNCATED_HEADER');
	const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
	const count = dv.getUint32(0, true);
	let off = 4;
	const out: FootprintPolygonV1[] = [];
	for (let i = 0; i < count; i++) {
		if (off + 6 > blob.byteLength) throw new Error(`FOOTPRINT_STREAM_TRUNCATED_ENTRY:${i}`);
		const buildingId = dv.getUint32(off, true);
		const n = dv.getUint16(off + 4, true);
		off += 6;
		if (n < 3) throw new Error(`FOOTPRINT_TOO_FEW_VERTICES:${n}`);
		if (off + n * 8 > blob.byteLength) throw new Error(`FOOTPRINT_STREAM_TRUNCATED_VERTS:${i}`);
		const ringXZ: Array<[number, number]> = [];
		for (let j = 0; j < n; j++) {
			const x = dv.getFloat32(off, true);
			const z = dv.getFloat32(off + 4, true);
			if (!Number.isFinite(x) || !Number.isFinite(z)) {
				throw new Error(`FOOTPRINT_NON_FINITE_VERT:${i}:${j}`);
			}
			ringXZ.push([x, z]);
			off += 8;
		}
		out.push({ buildingId, ringXZ });
	}
	if (off !== blob.byteLength) {
		throw new Error(`FOOTPRINT_STREAM_TRAILING_BYTES:${blob.byteLength - off}`);
	}
	return out;
}

/** Encode fail-closed packet-local evidence dictionary (`PSW-07`). */
export function encodeEvidenceDictV1(entries: readonly EvidenceDictEntryV1[]): Uint8Array {
	const seen = new Set<number>();
	const encoded = entries.map((e) => {
		if (!Number.isInteger(e.ordinal) || e.ordinal < 0 || e.ordinal >= UNBOUND_EVIDENCE_ORDINAL_V1) {
			throw new RangeError(`EVIDENCE_ORDINAL_INVALID:${e.ordinal}`);
		}
		if (seen.has(e.ordinal)) throw new Error(`EVIDENCE_ORDINAL_DUPLICATE:${e.ordinal}`);
		seen.add(e.ordinal);
		if (!e.evidenceId.trim()) throw new Error(`EVIDENCE_ID_EMPTY:${e.ordinal}`);
		if (!e.sourceRevision.trim()) throw new Error(`EVIDENCE_REVISION_EMPTY:${e.ordinal}`);
		if (!SHA256_RE.test(e.contentSha256)) throw new Error(`EVIDENCE_SHA256_INVALID:${e.ordinal}`);
		const idBytes = textEncoder.encode(e.evidenceId);
		const revBytes = textEncoder.encode(e.sourceRevision);
		const shaBytes = textEncoder.encode(e.contentSha256);
		if (idBytes.length > 0xffff || revBytes.length > 0xffff) {
			throw new RangeError(`EVIDENCE_FIELD_TOO_LONG:${e.ordinal}`);
		}
		return { ordinal: e.ordinal, idBytes, revBytes, shaBytes };
	});

	let totalBytes = 4;
	for (const item of encoded) totalBytes += 6 + item.idBytes.length + item.revBytes.length + 64;
	const out = new Uint8Array(totalBytes);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, encoded.length, true);
	let off = 4;
	for (const item of encoded) {
		dv.setUint16(off, item.ordinal, true);
		dv.setUint16(off + 2, item.idBytes.length, true);
		dv.setUint16(off + 4, item.revBytes.length, true);
		off += 6;
		out.set(item.idBytes, off);
		off += item.idBytes.length;
		out.set(item.revBytes, off);
		off += item.revBytes.length;
		out.set(item.shaBytes, off);
		off += 64;
	}
	return out;
}

export function decodeEvidenceDictV1(blob: Uint8Array): EvidenceDictEntryV1[] {
	if (blob.byteLength < 4) throw new Error('EVIDENCE_DICT_TRUNCATED_HEADER');
	const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
	const count = dv.getUint32(0, true);
	let off = 4;
	const seen = new Set<number>();
	const out: EvidenceDictEntryV1[] = [];
	for (let i = 0; i < count; i++) {
		if (off + 6 > blob.byteLength) throw new Error(`EVIDENCE_DICT_TRUNCATED_ENTRY:${i}`);
		const ordinal = dv.getUint16(off, true);
		const idLen = dv.getUint16(off + 2, true);
		const revLen = dv.getUint16(off + 4, true);
		off += 6;
		if (ordinal === UNBOUND_EVIDENCE_ORDINAL_V1 || seen.has(ordinal)) {
			throw new Error(`EVIDENCE_ORDINAL_INVALID_OR_DUP:${ordinal}`);
		}
		if (off + idLen + revLen + 64 > blob.byteLength) {
			throw new Error(`EVIDENCE_DICT_TRUNCATED_PAYLOAD:${i}`);
		}
		const evidenceId = textDecoder.decode(blob.subarray(off, off + idLen));
		off += idLen;
		const sourceRevision = textDecoder.decode(blob.subarray(off, off + revLen));
		off += revLen;
		const contentSha256 = textDecoder.decode(blob.subarray(off, off + 64));
		off += 64;
		if (!evidenceId.trim() || !sourceRevision.trim() || !SHA256_RE.test(contentSha256)) {
			throw new Error(`EVIDENCE_DICT_INVALID_ENTRY:${ordinal}`);
		}
		seen.add(ordinal);
		out.push({ ordinal, evidenceId, sourceRevision, contentSha256 });
	}
	if (off !== blob.byteLength) {
		throw new Error(`EVIDENCE_DICT_TRAILING_BYTES:${blob.byteLength - off}`);
	}
	return out;
}

function hexToBytes32(hex: string): Uint8Array {
	const out = new Uint8Array(32);
	for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

function bytes32ToHex(bytes: Uint8Array): string {
	let hex = '';
	for (let i = 0; i < 32; i++) hex += bytes[i]!.toString(16).padStart(2, '0');
	return hex;
}

export function findUnboundEvidenceCheck(ord: number): boolean {
	return ord === UNBOUND_EVIDENCE_ORDINAL_V1;
}

/**
 * PSW-03 adapter: consume `MAP-02` (`MapArtifactV1` from `source-to-map-contract-v1.ts`)
 * `building_footprint` features (`Polygon` and `MultiPolygon` outer rings; ignores holes
 * and non-building features cleanly) into `PSW-06` footprint streams + `PSW-07` evidence
 * dictionary entries bound to `artifactSha256`.
 */
export function mapArtifactFootprintsToPsw1V1(
	artifact: Pick<MapArtifactV1, 'artifactSha256' | 'features' | 'sources'>,
	options: {
		buildingIdStart?: number;
		toleranceM?: number;
	} = {}
): {
	footprints: FootprintPolygonV1[];
	evidenceDict: EvidenceDictEntryV1[];
	skippedFeatureIds: string[];
	holeCountDropped: number;
} {
	const rawHex = artifact.artifactSha256.replace(/^sha256:/, '');
	if (!SHA256_RE.test(rawHex)) {
		throw new Error(`MAP02_ARTIFACT_SHA256_INVALID:${artifact.artifactSha256}`);
	}
	const tol = options.toleranceM ?? DEFAULT_FOOTPRINT_TOLERANCE_M_V1;
	const footprints: FootprintPolygonV1[] = [];
	const skippedFeatureIds: string[] = [];
	let holeCountDropped = 0;
	let nextId = options.buildingIdStart ?? 1;

	for (const f of artifact.features) {
		if (f.kind !== 'building_footprint') {
			skippedFeatureIds.push(f.featureId);
			continue;
		}
		const pushRing = (ring: readonly MapPointV1[], holes?: readonly unknown[]) => {
			if (holes && holes.length > 0) holeCountDropped += holes.length;
			footprints.push({
				buildingId: nextId++,
				ringXZ: simplifyFootprintRingV1(ring, tol)
			});
		};
		if (f.geometryType === 'Polygon') {
			pushRing(f.points, f.holes);
		} else if (f.geometryType === 'MultiPolygon' && f.parts.length > 0) {
			for (const part of f.parts) {
				pushRing(part.points, part.holes);
			}
		} else {
			skippedFeatureIds.push(f.featureId);
		}
	}

	const evidenceDict: EvidenceDictEntryV1[] = [
		{
			ordinal: 0,
			evidenceId: artifact.sources[0]?.sourceId ?? 'map-02-artifact',
			sourceRevision: artifact.artifactSha256,
			contentSha256: rawHex
		}
	];

	return { footprints, evidenceDict, skippedFeatureIds, holeCountDropped };
}

/**
 * Assemble a complete portable `PSW1` binary packet (`PSW-08`), enforcing fail-closed evidence
 * binding for `observed` records, SHA-256 payload digest, and `<= 1,048,576 B` hard budget.
 */
export function assembleWorldPacketV1(input: WorldPacketInputV1): {
	bytes: Uint8Array;
	payloadSha256: string;
	withinTargetBudget: boolean;
} {
	if (!Number.isFinite(input.anchorLatDeg) || !Number.isFinite(input.anchorLonDeg)) {
		throw new RangeError('PSW_ANCHOR_NOT_FINITE');
	}
	if (!Number.isFinite(input.tileWidthM) || input.tileWidthM <= 0) {
		throw new RangeError(`PSW_TILE_WIDTH_INVALID:${input.tileWidthM}`);
	}
	if (!Number.isInteger(input.quantBits) || input.quantBits < 1 || input.quantBits > 16) {
		throw new RangeError(`PSW_QUANT_BITS_INVALID:${input.quantBits}`);
	}

	const dictBytes = encodeEvidenceDictV1(input.evidenceDict);
	const validOrdinals = new Set(input.evidenceDict.map((e) => e.ordinal));
	const footprintBytes = encodeFootprintStreamV1(
		input.footprints,
		input.simplifyToleranceM ?? DEFAULT_FOOTPRINT_TOLERANCE_M_V1
	);

	// CHR3D tile grids section
	const packedGrids = input.grids.map((g) => ({
		...g,
		blob: packSpatialMatrixV1(g.cells, {
			width: g.width,
			height: g.height,
			bitsPerCell: g.bitsPerCell
		})
	}));
	let gridsByteLen = 0;
	for (const g of packedGrids) gridsByteLen += 10 + g.blob.byteLength;

	// Buildings: 32-byte BuildingDescriptor32B_v1 + 2-byte evidenceOrdinal = 34 B/record
	const buildingSectionLen = input.buildings.length * (BUILDING_DESCRIPTOR_BYTES_V1 + 2);
	const payloadLen = gridsByteLen + buildingSectionLen + footprintBytes.byteLength + dictBytes.byteLength;
	const totalBytes = PSW_PACKET_HEADER_BYTES_V1 + payloadLen;
	if (totalBytes > WORLD_PACKET_MAX_BYTES_V1) {
		throw new RangeError(`PSW_PACKET_OVER_MAX_BUDGET:${totalBytes}>${WORLD_PACKET_MAX_BYTES_V1}`);
	}

	const out = new Uint8Array(totalBytes);
	const dv = new DataView(out.buffer);
	let off = PSW_PACKET_HEADER_BYTES_V1;

	for (const g of packedGrids) {
		dv.setUint8(off, g.layerId);
		dv.setUint8(off + 1, g.bitsPerCell);
		dv.setUint16(off + 2, g.width, true);
		dv.setUint16(off + 4, g.height, true);
		dv.setUint32(off + 6, g.blob.byteLength, true);
		off += 10;
		out.set(g.blob, off);
		off += g.blob.byteLength;
	}

	for (const b of input.buildings) {
		const evOrd = b.evidenceOrdinal ?? UNBOUND_EVIDENCE_ORDINAL_V1;
		if (b.sourceClass === SOURCE_CLASS_OBSERVED_V1 && !validOrdinals.has(evOrd)) {
			throw new Error(`PSW_OBSERVED_MISSING_EVIDENCE:building=${b.buildingId}:ord=${evOrd}`);
		}
		if (evOrd !== UNBOUND_EVIDENCE_ORDINAL_V1 && !validOrdinals.has(evOrd)) {
			throw new Error(`PSW_UNKNOWN_EVIDENCE_ORDINAL:building=${b.buildingId}:ord=${evOrd}`);
		}
		out.set(packBuildingDescriptor32bV1(b), off);
		dv.setUint16(off + BUILDING_DESCRIPTOR_BYTES_V1, evOrd, true);
		off += BUILDING_DESCRIPTOR_BYTES_V1 + 2;
	}

	out.set(footprintBytes, off);
	off += footprintBytes.byteLength;
	out.set(dictBytes, off);

	const payloadSha256 = sha256BytesHexSync(out.subarray(PSW_PACKET_HEADER_BYTES_V1));

	// Fixed 80-byte PSW1 header (bytes 42..47 reserved zeroed)
	dv.setUint32(0, PSW_PACKET_MAGIC_V1, true);
	dv.setUint16(4, PSW_PACKET_VERSION_V1, true);
	dv.setUint16(6, 0, true); // flags
	dv.setFloat32(8, input.tileWidthM, true);
	dv.setUint8(12, input.quantBits);
	dv.setUint8(13, 0); // reserved
	dv.setUint16(14, packedGrids.length, true);
	dv.setFloat64(16, input.anchorLatDeg, true);
	dv.setFloat64(24, input.anchorLonDeg, true);
	dv.setUint32(32, input.buildings.length, true);
	dv.setUint32(36, footprintBytes.byteLength, true);
	dv.setUint32(40, dictBytes.byteLength, true);
	// bytes 44..47 remain zeroed reserved
	out.set(hexToBytes32(payloadSha256), 48);

	return {
		bytes: out,
		payloadSha256,
		withinTargetBudget: totalBytes <= WORLD_PACKET_TARGET_BYTES_V1
	};
}

/** Fail-closed decoder for a `PSW1` binary world packet. */
export function decodeWorldPacketV1(bytes: Uint8Array): DecodedWorldPacketV1 {
	if (bytes.byteLength < PSW_PACKET_HEADER_BYTES_V1) {
		throw new Error(`PSW_PACKET_TOO_SHORT:${bytes.byteLength}`);
	}
	if (bytes.byteLength > WORLD_PACKET_MAX_BYTES_V1) {
		throw new Error(`PSW_PACKET_OVER_MAX_BUDGET:${bytes.byteLength}`);
	}
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (dv.getUint32(0, true) !== PSW_PACKET_MAGIC_V1) {
		throw new Error('PSW_PACKET_BAD_MAGIC');
	}
	const version = dv.getUint16(4, true);
	if (version !== PSW_PACKET_VERSION_V1) {
		throw new Error(`PSW_PACKET_UNSUPPORTED_VERSION:${version}`);
	}
	for (let r = 44; r < 48; r++) {
		if (bytes[r] !== 0) throw new Error(`PSW_HEADER_RESERVED_NONZERO:${r}`);
	}

	const expectedSha = bytes32ToHex(bytes.subarray(48, 80));
	const actualSha = sha256BytesHexSync(bytes.subarray(PSW_PACKET_HEADER_BYTES_V1));
	if (actualSha !== expectedSha) {
		throw new Error(`PSW_PAYLOAD_SHA256_MISMATCH:expected=${expectedSha}:actual=${actualSha}`);
	}

	const tileWidthM = dv.getFloat32(8, true);
	const quantBits = dv.getUint8(12);
	const gridCount = dv.getUint16(14, true);
	const anchorLatDeg = dv.getFloat64(16, true);
	const anchorLonDeg = dv.getFloat64(24, true);
	const buildingCount = dv.getUint32(32, true);
	const footprintLen = dv.getUint32(36, true);
	const dictLen = dv.getUint32(40, true);

	let off = PSW_PACKET_HEADER_BYTES_V1;
	const grids: TileGridLayerInputV1[] = [];
	for (let i = 0; i < gridCount; i++) {
		if (off + 10 > bytes.byteLength) throw new Error(`PSW_GRID_TRUNCATED:${i}`);
		const layerId = dv.getUint8(off);
		const bitsPerCell = dv.getUint8(off + 1) as BitsPerCellV1;
		const width = dv.getUint16(off + 2, true);
		const height = dv.getUint16(off + 4, true);
		const blobLen = dv.getUint32(off + 6, true);
		off += 10;
		if (off + blobLen > bytes.byteLength) throw new Error(`PSW_GRID_BLOB_TRUNCATED:${i}`);
		const cells = unpackSpatialMatrixV1(bytes.subarray(off, off + blobLen), {
			width,
			height,
			bitsPerCell
		});
		off += blobLen;
		grids.push({ layerId, width, height, bitsPerCell, cells });
	}

	const buildingStride = BUILDING_DESCRIPTOR_BYTES_V1 + 2;
	if (off + buildingCount * buildingStride + footprintLen + dictLen !== bytes.byteLength) {
		throw new Error('PSW_SECTION_LENGTH_MISMATCH');
	}

	const rawBuildings: Array<Required<BuildingDescriptorV1> & { evidenceOrdinal: number }> = [];
	let synthetic = 0;
	let inferred = 0;
	let observed = 0;
	for (let i = 0; i < buildingCount; i++) {
		const desc = unpackBuildingDescriptor32bV1(bytes.subarray(off, off + BUILDING_DESCRIPTOR_BYTES_V1));
		const evidenceOrdinal = dv.getUint16(off + BUILDING_DESCRIPTOR_BYTES_V1, true);
		off += buildingStride;
		if (desc.sourceClass === 0) synthetic += 1;
		else if (desc.sourceClass === 1) inferred += 1;
		else observed += 1;
		rawBuildings.push({ ...desc, evidenceOrdinal });
	}

	const footprints = decodeFootprintStreamV1(bytes.subarray(off, off + footprintLen));
	off += footprintLen;
	const evidenceDict = decodeEvidenceDictV1(bytes.subarray(off, off + dictLen));
	const validOrdinals = new Set(evidenceDict.map((e) => e.ordinal));

	for (const b of rawBuildings) {
		if (b.sourceClass === SOURCE_CLASS_OBSERVED_V1 && !validOrdinals.has(b.evidenceOrdinal)) {
			throw new Error(`PSW_OBSERVED_MISSING_EVIDENCE:building=${b.buildingId}`);
		}
		if (b.evidenceOrdinal !== UNBOUND_EVIDENCE_ORDINAL_V1 && !validOrdinals.has(b.evidenceOrdinal)) {
			throw new Error(`PSW_UNKNOWN_EVIDENCE_ORDINAL:building=${b.buildingId}`);
		}
	}

	return {
		version,
		anchorLatDeg,
		anchorLonDeg,
		tileWidthM,
		quantBits,
		payloadSha256: actualSha,
		totalBytes: bytes.byteLength,
		withinTargetBudget: bytes.byteLength <= WORLD_PACKET_TARGET_BYTES_V1,
		sourceClassCounts: { synthetic, inferred, observed },
		grids,
		buildings: rawBuildings,
		footprints,
		evidenceDict
	};
}
