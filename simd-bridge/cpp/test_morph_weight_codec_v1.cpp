#include <cassert>
#include <cstdio>
#include <cstdint>
#include <cmath>
#include "atlas_morph_weight_codec_v1.h"

int main() {
    const double fixture[5] = {0.0, 0.25, 0.4, 0.5, 1.0};
    uint8_t u8[5] = {};
    uint8_t u4[3] = {0xFFu, 0xFFu, 0xFFu};

    assert(atlas_morph_encode_uint8_v1(fixture, 5u, u8, 5u) == 0);
    assert(u8[0] == 0 && u8[1] == 64 && u8[2] == 102 && u8[3] == 128 && u8[4] == 255);

    assert(atlas_morph_encode_uint4_v1(fixture, 5u, u4, 3u) == 0);
    assert(u4[0] == 0x40u && u4[1] == 0x86u && u4[2] == 0x0Fu); // odd tail nibble zeroed

    // Error gates across 1,001 unit samples
    double max_err_u8 = 0.0;
    double max_err_u4 = 0.0;
    for (int i = 0; i <= 1000; ++i) {
        const double w = static_cast<double>(i) / 1000.0;
        uint8_t b8 = 0, b4 = 0;
        assert(atlas_morph_encode_uint8_v1(&w, 1u, &b8, 1u) == 0);
        assert(atlas_morph_encode_uint4_v1(&w, 1u, &b4, 1u) == 0);
        assert((b4 & 0xF0u) == 0u);
        const double e8 = std::fabs(static_cast<double>(b8) / 255.0 - w);
        const double e4 = std::fabs(static_cast<double>(b4 & 0x0Fu) / 15.0 - w);
        if (e8 > max_err_u8) max_err_u8 = e8;
        if (e4 > max_err_u4) max_err_u4 = e4;
    }
    assert(max_err_u8 <= 0.0019608);
    assert(max_err_u4 <= 0.0333334);

    // Fail closed on NaN, negative, >1, null ptr, undersized buffer
    const double bad_nan = 0.0 / 0.0;
    const double bad_hi = 1.01;
    assert(atlas_morph_encode_uint8_v1(&bad_nan, 1u, u8, 5u) == -3);
    assert(atlas_morph_encode_uint4_v1(&bad_hi, 1u, u4, 3u) == -3);
    assert(atlas_morph_encode_uint8_v1(nullptr, 1u, u8, 5u) == -1);
    assert(atlas_morph_encode_uint4_v1(fixture, 5u, u4, 2u) == -2);

    std::printf("PASS: atlas_morph_weight_codec_v1 (max_err_u8=%.7f max_err_u4=%.7f)\n", max_err_u8, max_err_u4);
    return 0;
}
