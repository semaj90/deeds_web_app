// Modern preview extension, not a native NES/SNES/PS1/N64 normal-map format.
// Byte layout delegates to the existing little-endian CHR3D 16-bit codec.
import { packSpatialMatrixV1, unpackSpatialMatrixV1 } from './chr3d-world-tile-codec-v1';
export interface RetroMaterialWordV1 { color: number; normal: number; roughness: number; ao: number }
export function encodeRetroMaterialWordV1(v: RetroMaterialWordV1): number {
  for (const n of [v.color,v.normal,v.roughness,v.ao])
    if (!Number.isInteger(n) || n < 0 || n > 15) throw new Error('INVALID_NIBBLE');
  return v.color | (v.normal << 4) | (v.roughness << 8) | (v.ao << 12);
}
export function decodeRetroMaterialWordV1(word: number): RetroMaterialWordV1 {
  if (!Number.isInteger(word) || word < 0 || word > 65535) throw new Error('INVALID_WORD');
  return {color:word&15,normal:(word>>>4)&15,roughness:(word>>>8)&15,ao:(word>>>12)&15};
}
export function packRetroMaterialMapV1(values: readonly RetroMaterialWordV1[], width:number,height:number) {
  return packSpatialMatrixV1(values.map(encodeRetroMaterialWordV1),{width,height,bitsPerCell:16});
}
// Deterministic tangent-space codebook; code zero is exactly flat.
// Normal/ORM payloads are linear, base color RGBA8 is sRGB.
export function normalCodebookV1(code: number): [number,number,number] {
  if (!Number.isInteger(code) || code < 0 || code > 15) throw new Error('INVALID_NORMAL_CODE');
  if (code === 0) return [0,0,1];
  const r = code <= 5 ? 0.30 : 0.65;
  const angle = code <= 5 ? (code-1) * 2*Math.PI/5 : (code-6) * 2*Math.PI/10;
  return [r*Math.cos(angle),r*Math.sin(angle),Math.sqrt(1-r*r)];
}
export function expandRetroMaterialMapV1(bytes:Uint8Array, palette:Uint8Array,width:number,height:number) {
  if (palette.length !== 64) throw new Error('INVALID_RGBA_PALETTE');
  const cells=unpackSpatialMatrixV1(bytes,{width,height,bitsPerCell:16});
  const baseColor=new Uint8Array(cells.length*4);
  const normal=new Uint8Array(cells.length*4);
  const orm=new Uint8Array(cells.length*4);
  for (let i=0;i<cells.length;i++) {
    const v=decodeRetroMaterialWordV1(cells[i]);
    baseColor.set(palette.subarray(v.color*4,v.color*4+4),i*4);
    const n=normalCodebookV1(v.normal).map(x=>Math.round((x*0.5+0.5)*255));
    normal.set([...n,255],i*4);
    orm.set([v.ao*17,v.roughness*17,0,255],i*4);
  }
  return {baseColor,normal,orm,packedBytes:bytes.length+palette.length,
    expandedBytes:baseColor.length+normal.length+orm.length};
}
