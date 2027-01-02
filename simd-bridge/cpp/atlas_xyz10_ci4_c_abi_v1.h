#pragma once
/**
 * simd-bridge/cpp/atlas_xyz10_ci4_c_abi_v1.h
 *
 * Minimal, zero-dependency, freestanding C-compatible pointer/length ABI
 * for TWO bounded geometry/texture packing operations only:
 *   1. XYZ10 + 2-bit flags batch pack/unpack (delegating to `chr3d_world_tile_codec_v1.h`)
 *   2. CI4 4-bit palette index batch pack (`LOW_NIBBLE_FIRST` CHR3D/CPU and `HIGH_NIBBLE_FIRST` N64 RDP)
 *
 * Compatible with:
 *   - Native C++20 (`clang++`, `g++`, MSVC)
 *   - Freestanding `wasm32` (`clang++ --target=wasm32 -nostdlib`)
 *   - Future Node N-API or Python ctypes wrappers (keep LibTorch strictly separate!)
 *
 * Zero heap allocation, zero STL containers, zero LibTorch/CUDA/GPU dependencies.
 */
#if defined(__wasm__) && !defined(__EMSCRIPTEN__)
#include <stddef.h>
#include <stdint.h>
#else
#include <cstddef>
#include <cstdint>
#endif

#include "chr3d_world_tile_codec_v1.h"

#ifdef __cplusplus
extern "C" {
#endif

#define ATLAS_GEOM_ABI_VERSION_V1 1000u

typedef enum AtlasGeomAbiStatusV1 {
    ATLAS_GEOM_OK = 0,
    ATLAS_GEOM_ERR_NULL_PTR = -1,
    ATLAS_GEOM_ERR_BUFFER_TOO_SMALL = -2,
    ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE = -3,
    ATLAS_GEOM_ERR_INVALID_COUNT = -4
} AtlasGeomAbiStatusV1;

static inline uint32_t atlas_geom_abi_version_v1(void) {
    return ATLAS_GEOM_ABI_VERSION_V1;
}

/**
 * Pack `count` vertices from flat `in_xyzf` (`count * 4` uint32s: [x, y, z, flags])
 * into `out_words` (`count` uint32 LE words: x:10b | y:10b<<10 | z:10b<<20 | flags:2b<<30).
 */
static inline int32_t atlas_pack_xyz10_batch_v1(
    const uint32_t* in_xyzf,
    size_t count,
    uint32_t* out_words,
    size_t out_capacity
) {
    if (count == 0u) return ATLAS_GEOM_OK;
    if (!in_xyzf || !out_words) return ATLAS_GEOM_ERR_NULL_PTR;
    if (out_capacity < count) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;
    if (count > (SIZE_MAX / 4u)) return ATLAS_GEOM_ERR_INVALID_COUNT;

    for (size_t i = 0u; i < count; ++i) {
        const size_t base = i * 4u;
        uint32_t word = 0u;
        if (!atlas::chr3d::v1::pack_xyz10_v1(
                in_xyzf[base], in_xyzf[base + 1u], in_xyzf[base + 2u], in_xyzf[base + 3u], word)) {
            return ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE;
        }
        out_words[i] = word;
    }
    return ATLAS_GEOM_OK;
}

/**
 * Unpack `count` packed XYZ10 words into flat `out_xyzf` (`count * 4` uint32s: [x, y, z, flags]).
 */
static inline int32_t atlas_unpack_xyz10_batch_v1(
    const uint32_t* in_words,
    size_t count,
    uint32_t* out_xyzf,
    size_t out_capacity_u32
) {
    if (count == 0u) return ATLAS_GEOM_OK;
    if (!in_words || !out_xyzf) return ATLAS_GEOM_ERR_NULL_PTR;
    if (count > (SIZE_MAX / 4u)) return ATLAS_GEOM_ERR_INVALID_COUNT;
    if (out_capacity_u32 < count * 4u) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;

    for (size_t i = 0u; i < count; ++i) {
        const size_t base = i * 4u;
        atlas::chr3d::v1::unpack_xyz10_v1(
            in_words[i], out_xyzf[base], out_xyzf[base + 1u], out_xyzf[base + 2u], out_xyzf[base + 3u]);
    }
    return ATLAS_GEOM_OK;
}

/**
 * Pack `pixel_count` 4-bit palette indices (0..15) in CHR3D / CPU `LOW_NIBBLE_FIRST` order:
 * byte[k] = even | (odd << 4). Tail high nibble is guaranteed zero for odd `pixel_count`.
 */
static inline int32_t atlas_pack_ci4_low_nibble_batch_v1(
    const uint8_t* in_indices,
    size_t pixel_count,
    uint8_t* out_bytes,
    size_t out_capacity
) {
    if (pixel_count == 0u) return ATLAS_GEOM_OK;
    if (!in_indices || !out_bytes) return ATLAS_GEOM_ERR_NULL_PTR;
    const size_t needed = (pixel_count + 1u) / 2u;
    if (out_capacity < needed) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;

    for (size_t p = 0u; p < pixel_count; p += 2u) {
        const uint8_t lo = in_indices[p];
        const uint8_t hi = (p + 1u < pixel_count) ? in_indices[p + 1u] : 0u;
        uint8_t packed = 0u;
        if (!atlas::chr3d::v1::pack_tiles4_v1(lo, hi, packed)) {
            return ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE;
        }
        out_bytes[p / 2u] = packed;
    }
    return ATLAS_GEOM_OK;
}

/**
 * Pack `pixel_count` 4-bit palette indices (0..15) in N64 RDP / Tiny3D `HIGH_NIBBLE_FIRST` order:
 * byte[k] = (even << 4) | odd. Tail low nibble is guaranteed zero for odd `pixel_count`.
 * Matches `python/atlas_spatial/masked_relief_glb_v1.py:build_figure_ci4_tiles`.
 */
static inline int32_t atlas_pack_ci4_high_nibble_batch_v1(
    const uint8_t* in_indices,
    size_t pixel_count,
    uint8_t* out_bytes,
    size_t out_capacity
) {
    if (pixel_count == 0u) return ATLAS_GEOM_OK;
    if (!in_indices || !out_bytes) return ATLAS_GEOM_ERR_NULL_PTR;
    const size_t needed = (pixel_count + 1u) / 2u;
    if (out_capacity < needed) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;

    for (size_t p = 0u; p < pixel_count; p += 2u) {
        const uint8_t first = in_indices[p];
        const uint8_t second = (p + 1u < pixel_count) ? in_indices[p + 1u] : 0u;
        if (first > 15u || second > 15u) return ATLAS_GEOM_ERR_VALUE_OUT_OF_RANGE;
        out_bytes[p / 2u] = static_cast<uint8_t>((first << 4u) | second);
    }
    return ATLAS_GEOM_OK;
}

#ifdef __cplusplus
}
#endif
