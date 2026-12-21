#if defined(_MSC_VER) && defined(_M_X64)
#include <immintrin.h>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace atlas::simd {

struct alignas(16) Bitset128;

// Compiled strictly in its own /arch:AVX2 translation unit so no AVX2
// instructions leak into baseline addon initialization paths.
void hamming_distance_128_batch_avx2_msvc(
    std::uint64_t query_lo,
    std::uint64_t query_hi,
    const void* candidates_ptr,
    std::uint32_t* output,
    std::size_t count
) noexcept {
    const auto* candidates = static_cast<const std::uint8_t*>(candidates_ptr);
    const __m256i query_words = _mm256_set_epi64x(
        static_cast<long long>(query_hi), static_cast<long long>(query_lo),
        static_cast<long long>(query_hi), static_cast<long long>(query_lo));
    const __m256i nibble_mask = _mm256_set1_epi8(0x0f);
    const __m256i lookup = _mm256_setr_epi8(
        0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4,
        0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4);
    const __m256i zero = _mm256_setzero_si256();
    std::size_t i = 0;
    for (; i + 2 <= count; i += 2) {
        const auto* source = reinterpret_cast<const __m256i*>(candidates + i * 16);
        const __m256i values = _mm256_loadu_si256(source);
        const __m256i different = _mm256_xor_si256(values, query_words);
        const __m256i low = _mm256_and_si256(different, nibble_mask);
        const __m256i high = _mm256_and_si256(_mm256_srli_epi16(different, 4), nibble_mask);
        const __m256i counts = _mm256_add_epi8(
            _mm256_shuffle_epi8(lookup, low), _mm256_shuffle_epi8(lookup, high));
        const __m256i sums = _mm256_sad_epu8(counts, zero);
        alignas(32) std::uint64_t partial[4];
        _mm256_store_si256(reinterpret_cast<__m256i*>(partial), sums);
        output[i] = static_cast<std::uint32_t>(partial[0] + partial[1]);
        output[i + 1] = static_cast<std::uint32_t>(partial[2] + partial[3]);
    }
    for (; i < count; ++i) {
        std::uint64_t lo = 0;
        std::uint64_t hi = 0;
        std::memcpy(&lo, candidates + i * 16, 8);
        std::memcpy(&hi, candidates + i * 16 + 8, 8);
        output[i] = static_cast<std::uint32_t>(__popcnt64(query_lo ^ lo) + __popcnt64(query_hi ^ hi));
    }
}

} // namespace atlas::simd
#endif
