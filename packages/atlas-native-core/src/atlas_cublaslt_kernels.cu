#include "atlas_cublaslt_kernels.h"

#include <math.h>
#include <float.h>

__global__ void k_l2_normalize_rows_f32(
    const float* __restrict__ src,
    float* __restrict__ dst,
    uint32_t rows,
    uint32_t dim) {
  const uint32_t r = blockIdx.x;
  if (r >= rows) return;

  __shared__ double s_sum[256];
  const float* row_in = src + static_cast<size_t>(r) * dim;
  float* row_out = dst + static_cast<size_t>(r) * dim;

  double local = 0.0;
  for (uint32_t d = threadIdx.x; d < dim; d += blockDim.x) {
    const double v = static_cast<double>(row_in[d]);
    local += v * v;
  }
  s_sum[threadIdx.x] = local;
  __syncthreads();

  for (uint32_t stride = blockDim.x >> 1; stride > 0u; stride >>= 1) {
    if (threadIdx.x < stride) {
      s_sum[threadIdx.x] += s_sum[threadIdx.x + stride];
    }
    __syncthreads();
  }

  const double ss = s_sum[0];
  const float inv = (ss > 1e-24) ? static_cast<float>(1.0 / sqrt(ss)) : 0.0f;
  for (uint32_t d = threadIdx.x; d < dim; d += blockDim.x) {
    row_out[d] = row_in[d] * inv;
  }
}

__device__ __forceinline__ bool is_better_canonical(float a_val, uint32_t a_idx, float b_val, uint32_t b_idx) {
  return (a_val > b_val) || (a_val == b_val && a_idx < b_idx);
}

__global__ void k_canonical_topk_f32(
    const float* __restrict__ scores,
    uint32_t q_count,
    uint32_t n_count,
    uint32_t k,
    uint32_t out_stride,
    uint32_t* __restrict__ out_indices,
    float* __restrict__ out_scores) {
  const uint32_t q = blockIdx.x;
  if (q >= q_count) return;

  __shared__ float s_val[256];
  __shared__ uint32_t s_idx[256];
  __shared__ float s_prev_val;
  __shared__ uint32_t s_prev_idx;

  const float* row = scores + static_cast<size_t>(q) * n_count;
  uint32_t* dst_idx = out_indices + static_cast<size_t>(q) * out_stride;
  float* dst_scr = out_scores + static_cast<size_t>(q) * out_stride;

  if (threadIdx.x == 0) {
    s_prev_val = INFINITY;
    s_prev_idx = 0u;
  }
  __syncthreads();

  for (uint32_t j = 0u; j < k; ++j) {
    const float prev_val = s_prev_val;
    const uint32_t prev_idx = s_prev_idx;

    float best_val = -FLT_MAX;
    uint32_t best_idx = UINT32_MAX;

    for (uint32_t n = threadIdx.x; n < n_count; n += blockDim.x) {
      const float v = row[n];
      const bool after_prev = (j == 0u) || (v < prev_val) || (v == prev_val && n > prev_idx);
      if (after_prev && is_better_canonical(v, n, best_val, best_idx)) {
        best_val = v;
        best_idx = n;
      }
    }

    s_val[threadIdx.x] = best_val;
    s_idx[threadIdx.x] = best_idx;
    __syncthreads();

    for (uint32_t stride = blockDim.x >> 1; stride > 0u; stride >>= 1) {
      if (threadIdx.x < stride) {
        if (is_better_canonical(
                s_val[threadIdx.x + stride],
                s_idx[threadIdx.x + stride],
                s_val[threadIdx.x],
                s_idx[threadIdx.x])) {
          s_val[threadIdx.x] = s_val[threadIdx.x + stride];
          s_idx[threadIdx.x] = s_idx[threadIdx.x + stride];
        }
      }
      __syncthreads();
    }

    if (threadIdx.x == 0) {
      dst_scr[j] = s_val[0];
      dst_idx[j] = s_idx[0];
      s_prev_val = s_val[0];
      s_prev_idx = s_idx[0];
    }
    __syncthreads();
  }
}

extern "C" void atlas_launch_l2_normalize_rows_f32(
    const float* d_src,
    float* d_dst,
    uint32_t rows,
    uint32_t dim,
    cudaStream_t stream) {
  if (rows == 0u || dim == 0u) return;
  k_l2_normalize_rows_f32<<<rows, 256, 0, stream>>>(d_src, d_dst, rows, dim);
}

extern "C" void atlas_launch_canonical_topk_f32(
    const float* d_scores,
    uint32_t q_count,
    uint32_t n_count,
    uint32_t k,
    uint32_t out_stride,
    uint32_t* d_out_indices,
    float* d_out_scores,
    cudaStream_t stream) {
  if (q_count == 0u || n_count == 0u || k == 0u) return;
  k_canonical_topk_f32<<<q_count, 256, 0, stream>>>(
      d_scores, q_count, n_count, k, out_stride, d_out_indices, d_out_scores);
}
