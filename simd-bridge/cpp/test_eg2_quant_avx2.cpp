#include <algorithm>
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>
#include "atlas_eg2_quant_avx2.h"

namespace {
double pct(std::vector<double>& v, double p) {
    std::sort(v.begin(), v.end());
    return v[static_cast<size_t>((p / 100.0) * static_cast<double>(v.size() - 1))];
}
float scalar_dot_i4(const float* q, const uint8_t* p, const float* s, size_t dim, size_t bs) {
    float total = 0.0f;
    size_t nb = dim / bs;
    for (size_t blk = 0; blk < nb; ++blk) {
        float sc = 0.0f;
        __builtin_memcpy(&sc, s + blk, 4);
        float sum = 0.0f;
        for (size_t j = 0; j < bs; ++j) {
            uint8_t b = p[(blk * bs + j) >> 1];
            uint8_t nib = (j & 1u) == 0u ? (b & 0x0Fu) : ((b >> 4) & 0x0Fu);
            sum += q[blk * bs + j] * static_cast<float>(atlas_eg2_nibble_to_i4(nib));
        }
        total += sum * sc;
    }
    return total;
}
} // namespace

int main() {
    assert(atlas_eg2_cpu_supports_avx2_v1() == 1);
    constexpr size_t DIM = 768, BS = 32, NB = DIM / BS, N_CORPUS = 2048;

    std::vector<float> query(DIM);
    for (size_t i = 0; i < DIM; ++i) query[i] = std::sin(static_cast<float>(i) * 0.17f);

    std::vector<uint8_t> codes(N_CORPUS * (DIM / 2));
    std::vector<float> scales(N_CORPUS * NB);
    std::vector<uint8_t> bits(N_CORPUS * 96);
    std::vector<uint8_t> q_bits(96);
    assert(atlas_eg2_pack_binary_sign_v1(query.data(), DIM, q_bits.data(), 96) == 0);

    std::vector<float> tmp(DIM);
    for (size_t n = 0; n < N_CORPUS; ++n) {
        for (size_t i = 0; i < DIM; ++i) {
            tmp[i] = std::sin(static_cast<float>(i) * 0.13f + static_cast<float>(n) * 0.03f);
        }
        assert(atlas_eg2_pack_int4_blockwise_v1(
            tmp.data(), DIM, BS, codes.data() + n * (DIM / 2), DIM / 2, scales.data() + n * NB, NB) == 0);
        assert(atlas_eg2_pack_binary_sign_v1(tmp.data(), DIM, bits.data() + n * 96, 96) == 0);
    }

    // 1. Exact parity check (AVX2 vs scalar) on all 2,048 vectors
    for (size_t n = 0; n < N_CORPUS; ++n) {
        uint32_t h_s = atlas_eg2_hamming_distance_v1(q_bits.data(), bits.data() + n * 96, 96);
        uint32_t h_a = atlas_eg2_hamming_avx2_96b_v1(q_bits.data(), bits.data() + n * 96);
        assert(h_s == h_a);

        float d_s = scalar_dot_i4(query.data(), codes.data() + n * 384, scales.data() + n * NB, DIM, BS);
        float d_a = atlas_eg2_dot_f32_int4_blockwise_avx2_v1(
            query.data(), codes.data() + n * 384, scales.data() + n * NB, DIM, BS);
        assert(std::fabs(d_s - d_a) < 1e-4f);
    }

    // 2. Benchmark 2,048-vector scan (50 warmup, 200 iters)
    auto bench = [](auto&& fn) {
        for (int i = 0; i < 50; ++i) fn();
        std::vector<double> us;
        us.reserve(200);
        for (int i = 0; i < 200; ++i) {
            auto t0 = std::chrono::steady_clock::now();
            fn();
            auto t1 = std::chrono::steady_clock::now();
            us.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());
        }
        return std::pair{pct(us, 50), pct(us, 95)};
    };

    volatile uint32_t hsink = 0;
    volatile float fsink = 0.0f;
    auto h_scalar = bench([&]() {
        uint32_t s = 0;
        for (size_t n = 0; n < N_CORPUS; ++n) s += atlas_eg2_hamming_distance_v1(q_bits.data(), bits.data() + n * 96, 96);
        hsink = s;
    });
    auto h_avx2 = bench([&]() {
        uint32_t s = 0;
        for (size_t n = 0; n < N_CORPUS; ++n) s += atlas_eg2_hamming_avx2_96b_v1(q_bits.data(), bits.data() + n * 96);
        hsink = s;
    });
    auto d_scalar = bench([&]() {
        float s = 0.0f;
        for (size_t n = 0; n < N_CORPUS; ++n) s += scalar_dot_i4(query.data(), codes.data() + n * 384, scales.data() + n * NB, DIM, BS);
        fsink = s;
    });
    auto d_avx2 = bench([&]() {
        float s = 0.0f;
        for (size_t n = 0; n < N_CORPUS; ++n) s += atlas_eg2_dot_f32_int4_blockwise_avx2_v1(query.data(), codes.data() + n * 384, scales.data() + n * NB, DIM, BS);
        fsink = s;
    });

    std::printf("{\n"
        "  \"corpus\": %zu, \"dim\": %zu, \"parity\": \"PASS\",\n"
        "  \"hamming_scalar_us\": [%.2f, %.2f], \"hamming_avx2_us\": [%.2f, %.2f], \"hamming_speedup_p50\": %.2f,\n"
        "  \"int4_dot_scalar_us\": [%.2f, %.2f], \"int4_dot_avx2_us\": [%.2f, %.2f], \"int4_dot_speedup_p50\": %.2f\n"
        "}\n",
        N_CORPUS, DIM,
        h_scalar.first, h_scalar.second, h_avx2.first, h_avx2.second, h_scalar.first / h_avx2.first,
        d_scalar.first, d_scalar.second, d_avx2.first, d_avx2.second, d_scalar.first / d_avx2.first);
    return (hsink == 0xdeadbeefu && fsink == -1.0f) ? 1 : 0;
}
