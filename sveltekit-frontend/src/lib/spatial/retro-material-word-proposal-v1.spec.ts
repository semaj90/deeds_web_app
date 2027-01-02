import { describe, it, expect } from 'vitest';
import { decodeRetroMaterialWordV1, encodeRetroMaterialWordV1, packRetroMaterialMapV1,
  expandRetroMaterialMapV1 } from './retro-material-word-proposal-v1';
describe('retro material map proposal', () => {
  it('roundtrips every possible word', () => {
    for (let i=0; i<65536; i++) expect(encodeRetroMaterialWordV1(decodeRetroMaterialWordV1(i))).toBe(i);
  });
  it('stores little endian and expands independent material channels', () => {
    const bytes=packRetroMaterialMapV1([{color:4,normal:0,roughness:3,ao:15}],1,1);
    expect([...bytes]).toEqual([4,243]);
    const palette=new Uint8Array(64); palette.set([10,20,30,255],16);
    const expanded=expandRetroMaterialMapV1(bytes,palette,1,1);
    expect([...expanded.baseColor]).toEqual([10,20,30,255]);
    expect([...expanded.normal]).toEqual([128,128,255,255]);
    expect([...expanded.orm]).toEqual([255,51,0,255]);
  });
});
