import * as THREE from 'three';
import { sha256HexSync } from './sha256-sync-v1';
import { SharedTextureRegistryV1, buildSharedTextureCacheKeyV1,
  type AssetScopeV1 } from './shared-texture-registry-v1';
import { decodeSpriteMipV1, SPRITE_SIZES_V1, type SpriteMipV1, type SpriteSizeV1 } from '../spatial/retro-sprite-mip-proposal-v1';

// Screen-space selection for explicit, independently baked mips. To prevent
// oscillation, retain the old level until projected size crosses a 20% margin.
export function selectSpriteSizeV1(projectedPixels:number, previous?:SpriteSizeV1):SpriteSizeV1 {
  if (!Number.isFinite(projectedPixels) || projectedPixels < 0) throw new Error('INVALID_PROJECTED_SIZE');
  const desired = [...SPRITE_SIZES_V1].reverse().find(size => size >= projectedPixels) ?? 64;
  if (!previous || !SPRITE_SIZES_V1.includes(previous)) return desired;
  if (desired > previous && projectedPixels <= previous*1.2) return previous;
  if (desired < previous && projectedPixels >= previous*0.4) return previous;
  return desired;
}

export function acquireSpriteMipV1(registry:SharedTextureRegistryV1,mip:SpriteMipV1,
  scope:AssetScopeV1,frame:number) {
  const rgba=decodeSpriteMipV1(mip);
  const key=buildSharedTextureCacheKeyV1({
    securityScope:scope,codec:'rgba8',formatVersion:1,
    lod:SPRITE_SIZES_V1.indexOf(mip.size),pageId:0,
    sha256:sha256HexSync('retro-sprite-v1:'+mip.size+':'+mip.packedSha256+':'+mip.paletteSha256)
  });
  const texture=registry.acquire(key,()=>{
    const t=new THREE.DataTexture(rgba,mip.size,mip.size,THREE.RGBAFormat);
    t.colorSpace=THREE.SRGBColorSpace;
    t.minFilter=THREE.NearestFilter; t.magFilter=THREE.NearestFilter;
    t.generateMipmaps=false; t.flipY=true; t.needsUpdate=true;
    return t;
  },rgba.byteLength,frame,scope);
  let released=false;
  return {texture,key,release:()=>{if (!released) {released=true; registry.release(key);}}};
}
