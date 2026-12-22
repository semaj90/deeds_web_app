#include "gemm_contract.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

static float maxAbsDiff(const std::vector<float>& a, const std::vector<float>& b) {
    float d = 0.0f;
    for (size_t i = 0; i < a.size(); ++i) {
        if (!std::isfinite(a[i]) || !std::isfinite(b[i])) return INFINITY;
        d = std::max(d, std::fabs(a[i] - b[i]));
    }
    return d;
}

int main(int argc, char** argv) {
    constexpr int M = 7, N = 5, K = 11;
    std::vector<float> A(M*K), B(K*N), ref(M*N, 0.0f), got(M*N, 0.0f);
    for (size_t i = 0; i < A.size(); ++i) A[i] = static_cast<float>((int(i)%13)-6) / 13.0f;
    for (size_t i = 0; i < B.size(); ++i) B[i] = static_cast<float>((int(i)%17)-8) / 17.0f;

    if (atlasGemmCpuF32(A.data(), B.data(), ref.data(), M, N, K, 1.0f, 0.0f) != ATLAS_GEMM_SUCCESS) {
        std::fprintf(stderr, "CPU reference failed\n"); return 1;
    }

    AtlasGemmProblem p{M,N,K,1.0f,0.0f,ATLAS_GEMM_CPU,ATLAS_GEMM_COMPUTE_F32};
    if (atlasGemm(A.data(), B.data(), got.data(), &p) != ATLAS_GEMM_SUCCESS) {
        std::fprintf(stderr, "dispatch CPU failed\n"); return 2;
    }

    const float diff = maxAbsDiff(ref, got);
    std::printf("GEMM_CPU_REFERENCE_PASS max_abs_diff=%g\n", diff);
    if (diff > 1e-6f) return 3;
    if (argc < 2 || std::strcmp(argv[1], "--cutlass") != 0) return 0;

    // GPU execution is opt-in and requires the existing residency lease.
    constexpr int GM = 32, GN = 64, GK = 64;
    std::vector<float> a(GM*GK), b(GK*GN), expected(GM*GN, 0.25f), actual(expected);
    for (size_t i = 0; i < a.size(); ++i) a[i] = float(int(i%13)-6) / 16.0f;
    for (size_t i = 0; i < b.size(); ++i) b[i] = float(int(i%17)-8) / 16.0f;
    if (atlasGemmCpuF32(a.data(), b.data(), expected.data(), GM, GN, GK, 0.5f, 0.5f)
        != ATLAS_GEMM_SUCCESS) return 4;
    AtlasGemmProblem gpu{GM, GN, GK, 0.5f, 0.5f, ATLAS_GEMM_CUTLASS, ATLAS_GEMM_COMPUTE_F16_ACCUM_F32};
    int status = atlasGemm(a.data(), b.data(), actual.data(), &gpu);
    if (status != ATLAS_GEMM_SUCCESS) {
        const auto diagnostic = atlasCutlassDiagnosticV1();
        std::fprintf(stderr, "requested=CUTLASS actual=UNCONFIRMED stage=%s cuda=%d cutlass=%d m=%lld n=%lld k=%lld compute=F16_ACCUM_F32 strides=%lld,%lld,%lld\n",
            diagnostic.stage, diagnostic.cuda_status, diagnostic.cutlass_status,
            static_cast<long long>(diagnostic.m), static_cast<long long>(diagnostic.n), static_cast<long long>(diagnostic.k),
            static_cast<long long>(diagnostic.k), static_cast<long long>(diagnostic.n), static_cast<long long>(diagnostic.n));
        std::fprintf(stderr, "CUTLASS unavailable or failed status=%d\n", status); return 5;
    }
    float gpuDiff = maxAbsDiff(expected, actual);
    std::printf("CUTLASS max_abs_diff=%g\n", gpuDiff);
    return std::isfinite(gpuDiff) && gpuDiff <= 1e-3f ? 0 : 6;
}
