/**
 * Native C++20 parity test for `atlas_xyz10_ci4_c_abi_v1.h`.
 * Compile & run (Windows LLVM clang++):
 *   clang++ -std=c++20 -O2 -Wall -Wextra simd-bridge/cpp/test_xyz10_ci4_c_abi_v1.cpp -o .tmp/test_xyz10_ci4_c_abi_v1.exe && .tmp/test_xyz10_ci4_c_abi_v1.exe
 */
#include <cassert>
#include <cstdio>
#include <cstdint>
#include <cstring>

#include "atlas_xyz10_ci4_c_abi_v1.h"

int main() {
    assert(atlas_geom_abi_version_v1() == 1000u);

    // 1. XYZ10 batch round-trip + fail-closed bounds
    const uint32_t xyzf[12] = {
        0u, 0u, 0u, 0u,
        512u, 256u, 1023u, 3u,
        1023u, 1023u, 0u, 1u
    };
    uint32_t words[3] = {};
    uint32_t roundtrip[12] = {};
    assert(atlas_pack_xyz10_batch_v1(xyzf, 3u, words, 3u) == ATLAS_GEOM_OK);
    assert(words[0] == 0u);
    assert(words[1] == (512u | (256u << 10u) | (1023u << 20u) | (3u << 30u)));
    assert(atlas_unpack_xyz10_batch_v1(words, 3u, roundtrip, 12u) == ATLAS_GEOM_OK);
    assert(std::memcmp(xyzf, roundtrip, sizeof(xyzf)) == 0);

    // Fail closed on overflow, null pointer, and undersized buffer
    const uint32_t bad_xyzf[4] = {1024u, 0u, 0u, 0u};
    assert(atlas_pack_xyz10_batch_v1(bad_xyzf, 1u, words, 3u) == ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE);
    assert(atlas_pack_xyz10_batch_v1(nullptr, 1u, words, 3u) == ATLAS_GEOM_ERR_NULL_PTR);
    assert(atlas_pack_xyz10_batch_v1(xyzf, 3u, words, 2u) == ATLAS_GEOM_ERR_BUFFER_TOO_SMALL);
    assert(atlas_unpack_xyz10_batch_v1(words, 3u, roundtrip, 8u) == ATLAS_GEOM_ERR_BUFFER_TOO_SMALL);

    // 2. CI4 LOW_NIBBLE_FIRST vs HIGH_NIBBLE_FIRST parity (including odd tail zeroing)
    const uint8_t idx[5] = {1u, 10u, 3u, 15u, 7u};
    uint8_t lo_out[3] = {0xFFu, 0xFFu, 0xFFu};
    uint8_t hi_out[3] = {0xFFu, 0xFFu, 0xFFu};
    assert(atlas_pack_ci4_low_nibble_batch_v1(idx, 5u, lo_out, 3u) == ATLAS_GEOM_OK);
    assert(lo_out[0] == 0xA1u);
    assert(lo_out[1] == 0xF3u);
    assert(lo_out[2] == 0x07u); // tail high nibble zeroed

    assert(atlas_pack_ci4_high_nibble_batch_v1(idx, 5u, hi_out, 3u) == ATLAS_GEOM_OK);
    assert(hi_out[0] == 0x1Au);
    assert(hi_out[1] == 0x3Fu);
    assert(hi_out[2] == 0x70u); // tail low nibble zeroed

    const uint8_t bad_idx[2] = {0u, 16u};
    assert(atlas_pack_ci4_low_nibble_batch_v1(bad_idx, 2u, lo_out, 3u) == ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE);
    assert(atlas_pack_ci4_high_nibble_batch_v1(bad_idx, 2u, hi_out, 3u) == ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE);

    std::printf("PASS: atlas_xyz10_ci4_c_abi_v1 (ABI %u, XYZ10 + CI4 LOW/HIGH parity)\n", atlas_geom_abi_version_v1());
    return 0;
}
