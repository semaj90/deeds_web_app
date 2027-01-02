/**
 * Derived sprite assets only. This codec does not replace the CHR3D world codec,
 * the procedural material bank, or the original Blender bake.
 */
import { packSpatialMatrixV1, unpackSpatialMatrixV1 } from './chr3d-world-tile-codec-v1';
import { sha256BytesHexSync } from '../reconstruction/sha256-sync-v1';

export const SPRITE_SIZES_V1 = [64, 32, 16, 8, 4, 2, 1] as const;
export type SpriteSizeV1 = (typeof SPRITE_SIZES_V1)[number];
export const SPRITE_LIGHTS_V1 = ['dawn', 'day', 'night'] as const;
export type SpriteLightingV1 = (typeof SPRITE_LIGHTS_V1)[number];
export interface SpriteInputV1 {
  direction: number;
  lighting: SpriteLightingV1;
  rgba: Uint8Array; // top-left, straight sRGB RGBA8, exactly 64 x 64
}
export interface SpriteMipV1 {
  size: SpriteSizeV1;
  packed: Uint8Array;
  palette: Uint8Array; // 16 RGBA entries, zero is transparent
  packedSha256: string;
  paletteSha256: string;
}
export interface SpritePyramidV1 {
  direction: number;
  lighting: SpriteLightingV1;
  sourceSha256: string;
  levels: SpriteMipV1[];
}

function rgbKey(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

// Alpha-weighted box filtering, always within the source cell. No atlas
// filtering, no neighboring sprites, and no implicit hardware mip generation.
export function downsampleSpriteV1(source: Uint8Array, size: SpriteSizeV1): Uint8Array {
  if (source.length !== 64 * 64 * 4 || !SPRITE_SIZES_V1.includes(size))
    throw new Error('INVALID_SPRITE_SOURCE');
  const step = 64 / size;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) {
      const p = ((y * step + dy) * 64 + x * step + dx) * 4;
      const alpha = source[p + 3];
      r += source[p] * alpha; g += source[p + 1] * alpha;
      b += source[p + 2] * alpha; a += alpha;
    }
    const i = (y * size + x) * 4;
    out[i] = a ? Math.round(r / a) : 0;
    out[i + 1] = a ? Math.round(g / a) : 0;
    out[i + 2] = a ? Math.round(b / a) : 0;
    out[i + 3] = Math.round(a / (step * step));
  }
  return out;
}

// Deterministic, inexpensive frequency palette. This is a cutout preview,
// not perceptual median-cut or a historical console palette optimizer.
export function encodeSpriteMipV1(source: Uint8Array, size: SpriteSizeV1): SpriteMipV1 {
  const rgba = downsampleSpriteV1(source, size);
  const counts = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const key = rgbKey(rgba[i], rgba[i + 1], rgba[i + 2]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const colors = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 15);
  const palette = new Uint8Array(64);
  colors.forEach(([c], i) => palette.set([c >>> 16, (c >>> 8) & 255, c & 255, 255], (i + 1) * 4));
  const cells: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) { cells.push(0); continue; }
    let best = 0, error = Infinity;
    for (let j = 1; j <= colors.length; j++) {
      const p = j * 4;
      const d = (rgba[i] - palette[p]) ** 2 + (rgba[i+1] - palette[p+1]) ** 2 + (rgba[i+2] - palette[p+2]) ** 2;
      if (d < error) { best = j; error = d; }
    }
    cells.push(best);
  }
  const packed = packSpatialMatrixV1(cells, { width: size, height: size, bitsPerCell: 4 });
  return { size, packed, palette, packedSha256: sha256BytesHexSync(packed),
    paletteSha256: sha256BytesHexSync(palette) };
}

export function decodeSpriteMipV1(mip: SpriteMipV1): Uint8Array {
  if (!SPRITE_SIZES_V1.includes(mip.size) || mip.palette.length !== 64 ||
      mip.palette[0] || mip.palette[1] || mip.palette[2] || mip.palette[3] ||
      sha256BytesHexSync(mip.palette) !== mip.paletteSha256 ||
      sha256BytesHexSync(mip.packed) !== mip.packedSha256)
    throw new Error('INVALID_SPRITE_MIP');
  const cells = unpackSpatialMatrixV1(mip.packed, { width: mip.size, height: mip.size, bitsPerCell: 4 });
  const out = new Uint8Array(cells.length * 4);
  cells.forEach((cell, i) => {
    if (cell !== 0 && mip.palette[cell * 4 + 3] !== 255) throw new Error('INVALID_PALETTE_INDEX');
    out.set(mip.palette.subarray(cell * 4, cell * 4 + 4), i * 4);
  });
  return out;
}

export function buildSpritePyramidV1(input: SpriteInputV1): SpritePyramidV1 {
  if (!Number.isInteger(input.direction) || input.direction < 0 || input.direction > 7 ||
      !SPRITE_LIGHTS_V1.includes(input.lighting)) throw new Error('INVALID_SPRITE_IDENTITY');
  return { direction: input.direction, lighting: input.lighting,
    sourceSha256: sha256BytesHexSync(input.rgba),
    levels: SPRITE_SIZES_V1.map(size => encodeSpriteMipV1(input.rgba, size)) };
}

export function buildSpriteBankV1(inputs: readonly SpriteInputV1[]): SpritePyramidV1[] {
  const identities = new Set(inputs.map(i => i.lighting + ':' + i.direction));
  if (inputs.length !== 24 || identities.size !== 24) throw new Error('EXPECTED_24_UNIQUE_SPRITES');
  return [...inputs].sort((a, b) => SPRITE_LIGHTS_V1.indexOf(a.lighting) -
    SPRITE_LIGHTS_V1.indexOf(b.lighting) || a.direction - b.direction).map(buildSpritePyramidV1);
}

// One complete atlas per size: 8 direction columns, 3 lighting rows.
// Runtime must use nearest filtering and exact cell UVs, not auto-mips.
export function assembleSpriteAtlasV1(bank: readonly SpritePyramidV1[], size: SpriteSizeV1) {
  if (bank.length !== 24 || !SPRITE_SIZES_V1.includes(size)) throw new Error('INVALID_SPRITE_BANK');
  const width = size * 8, height = size * 3;
  const rgba = new Uint8Array(width * height * 4);
  const seen = new Set<number>();
  for (const sprite of bank) {
    const row = SPRITE_LIGHTS_V1.indexOf(sprite.lighting);
    const col = sprite.direction, cell = row * 8 + col;
    if (row < 0 || !Number.isInteger(col) || col < 0 || col > 7 || seen.has(cell))
      throw new Error('INVALID_CELL');
    seen.add(cell);
    const mip = sprite.levels.find(level => level.size === size);
    if (!mip) throw new Error('MISSING_MIP');
    const src = decodeSpriteMipV1(mip);
    for (let y = 0; y < size; y++) {
      rgba.set(src.subarray(y * size * 4, (y + 1) * size * 4),
        (((row * size + y) * width) + col * size) * 4);
    }
  }
  return { width, height, rgba, sha256: sha256BytesHexSync(rgba) };
}

export function spriteBankBytesV1(bank: readonly SpritePyramidV1[]) {
  let indices = 0, palettes = 0;
  for (const sprite of bank) for (const level of sprite.levels) {
    indices += level.packed.byteLength; palettes += level.palette.byteLength;
  }
  return { indices, palettes, total: indices + palettes };
}
