/**
 * Clean-room open geospatial -> CHR3D tile adapter (v1).
 *
 * Pure, offline, zero-dependency math (no network fetches, no ROMs, no third-party code):
 *  - `terrariumRgbToMetersV1(r, g, b)` — AWS Terrain Tiles Terrarium formula
 *  - `esaWorldCoverClassToChr4BitV1(code)` — ESA WorldCover 10m class -> 4-bit CHR3D nibble (0..11)
 *  - `wgs84BboxToTilePlanV1(...)` — WGS84 rectangle -> local ENU metre grid + Morton tile keys
 *  - `packTerrariumHeightGridV1(...)` — RGB buffer -> 16-bit quantized CHR3D elevation plane
 *
 * Forensic rule: open geospatial data is tagged `sourceClass: 1` (`inferred`),
 * never `observed` evidence unless backed by surveyed/photo-verified overrides.
 */
import { packSpatialMatrixV1, type WorldSourceClassV1 } from './chr3d-world-tile-codec-v1.js';

export const EARTH_RADIUS_M_V1 = 6_378_137;
export const OPEN_GEO_SOURCE_CLASS_V1: WorldSourceClassV1 = 1; // inferred

/**
 * Decode AWS Terrain Tiles Terrarium RGB pixel into elevation metres:
 *   `elevation_m = (R * 256 + G + B / 256) - 32768`
 */
export function terrariumRgbToMetersV1(r: number, g: number, b: number): number {
	for (const [name, v] of [['r', r], ['g', g], ['b', b]] as const) {
		if (!Number.isInteger(v) || v < 0 || v > 255) {
			throw new RangeError(`TERRARIUM_CHANNEL_OUT_OF_RANGE:${name}=${v}`);
		}
	}
	return r * 256 + g + b / 256 - 32768;
}

/** ESA WorldCover 10m discrete class codes mapped to 4-bit CHR3D tile indices (0..15). */
export const ESA_WORLDCOVER_TO_CHR4BIT_V1: Readonly<Record<number, number>> = Object.freeze({
	0: 0,   // No data / empty
	10: 1,  // Tree cover
	20: 2,  // Shrubland
	30: 3,  // Grassland
	40: 4,  // Cropland
	50: 5,  // Built-up
	60: 6,  // Bare / sparse vegetation
	70: 7,  // Snow and ice
	80: 8,  // Permanent water bodies
	90: 9,  // Herbaceous wetland
	95: 10, // Mangroves
	100: 11, // Moss and lichen
});

export function esaWorldCoverClassToChr4BitV1(esaCode: number): number {
	const mapped = ESA_WORLDCOVER_TO_CHR4BIT_V1[esaCode];
	if (mapped === undefined) {
		throw new RangeError(`UNKNOWN_ESA_WORLDCOVER_CLASS:${esaCode}`);
	}
	return mapped;
}

/** Stable 2D Morton key for non-negative tile indices (up to 16-bit each). */
export function morton2D16V1(x: number, y: number): number {
	const spread = (v: number): number => {
		let n = v & 0xffff;
		n = (n | (n << 8)) & 0x00ff00ff;
		n = (n | (n << 4)) & 0x0f0f0f0f;
		n = (n | (n << 2)) & 0x33333333;
		n = (n | (n << 1)) & 0x55555555;
		return n >>> 0;
	};
	return (spread(x) | (spread(y) << 1)) >>> 0;
}

/** Convert a WGS84 bounding box into a local metre extent & Morton-ordered tile plan. */
export function wgs84BboxToTilePlanV1(opts: {
	minLon: number;
	minLat: number;
	maxLon: number;
	maxLat: number;
	tileSizeM?: number;
}) {
	const { minLon, minLat, maxLon, maxLat } = opts;
	const tileSizeM = opts.tileSizeM ?? 64;
	if (minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180 || maxLat <= minLat || maxLon <= minLon) {
		throw new RangeError('INVALID_WGS84_BBOX');
	}
	if (!Number.isFinite(tileSizeM) || tileSizeM <= 0) {
		throw new RangeError(`INVALID_TILE_SIZE:${tileSizeM}`);
	}
	const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
	const widthM = ((maxLon - minLon) * Math.PI / 180) * EARTH_RADIUS_M_V1 * Math.cos(midLatRad);
	const heightM = ((maxLat - minLat) * Math.PI / 180) * EARTH_RADIUS_M_V1;
	const tilesX = Math.max(1, Math.ceil(widthM / tileSizeM));
	const tilesY = Math.max(1, Math.ceil(heightM / tileSizeM));
	const tiles: Array<{ tileX: number; tileY: number; mortonKey: number; sourceClass: WorldSourceClassV1 }> = [];
	for (let y = 0; y < tilesY; y++) {
		for (let x = 0; x < tilesX; x++) {
			tiles.push({ tileX: x, tileY: y, mortonKey: morton2D16V1(x, y), sourceClass: OPEN_GEO_SOURCE_CLASS_V1 });
		}
	}
	tiles.sort((a, b) => a.mortonKey - b.mortonKey);
	return {
		schema: 'atlas.geo-tile-plan.v1' as const,
		originLon: minLon,
		originLat: minLat,
		widthM: Math.round(widthM * 100) / 100,
		heightM: Math.round(heightM * 100) / 100,
		tileSizeM,
		tilesX,
		tilesY,
		tileCount: tiles.length,
		sourceClass: OPEN_GEO_SOURCE_CLASS_V1,
		canonicalAuthority: false as const,
		tiles,
	};
}

/** Pack an array of Terrarium RGB elevation samples into a 16-bit CHR3D heightfield layer. */
export function packTerrariumHeightGridV1(
	rgbPixels: readonly (readonly [number, number, number])[],
	opts: { width: number; height: number; minElevationM?: number; maxElevationM?: number },
) {
	const { width, height } = opts;
	if (rgbPixels.length !== width * height) {
		throw new RangeError(`HEIGHT_PIXEL_COUNT_MISMATCH:expected=${width * height}:actual=${rgbPixels.length}`);
	}
	const minM = opts.minElevationM ?? -100;
	const maxM = opts.maxElevationM ?? 4000;
	if (maxM <= minM) throw new RangeError('INVALID_ELEVATION_RANGE');
	const span = maxM - minM;
	const quantized = rgbPixels.map(([r, g, b]) => {
		const m = terrariumRgbToMetersV1(r, g, b);
		return Math.max(0, Math.min(65535, Math.round(((m - minM) / span) * 65535)));
	});
	const packedBlob = packSpatialMatrixV1(quantized, { width, height, bitsPerCell: 16 });
	return {
		schema: 'atlas.chr3d-height-layer.v1' as const,
		width,
		height,
		minElevationM: minM,
		maxElevationM: maxM,
		bitsPerCell: 16 as const,
		sourceClass: OPEN_GEO_SOURCE_CLASS_V1,
		packedBytes: packedBlob.byteLength,
		packedBlob,
		canonicalAuthority: false as const,
	};
}
