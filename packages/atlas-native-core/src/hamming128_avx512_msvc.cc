#if defined(_MSC_VER) && defined(_M_X64)
#include <immintrin.h>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace atlas::simd {

// Compiled strictly in its own /arch:AVX512 translation unit; called only
// after CPUID + OSXSAVE + XGETBV(0) confirm AVX-512F + AVX-512 VPOPCNTDQ.
void hamming_distance_128_batch_avx512_msvc(
    std::uint64_t query_lo,
    std::uint64_t query_hi,
    const void* candidates_ptr,
    std::uint32_t* output,
    std::size_t count
) noexcept {
    const auto* candidates = static_cast<const std::uint8_t*>(candidates_ptr);
    const __m512i query_words = _mm512_set_epi64(
        static_cast<long long>(query_hi), static_cast<long long>(query_lo),
        static_cast<long long>(query_hi), static_cast<long long>(query_lo),
        static_cast<long long>(query_hi), static_cast<long long>(query_lo),
        static_cast<long long>(query_hi), static_cast<long long>(query_lo));
    std::size_t i = 0;
    for (; i + 4 <= count; i += 4) {
        const auto* source = reinterpret_cast<const __m512i*>(candidates + i * 16);
        const __m512i values = _mm512_loadu_si512(source);
        const __m512i counts = _mm512_popcnt_epi64(_mm512_xor_si512(values, query_words));
        alignas(64) std::uint64_t partial[8];
        _mm512_store_si512(reinterpret_cast<__m512i*>(partial), counts);
        for (std::size_t j = 0; j < 4; ++j) {
            output[i + j] = static_cast<std::uint32_t>(partial[j * 2] + partial[j * 2 + 1]);
        }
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
