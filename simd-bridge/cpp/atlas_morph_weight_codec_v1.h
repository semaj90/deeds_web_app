#pragma once
/**
 * simd-bridge/cpp/atlas_morph_weight_codec_v1.h
 *
 * Freestanding C++20 scalar pack/unpack for `atlas.morph-weight-codec.v1` (MORPH-06):
 *   - UINT8: round-half-away-from-zero matching JS Math.round(w * 255) for w in [0, 1]
 *   - UINT4: LOW_NIBBLE_FIRST (`even | (odd << 4)`), zeroed odd tail nibble
 * Zero heap allocation, zero STL, zero LibTorch/CUDA dependencies.
 */
#if defined(__wasm__) && !defined(__EMSCRIPTEN__)
#include <stddef.h>
#include <stdint.h>
#else
#include <cstddef>
#include <cstdint>
#endif

#ifdef __cplusplus
extern "C" {
#endif

static inline int32_t atlas_morph_round_unit_u(double w, uint32_t max_q, uint8_t* out_q) {
    if (!(w >= 0.0 && w <= 1.0)) return -3; // rejects NaN, Inf, <0, >1
    const uint32_t q = static_cast<uint32_t>(w * static_cast<double>(max_q) + 0.5);
    *out_q = static_cast<uint8_t>(q > max_q ? max_q : q);
    return 0;
}

static inline int32_t atlas_morph_encode_uint8_v1(
    const double* in_weights, size_t count, uint8_t* out_bytes, size_t out_capacity
) {
    if (count == 0u) return 0;
    if (!in_weights || !out_bytes) return -1;
    if (out_capacity < count) return -2;
    for (size_t i = 0u; i < count; ++i) {
        uint8_t q = 0u;
        const int32_t rc = atlas_morph_round_unit_u(in_weights[i], 255u, &q);
        if (rc != 0) return rc;
        out_bytes[i] = q;
    }
    return 0;
}

static inline int32_t atlas_morph_encode_uint4_v1(
    const double* in_weights, size_t count, uint8_t* out_bytes, size_t out_capacity
) {
    if (count == 0u) return 0;
    if (!in_weights || !out_bytes) return -1;
    const size_t needed = (count + 1u) / 2u;
    if (out_capacity < needed) return -2;
    for (size_t i = 0u; i < count; i += 2u) {
        uint8_t lo = 0u;
        uint8_t hi = 0u;
        int32_t rc = atlas_morph_round_unit_u(in_weights[i], 15u, &lo);
        if (rc != 0) return rc;
        if (i + 1u < count) {
            rc = atlas_morph_round_unit_u(in_weights[i + 1u], 15u, &hi);
            if (rc != 0) return rc;
        }
        out_bytes[i / 2u] = static_cast<uint8_t>(lo | (hi << 4u));
    }
    return 0;
}

#ifdef __cplusplus
}
#endif
