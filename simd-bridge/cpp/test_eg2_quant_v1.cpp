#include <cassert>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include "atlas_eg2_quant_v1.h"

int main() {
    assert(atlas_eg2_quant_abi_version_v1() == 1001u);

    // 1. Exact illustrative 0xD5 fixture (X=0.630, Y=-0.380, s=0.125)
    float pair[2] = { 0.630f, -0.380f };
    uint8_t packed[2] = { 0, 0 };
    assert(atlas_eg2_pack_int4_fixed_scale_v1(pair, 2, 0.125f, packed, sizeof(packed)) == ATLAS_EG2_QUANT_OK);
    assert(packed[0] == 0xD5u);
    float dec[2] = { 0, 0 };
    assert(atlas_eg2_unpack_int4_fixed_scale_v1(packed, 1, 2, 0.125f, dec) == ATLAS_EG2_QUANT_OK);
    assert(std::fabs(dec[0] - 0.625f) < 1e-6f);
    assert(std::fabs(dec[1] - (-0.375f)) < 1e-6f);

    // 2. Odd count zeroes tail nibble and nonzero tail rejects
    float triple[3] = { 0.630f, -0.380f, 0.250f };
    assert(atlas_eg2_pack_int4_fixed_scale_v1(triple, 3, 0.125f, packed, sizeof(packed)) == ATLAS_EG2_QUANT_OK);
    assert(packed[0] == 0xD5u && packed[1] == 0x02u);
    uint8_t bad_tail[2] = { 0xD5u, 0x12u };
    float dec3[3] = {};
    assert(atlas_eg2_unpack_int4_fixed_scale_v1(bad_tail, 2, 3, 0.125f, dec3) == ATLAS_EG2_QUANT_ERR_NONZERO_TAIL);

    // 3. Blockwise 768D -> 384B codes + 24 FP32 scales (96B) = 480B (6.4x vs 3072B)
    float vec[768];
    for (int i = 0; i < 768; ++i) vec[i] = std::sin(static_cast<float>(i) * 0.13f) * 0.5f;
    uint8_t blk_codes[384];
    float blk_scales[24];
    float rec[768];
    assert(atlas_eg2_pack_int4_blockwise_v1(vec, 768, 32, blk_codes, 384, blk_scales, 24) == ATLAS_EG2_QUANT_OK);
    assert(atlas_eg2_unpack_int4_blockwise_v1(blk_codes, 384, blk_scales, 24, 768, 32, rec) == ATLAS_EG2_QUANT_OK);

    double dot = 0.0, na = 0.0, nb = 0.0;
    for (int i = 0; i < 768; ++i) {
        dot += static_cast<double>(vec[i]) * rec[i];
        na += static_cast<double>(vec[i]) * vec[i];
        nb += static_cast<double>(rec[i]) * rec[i];
    }
    assert(dot / std::sqrt(na * nb) > 0.99);

    // 4. Unaligned BYTEA simulation (offset by +1 byte)
    uint8_t unaligned_buf[385] = {};
    uint8_t scale_buf[97] = {};
    for (int i = 0; i < 384; ++i) unaligned_buf[i + 1] = blk_codes[i];
    __builtin_memcpy(scale_buf + 1, blk_scales, 96);
    float rec_u[768];
    assert(atlas_eg2_unpack_int4_blockwise_v1(
        unaligned_buf + 1, 384, reinterpret_cast<const float*>(scale_buf + 1), 24, 768, 32, rec_u) == ATLAS_EG2_QUANT_OK);
    for (int i = 0; i < 768; ++i) assert(rec_u[i] == rec[i]);

    // 5. Binary sign 768D -> 96B & Hamming distance
    uint8_t b0[96], b1[96];
    assert(atlas_eg2_pack_binary_sign_v1(vec, 768, b0, 96) == ATLAS_EG2_QUANT_OK);
    assert(atlas_eg2_hamming_distance_v1(b0, b0, 96) == 0u);
    vec[1] = -vec[1];
    assert(atlas_eg2_pack_binary_sign_v1(vec, 768, b1, 96) == ATLAS_EG2_QUANT_OK);
    assert(atlas_eg2_hamming_distance_v1(b0, b1, 96) == 1u);

    // 6. UINT8 high/low nibble split (181 -> high 11, low 5)
    uint8_t hi = 0, lo = 0;
    atlas_eg2_split_uint8_nibbles_v1(181u, &hi, &lo);
    assert(hi == 11u && lo == 5u);
    assert(atlas_eg2_join_uint8_nibbles_v1(hi, lo) == 181u);

    std::puts("OK: atlas_eg2_quant_v1 (C++20)");
    return 0;
}
