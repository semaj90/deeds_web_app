import { describe, expect, it } from 'vitest';
import { buildSpriteBankV1, assembleSpriteAtlasV1, decodeSpriteMipV1,
  SPRITE_LIGHTS_V1, SPRITE_SIZES_V1, spriteBankBytesV1 } from './retro-sprite-mip-proposal-v1';

function solid(color: number): Uint8Array {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([color, 22, 100, 255], i);
  return pixels;
}
function fixture() {
  return SPRITE_LIGHTS_V1.flatMap((lighting, row) => Array.from({length: 8}, (_, direction) =>
    ({lighting, direction, rgba: solid(1 + row * 8 + direction)})));
}
describe('derived sprite bank', () => {
  it('builds 168 independently reduced cells and seven isolated atlases', () => {
    const bank = buildSpriteBankV1(fixture());
    expect(bank.flatMap(s => s.levels)).toHaveLength(168);
    expect(spriteBankBytesV1(bank)).toEqual({indices:65544,palettes:10752,total:76296});
    for (const size of SPRITE_SIZES_V1) {
      const atlas = assembleSpriteAtlasV1(bank, size);
      expect([atlas.width, atlas.height]).toEqual([size * 8, size * 3]);
      for (let y = 0; y < atlas.height; y++) for (let x = 0; x < atlas.width; x++) {
        expect(atlas.rgba[(y * atlas.width + x)*4]).toBe(1 + Math.floor(y/size)*8 + Math.floor(x/size));
      }
    }
  });
  it('rejects a corrupted mip', () => {
    const mip = buildSpriteBankV1(fixture())[0].levels[6];
    mip.packed[0] ^= 1;
    expect(() => decodeSpriteMipV1(mip)).toThrow();
  });
  it('rejects a duplicate identity', () => {
    const inputs = fixture(); inputs[1] = inputs[0];
    expect(() => buildSpriteBankV1(inputs)).toThrow();
  });
  it('does not contaminate transparent pixels with hidden RGB', () => {
    const inputs = fixture();
    inputs[0].rgba.fill(0);
    inputs[0].rgba.set([255,255,255,0]);
    const mip = buildSpriteBankV1(inputs)[0].levels[6];
    expect(Array.from(decodeSpriteMipV1(mip))).toEqual([0,0,0,0]);
    expect(mip.packed[0]).toBe(0);
  });
});
