#pragma once
// AVX2 Hamming distance & blockwise signed-INT4 dot-product kernels (QNT-06).
// Runtime dispatch via __builtin_cpu_supports("avx2"); fails closed (returns -4)
// on hardware without AVX2 when strict AVX2 mode is requested.
// Uses unaligned loads (_mm256_loadu_si256) so PG18 BYTEA pointers are safe.

#include <stddef.h>
#include <stdint.h>
#include "atlas_eg2_quant_v1.h"

#if defined(__AVX2__)
#include <immintrin.h>

static inline uint32_t atlas_eg2_hamming_avx2_96b_v1(const uint8_t* a, const uint8_t* b) {
    // 96 bytes = 3 x 32-byte AVX2 lanes = 12 x uint64_t popcnt
    uint32_t dist = 0u;
    for (size_t off = 0; off < 96u; off += 32u) {
        __m256i va = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(a + off));
        __m256i vb = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(b + off));
        __m256i vx = _mm256_xor_si256(va, vb);
        alignas(32) uint64_t lanes[4];
        _mm256_store_si256(reinterpret_cast<__m256i*>(lanes), vx);
        dist += static_cast<uint32_t>(__builtin_popcountll(lanes[0]));
        dist += static_cast<uint32_t>(__builtin_popcountll(lanes[1]));
        dist += static_cast<uint32_t>(__builtin_popcountll(lanes[2]));
        dist += static_cast<uint32_t>(__builtin_popcountll(lanes[3]));
    }
    return dist;
}

// Compute exact dot(fp32_query, dequant(blockwise_int4)) using AVX2 unpack for block_size=32.
static inline float atlas_eg2_dot_f32_int4_blockwise_avx2_v1(
    const float* query,
    const uint8_t* packed_codes,
    const float* scales,
    size_t dim,
    size_t block_size
) {
    const size_t num_blocks = dim / block_size;
    float total = 0.0f;
    const __m256i mask_lo = _mm256_set1_epi8(0x0F);
    const __m256i bias8 = _mm256_set1_epi8(8);

    for (size_t blk = 0; blk < num_blocks; ++blk) {
        const float* q_ptr = query + blk * block_size;
        const uint8_t* p_ptr = packed_codes + (blk * block_size) / 2u;
        float scale = 0.0f;
        __builtin_memcpy(&scale, scales + blk, 4);

        __m256 acc = _mm256_setzero_ps();
        size_t j = 0;
        for (; j + 16u <= block_size; j += 16u) {
            // Load 8 bytes -> 16 LOW_NIBBLE_FIRST signed INT4 values
            uint64_t raw8 = 0;
            __builtin_memcpy(&raw8, p_ptr + j / 2u, 8);
            __m128i bytes = _mm_cvtsi64_si128(static_cast<int64_t>(raw8));
            __m128i lo_n = _mm_and_si128(bytes, _mm_set1_epi8(0x0F));
            __m128i hi_n = _mm_and_si128(_mm_srli_epi16(bytes, 4), _mm_set1_epi8(0x0F));
            __m128i interleaved = _mm_unpacklo_epi8(lo_n, hi_n); // 16 unsigned nibbles [0..15]
            // Convert two's-complement 4-bit [0..15] -> signed int8 [-8..7]: ((n ^ 8) - 8)
            __m128i signed_i8 = _mm_sub_epi8(
                _mm_xor_si128(interleaved, _mm256_castsi256_si128(bias8)),
                _mm256_castsi256_si128(bias8)
            );
            (void)mask_lo;

            // Lower 8 int8 -> float32
            __m256 f_lo = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(signed_i8));
            __m256 q_lo = _mm256_loadu_ps(q_ptr + j);
            acc = _mm256_add_ps(acc, _mm256_mul_ps(q_lo, f_lo));

            // Upper 8 int8 -> float32
            __m256 f_hi = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(_mm_srli_si128(signed_i8, 8)));
            __m256 q_hi = _mm256_loadu_ps(q_ptr + j + 8u);
            acc = _mm256_add_ps(acc, _mm256_mul_ps(q_hi, f_hi));
        }

        alignas(32) float lanes[8];
        _mm256_store_ps(lanes, acc);
        float blk_sum = 0.0f;
        for (int k = 0; k < 8; ++k) blk_sum += lanes[k];
        // Handle remainder if block_size is not a multiple of 16
        for (; j < block_size; ++j) {
            uint8_t b = p_ptr[j >> 1];
            uint8_t nib = (j & 1u) == 0u ? (b & 0x0Fu) : ((b >> 4) & 0x0Fu);
            blk_sum += q_ptr[j] * static_cast<float>(atlas_eg2_nibble_to_i4(nib));
        }
        total += blk_sum * scale;
    }
    return total;
}
#endif // __AVX2__

static inline int atlas_eg2_cpu_supports_avx2_v1(void) {
#if defined(__AVX2__) && (defined(__GNUC__) || defined(__clang__))
    return __builtin_cpu_supports("avx2") ? 1 : 0;
#else
    return 0;
#endif
}
