#pragma once

#include <cuda_runtime.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

void atlas_launch_l2_normalize_rows_f32(
    const float* d_src,
    float* d_dst,
    uint32_t rows,
    uint32_t dim,
    cudaStream_t stream);

void atlas_launch_canonical_topk_f32(
    const float* d_scores,
    uint32_t q_count,
    uint32_t n_count,
    uint32_t k,
    uint32_t out_stride,
    uint32_t* d_out_indices,
    float* d_out_scores,
    cudaStream_t stream);

#ifdef __cplusplus
}
#endif
