#pragma once
// Freestanding C++20 / C-ABI / wasm32 quantized EG2 embedding codec (v1).
// ABI version: 1001. Zero heap, zero STL, zero LibTorch.
//
// Separation invariant: signed two's-complement INT4 embeddings (with per-block FP32 scales),
// UINT8 high/low nibble split, and LSB_FIRST binary sign codes are DISTINCT numerical domains
// from texture CI4 indices, QLoRA weights, and cluster IDs.
//
// Alignment invariant: uses memcpy for FP32 reads/writes so unaligned PostgreSQL BYTEA pointers
// never cause UB or misaligned SIMD faults.

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

static inline uint32_t atlas_eg2_quant_abi_version_v1(void) { return 1001u; }

enum {
    ATLAS_EG2_QUANT_OK = 0,
    ATLAS_EG2_QUANT_ERR_NULL = -1,
    ATLAS_EG2_QUANT_ERR_DIM = -2,
    ATLAS_EG2_QUANT_ERR_CAP = -3,
    ATLAS_EG2_QUANT_ERR_BAD_SCALE = -4,
    ATLAS_EG2_QUANT_ERR_NONFINITE = -5,
    ATLAS_EG2_QUANT_ERR_NONZERO_TAIL = -6
};

static inline int atlas_eg2_is_finite_f32(float x) {
    uint32_t bits = 0;
    __builtin_memcpy(&bits, &x, 4);
    return (bits & 0x7F800000u) != 0x7F800000u;
}

static inline int32_t atlas_eg2_round_clip_i4(float x, float scale) {
    double v = (double)x / (double)scale;
    // Match round-half-away / symmetric rounding? Use ties-to-even (rint) to match Python round() / numpy.rint()
    // For freestanding wasm32 without libm rint, implement IEEE-754 ties-to-even for bounded values.
    double r;
    if (v >= 0.0) {
        double fl = (double)(int64_t)v;
        double frac = v - fl;
        if (frac > 0.5) r = fl + 1.0;
        else if (frac < 0.5) r = fl;
        else r = (((int64_t)fl) & 1LL) ? fl + 1.0 : fl;
    } else {
        double cl = (double)(int64_t)v; // trunc toward 0
        double frac = cl - v;           // positive fractional part
        if (frac > 0.5) r = cl - 1.0;
        else if (frac < 0.5) r = cl;
        else r = (((int64_t)cl) & 1LL) ? cl - 1.0 : cl;
    }
    int64_t q = (int64_t)r;
    if (q < -8) q = -8;
    if (q > 7) q = 7;
    return (int32_t)q;
}

static inline uint8_t atlas_eg2_i4_to_nibble(int32_t q) {
    return (uint8_t)(q & 0x0F);
}

static inline int32_t atlas_eg2_nibble_to_i4(uint8_t nib) {
    int32_t v = (int32_t)(nib & 0x0F);
    return (v >= 8) ? (v - 16) : v;
}

// Pack signed INT4 coefficients using explicit scale (LOW_NIBBLE_FIRST: even -> bits 0..3, odd -> bits 4..7).
// Odd count zeros the high nibble of the final byte.
static inline int32_t atlas_eg2_pack_int4_fixed_scale_v1(
    const float* in_vec,
    size_t count,
    float scale,
    uint8_t* out_bytes,
    size_t out_cap
) {
    if (count == 0) return ATLAS_EG2_QUANT_OK;
    if (!in_vec || !out_bytes) return ATLAS_EG2_QUANT_ERR_NULL;
    if (!atlas_eg2_is_finite_f32(scale) || scale <= 0.0f) return ATLAS_EG2_QUANT_ERR_BAD_SCALE;
    size_t need = (count + 1u) / 2u;
    if (out_cap < need) return ATLAS_EG2_QUANT_ERR_CAP;

    for (size_t b = 0; b < need; ++b) out_bytes[b] = 0u;
    for (size_t i = 0; i < count; ++i) {
        float x = 0.0f;
        __builtin_memcpy(&x, in_vec + i, 4);
        if (!atlas_eg2_is_finite_f32(x)) return ATLAS_EG2_QUANT_ERR_NONFINITE;
        uint8_t n = atlas_eg2_i4_to_nibble(atlas_eg2_round_clip_i4(x, scale));
        out_bytes[i >> 1] |= (uint8_t)((i & 1u) == 0u ? n : (uint8_t)(n << 4));
    }
    return ATLAS_EG2_QUANT_OK;
}

static inline int32_t atlas_eg2_unpack_int4_fixed_scale_v1(
    const uint8_t* in_bytes,
    size_t in_len,
    size_t count,
    float scale,
    float* out_vec
) {
    if (count == 0) return ATLAS_EG2_QUANT_OK;
    if (!in_bytes || !out_vec) return ATLAS_EG2_QUANT_ERR_NULL;
    if (!atlas_eg2_is_finite_f32(scale) || scale <= 0.0f) return ATLAS_EG2_QUANT_ERR_BAD_SCALE;
    size_t need = (count + 1u) / 2u;
    if (in_len < need) return ATLAS_EG2_QUANT_ERR_CAP;
    if ((count & 1u) == 1u && (in_bytes[need - 1u] & 0xF0u) != 0u) {
        return ATLAS_EG2_QUANT_ERR_NONZERO_TAIL;
    }
    for (size_t i = 0; i < count; ++i) {
        uint8_t b = in_bytes[i >> 1];
        uint8_t n = (uint8_t)((i & 1u) == 0u ? (b & 0x0Fu) : ((b >> 4) & 0x0Fu));
        float y = (float)atlas_eg2_nibble_to_i4(n) * scale;
        __builtin_memcpy(out_vec + i, &y, 4);
    }
    return ATLAS_EG2_QUANT_OK;
}

// Blockwise symmetric signed INT4 (default block_size=32, dim=768 -> 384B packed + 24*4B scales = 480B).
static inline int32_t atlas_eg2_pack_int4_blockwise_v1(
    const float* in_vec,
    size_t dim,
    size_t block_size,
    uint8_t* out_packed,
    size_t packed_cap,
    float* out_scales,
    size_t scales_cap
) {
    if (dim == 0 || block_size == 0 || (dim % block_size) != 0 || (block_size & 1u) != 0) {
        return ATLAS_EG2_QUANT_ERR_DIM;
    }
    if (!in_vec || !out_packed || !out_scales) return ATLAS_EG2_QUANT_ERR_NULL;
    size_t num_blocks = dim / block_size;
    size_t need_packed = dim / 2u;
    if (packed_cap < need_packed || scales_cap < num_blocks) return ATLAS_EG2_QUANT_ERR_CAP;

    for (size_t blk = 0; blk < num_blocks; ++blk) {
        const float* src = in_vec + blk * block_size;
        float max_abs = 0.0f;
        for (size_t j = 0; j < block_size; ++j) {
            float x = 0.0f;
            __builtin_memcpy(&x, src + j, 4);
            if (!atlas_eg2_is_finite_f32(x)) return ATLAS_EG2_QUANT_ERR_NONFINITE;
            float ax = x < 0.0f ? -x : x;
            if (ax > max_abs) max_abs = ax;
        }
        float scale = (max_abs > 0.0f) ? (max_abs / 7.0f) : 1.0f;
        __builtin_memcpy(out_scales + blk, &scale, 4);
        int32_t rc = atlas_eg2_pack_int4_fixed_scale_v1(
            src, block_size, scale, out_packed + (blk * block_size) / 2u, block_size / 2u);
        if (rc != ATLAS_EG2_QUANT_OK) return rc;
    }
    return ATLAS_EG2_QUANT_OK;
}

static inline int32_t atlas_eg2_unpack_int4_blockwise_v1(
    const uint8_t* in_packed,
    size_t packed_len,
    const float* in_scales,
    size_t scales_len,
    size_t dim,
    size_t block_size,
    float* out_vec
) {
    if (dim == 0 || block_size == 0 || (dim % block_size) != 0 || (block_size & 1u) != 0) {
        return ATLAS_EG2_QUANT_ERR_DIM;
    }
    if (!in_packed || !in_scales || !out_vec) return ATLAS_EG2_QUANT_ERR_NULL;
    size_t num_blocks = dim / block_size;
    if (packed_len < dim / 2u || scales_len < num_blocks) return ATLAS_EG2_QUANT_ERR_CAP;

    for (size_t blk = 0; blk < num_blocks; ++blk) {
        float scale = 0.0f;
        __builtin_memcpy(&scale, in_scales + blk, 4);
        int32_t rc = atlas_eg2_unpack_int4_fixed_scale_v1(
            in_packed + (blk * block_size) / 2u,
            block_size / 2u,
            block_size,
            scale,
            out_vec + blk * block_size);
        if (rc != ATLAS_EG2_QUANT_OK) return rc;
    }
    return ATLAS_EG2_QUANT_OK;
}

// Binary sign pack (LSB_FIRST: bit i = 1 iff x[i] > 0; 768D -> 96 bytes).
static inline int32_t atlas_eg2_pack_binary_sign_v1(
    const float* in_vec,
    size_t dim,
    uint8_t* out_bits,
    size_t out_cap
) {
    if (dim == 0) return ATLAS_EG2_QUANT_OK;
    if (!in_vec || !out_bits) return ATLAS_EG2_QUANT_ERR_NULL;
    size_t need = (dim + 7u) / 8u;
    if (out_cap < need) return ATLAS_EG2_QUANT_ERR_CAP;
    for (size_t b = 0; b < need; ++b) out_bits[b] = 0u;
    for (size_t i = 0; i < dim; ++i) {
        float x = 0.0f;
        __builtin_memcpy(&x, in_vec + i, 4);
        if (!atlas_eg2_is_finite_f32(x)) return ATLAS_EG2_QUANT_ERR_NONFINITE;
        if (x > 0.0f) out_bits[i >> 3] |= (uint8_t)(1u << (i & 7u));
    }
    return ATLAS_EG2_QUANT_OK;
}

static inline uint32_t atlas_eg2_hamming_distance_v1(const uint8_t* a, const uint8_t* b, size_t nbytes) {
    uint32_t dist = 0u;
    for (size_t i = 0; i < nbytes; ++i) {
        dist += (uint32_t)__builtin_popcount((unsigned int)(a[i] ^ b[i]));
    }
    return dist;
}

// UINT8 high/low nibble split for experimental 3-stage coarse->refine retrieval.
static inline void atlas_eg2_split_uint8_nibbles_v1(uint8_t val, uint8_t* out_high, uint8_t* out_low) {
    *out_high = (uint8_t)((val >> 4) & 0x0Fu);
    *out_low = (uint8_t)(val & 0x0Fu);
}

static inline uint8_t atlas_eg2_join_uint8_nibbles_v1(uint8_t high_nib, uint8_t low_nib) {
    return (uint8_t)(((high_nib & 0x0Fu) << 4) | (low_nib & 0x0Fu));
}

#ifdef __cplusplus
} // extern "C"
#endif
