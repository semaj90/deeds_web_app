#include "gemm_contract.h"

#if SIMD_HAVE_CUTLASS
#include <cuda_fp16.h>
#include <cuda_runtime.h>
#include <cutlass/cutlass.h>
#include <cutlass/gemm/device/gemm.h>
#include <cutlass/layout/matrix.h>
#include <cutlass/half.h>
#include <limits>

namespace {
// Explicit sm_86-safe tile (fits within RTX 3060 Ti's 100 KiB max dynamic smem;
// CUTLASS's default Sm80 128x256x32 tile exceeds 100 KiB and returns kErrorInternal).
using Gemm = cutlass::gemm::device::Gemm<
    cutlass::half_t, cutlass::layout::RowMajor,
    cutlass::half_t, cutlass::layout::RowMajor,
    float, cutlass::layout::RowMajor, float,
    cutlass::arch::OpClassTensorOp, cutlass::arch::Sm80,
    cutlass::gemm::GemmShape<64, 64, 32>,
    cutlass::gemm::GemmShape<32, 32, 32>,
    cutlass::gemm::GemmShape<16, 8, 16>,
    cutlass::epilogue::thread::LinearCombination<
        float, 128 / cutlass::sizeof_bits<float>::value, float, float>,
    cutlass::gemm::threadblock::GemmIdentityThreadblockSwizzle<>,
    3>;

__global__ void toHalf(const float* src, cutlass::half_t* dst, size_t count) {
    size_t i = static_cast<size_t>(blockIdx.x) * blockDim.x + threadIdx.x;
    if (i < count) dst[i] = cutlass::half_t(src[i]);
}

bool validSize(int64_t a, int64_t b) {
    return a > 0 && b > 0 && a <= std::numeric_limits<int>::max() &&
        b <= std::numeric_limits<int>::max() &&
        static_cast<uint64_t>(a) <= std::numeric_limits<size_t>::max() / sizeof(float) / static_cast<uint64_t>(b);
}
}
#endif

extern "C" int atlasGemmCutlass(
    const float* A, const float* B, float* C,
    int64_t m, int64_t n, int64_t k,
    float alpha, float beta, AtlasGemmCompute compute
) {
    atlasSetCutlassDiagnosticV1("arguments", -1, -1, m, n, k);
    if (!A || !B || !C || m <= 0 || n <= 0 || k <= 0)
        return ATLAS_GEMM_INVALID_ARGS;
#if SIMD_HAVE_CUTLASS
    if (compute != ATLAS_GEMM_COMPUTE_F16_ACCUM_F32 || n % 8 || k % 8 ||
        !validSize(m, k) || !validSize(k, n) || !validSize(m, n))
        return ATLAS_GEMM_UNSUPPORTED;
    size_t aCount = static_cast<size_t>(m) * k, bCount = static_cast<size_t>(k) * n;
    size_t cCount = static_cast<size_t>(m) * n;
    // The conversion kernel uses a one-dimensional grid.
    if (aCount > static_cast<size_t>(2147483647) * 256 ||
        bCount > static_cast<size_t>(2147483647) * 256)
        return ATLAS_GEMM_UNSUPPORTED;
    float *a32 = nullptr, *b32 = nullptr, *c = nullptr;
    cutlass::half_t *a = nullptr, *b = nullptr;
    void* workspace = nullptr;
    auto cleanup = [&]() {
        if (workspace) cudaFree(workspace);
        if (a32) cudaFree(a32);
        if (b32) cudaFree(b32);
        if (a) cudaFree(a);
        if (b) cudaFree(b);
        if (c) cudaFree(c);
    };
    auto status = [](cudaError_t e) {
        return e == cudaErrorMemoryAllocation ? ATLAS_GEMM_OOM : ATLAS_GEMM_CUDA_ERROR;
    };
    cudaError_t e;
#define ATLAS_CUDA_CHECK(call) do { e = (call); if (e != cudaSuccess) { \
    atlasSetCutlassDiagnosticV1(#call, static_cast<int>(e), -1, m, n, k); \
    cleanup(); return status(e); } } while (0)
    ATLAS_CUDA_CHECK(cudaMalloc(&a32, aCount * sizeof(float)));
    ATLAS_CUDA_CHECK(cudaMalloc(&b32, bCount * sizeof(float)));
    ATLAS_CUDA_CHECK(cudaMalloc(&a, aCount * sizeof(cutlass::half_t)));
    ATLAS_CUDA_CHECK(cudaMalloc(&b, bCount * sizeof(cutlass::half_t)));
    ATLAS_CUDA_CHECK(cudaMalloc(&c, cCount * sizeof(float)));
    ATLAS_CUDA_CHECK(cudaMemcpy(a32, A, aCount * sizeof(float), cudaMemcpyHostToDevice));
    ATLAS_CUDA_CHECK(cudaMemcpy(b32, B, bCount * sizeof(float), cudaMemcpyHostToDevice));
    if (beta != 0.0f)
        ATLAS_CUDA_CHECK(cudaMemcpy(c, C, cCount * sizeof(float), cudaMemcpyHostToDevice));
    else
        ATLAS_CUDA_CHECK(cudaMemset(c, 0, cCount * sizeof(float)));
    toHalf<<<static_cast<unsigned>((aCount + 255) / 256), 256>>>(a32, a, aCount);
    ATLAS_CUDA_CHECK(cudaGetLastError());
    toHalf<<<static_cast<unsigned>((bCount + 255) / 256), 256>>>(b32, b, bCount);
    ATLAS_CUDA_CHECK(cudaGetLastError());
    Gemm op;
    Gemm::Arguments args({static_cast<int>(m), static_cast<int>(n), static_cast<int>(k)},
                         {a, static_cast<int>(k)}, {b, static_cast<int>(n)},
                         {c, static_cast<int>(n)}, {c, static_cast<int>(n)}, {alpha, beta});
    auto can = op.can_implement(args);
    if (can != cutlass::Status::kSuccess) {
        atlasSetCutlassDiagnosticV1("can_implement", -1, static_cast<int>(can), m, n, k);
        cleanup(); return ATLAS_GEMM_UNSUPPORTED;
    }
    size_t bytes = Gemm::get_workspace_size(args);
    if (bytes) ATLAS_CUDA_CHECK(cudaMalloc(&workspace, bytes));
    auto init = op.initialize(args, workspace);
    if (init != cutlass::Status::kSuccess) {
        atlasSetCutlassDiagnosticV1("initialize", -1, static_cast<int>(init), m, n, k);
        cleanup(); return ATLAS_GEMM_CUDA_ERROR;
    }
    auto run = op();
    if (run != cutlass::Status::kSuccess) {
        atlasSetCutlassDiagnosticV1("launch", -1, static_cast<int>(run), m, n, k);
        cleanup(); return ATLAS_GEMM_CUDA_ERROR;
    }
    ATLAS_CUDA_CHECK(cudaMemcpy(C, c, cCount * sizeof(float), cudaMemcpyDeviceToHost));
    atlasSetCutlassDiagnosticV1("complete", 0, 0, m, n, k);
    cleanup();
#undef ATLAS_CUDA_CHECK
    return ATLAS_GEMM_SUCCESS;
#else
    return ATLAS_GEMM_BACKEND_UNAVAILABLE;
#endif
}
