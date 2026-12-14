#define ATLAS_NATIVE_EXPORTS

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

#include <cuda_runtime.h>
#include <cublasLt.h>

#include "atlas_native_c_abi_v1.h"
#include "atlas_cublaslt_kernels.h"

struct AtlasCublasLtContext {
  uint32_t device_index;
  int sm_major;
  int sm_minor;
  cublasLtHandle_t lt_handle;
  cudaStream_t stream;
  void* workspace;
  size_t workspace_size;

  // Persistent device scratch & GPU-resident normalized corpus cache (P0/P1).
  float* d_q_raw_buf;
  size_t d_q_raw_cap_bytes;
  float* d_q_buf;
  size_t d_q_cap_bytes;
  float* d_c_raw_buf;
  size_t d_c_raw_cap_bytes;
  float* d_c_buf;
  size_t d_c_cap_bytes;
  float* d_d_buf;
  size_t d_d_cap_bytes;
  uint32_t* d_out_idx;
  size_t d_out_idx_cap_bytes;
  float* d_out_scr;
  size_t d_out_scr_cap_bytes;

  const void* cached_corpus_ptr;
  uint64_t cached_corpus_hash;
  uint32_t cached_n;
  uint32_t cached_dim;

  // Cached cuBLASLt heuristic for repeated (q, n, dim) shapes.
  uint32_t algo_q;
  uint32_t algo_n;
  uint32_t algo_dim;
  bool algo_valid;
  cublasLtMatmulHeuristicResult_t cached_heuristic;
};

static void write_status(AtlasStatusRecordV1* out_status, int32_t code, const char* msg) {
  if (!out_status) return;
  out_status->struct_size = static_cast<uint32_t>(sizeof(AtlasStatusRecordV1));
  out_status->abi_version = atlas_get_abi_version();
  out_status->code = code;
  out_status->reserved = 0u;
  std::memset(out_status->message, 0, sizeof(out_status->message));
  if (msg) {
    std::snprintf(out_status->message, sizeof(out_status->message), "%s", msg);
  }
}

template <typename T>
static int32_t ensure_device_buf(T** ptr, size_t* cap_bytes, size_t needed_bytes) {
  if (*ptr && *cap_bytes >= needed_bytes) return ATLAS_STATUS_OK;
  if (*ptr) {
    cudaFree(*ptr);
    *ptr = nullptr;
    *cap_bytes = 0u;
  }
  if (cudaMalloc(reinterpret_cast<void**>(ptr), needed_bytes) != cudaSuccess) {
    *ptr = nullptr;
    *cap_bytes = 0u;
    return ATLAS_STATUS_OUT_OF_MEMORY;
  }
  *cap_bytes = needed_bytes;
  return ATLAS_STATUS_OK;
}

static int32_t lt_create_ctx(
    const AtlasConfigV1* cfg,
    AtlasContextHandle* out_ctx,
    AtlasStatusRecordV1* out_status) {
  if (!cfg || cfg->struct_size < sizeof(AtlasConfigV1)) {
    write_status(out_status, ATLAS_STATUS_STRUCT_SIZE_INVALID, "AtlasConfigV1 struct_size invalid");
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  if (!atlas_is_abi_compatible(cfg->abi_version)) {
    write_status(out_status, ATLAS_STATUS_ABI_INCOMPATIBLE, "AtlasConfigV1 ABI version incompatible");
    return ATLAS_STATUS_ABI_INCOMPATIBLE;
  }
  if (!out_ctx) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "out_ctx is null");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  *out_ctx = nullptr;

  int dev_count = 0;
  if (cudaGetDeviceCount(&dev_count) != cudaSuccess || dev_count <= 0) {
    write_status(out_status, ATLAS_STATUS_DEVICE_MISMATCH, "No CUDA devices available for cuBLASLt");
    return ATLAS_STATUS_DEVICE_MISMATCH;
  }
  if (cfg->device_index >= static_cast<uint32_t>(dev_count)) {
    write_status(out_status, ATLAS_STATUS_DEVICE_MISMATCH, "CUDA device_index out of range");
    return ATLAS_STATUS_DEVICE_MISMATCH;
  }
  if (cudaSetDevice(static_cast<int>(cfg->device_index)) != cudaSuccess) {
    write_status(out_status, ATLAS_STATUS_DEVICE_MISMATCH, "cudaSetDevice failed");
    return ATLAS_STATUS_DEVICE_MISMATCH;
  }

  cudaDeviceProp props{};
  if (cudaGetDeviceProperties(&props, static_cast<int>(cfg->device_index)) != cudaSuccess) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, "cudaGetDeviceProperties failed");
    return ATLAS_STATUS_INTERNAL_ERROR;
  }

  auto* ctx = new (std::nothrow) AtlasCublasLtContext{};
  if (!ctx) {
    write_status(out_status, ATLAS_STATUS_OUT_OF_MEMORY, "Failed to allocate AtlasCublasLtContext");
    return ATLAS_STATUS_OUT_OF_MEMORY;
  }
  ctx->device_index = cfg->device_index;
  ctx->sm_major = props.major;
  ctx->sm_minor = props.minor;
  ctx->workspace_size = 4u * 1024u * 1024u;

  if (cublasLtCreate(&ctx->lt_handle) != CUBLAS_STATUS_SUCCESS) {
    delete ctx;
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, "cublasLtCreate failed");
    return ATLAS_STATUS_INTERNAL_ERROR;
  }
  if (cudaStreamCreate(&ctx->stream) != cudaSuccess) {
    cublasLtDestroy(ctx->lt_handle);
    delete ctx;
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, "cudaStreamCreate failed");
    return ATLAS_STATUS_INTERNAL_ERROR;
  }
  if (cudaMalloc(&ctx->workspace, ctx->workspace_size) != cudaSuccess) {
    cudaStreamDestroy(ctx->stream);
    cublasLtDestroy(ctx->lt_handle);
    delete ctx;
    write_status(out_status, ATLAS_STATUS_OUT_OF_MEMORY, "cudaMalloc workspace failed");
    return ATLAS_STATUS_OUT_OF_MEMORY;
  }

  *out_ctx = reinterpret_cast<AtlasContextHandle>(ctx);
  char msg[256];
  std::snprintf(
      msg,
      sizeof(msg),
      "device=cuda:%u cublaslt=1 sm=%d.%d precision=fp32_pedantic gpu_topk=1 stream=internal_backend_managed",
      ctx->device_index,
      ctx->sm_major,
      ctx->sm_minor);
  write_status(out_status, ATLAS_STATUS_OK, msg);
  return ATLAS_STATUS_OK;
}

static void lt_destroy_ctx(AtlasContextHandle ctx_handle) {
  auto* ctx = reinterpret_cast<AtlasCublasLtContext*>(ctx_handle);
  if (!ctx) return;
  if (ctx->d_q_raw_buf) cudaFree(ctx->d_q_raw_buf);
  if (ctx->d_q_buf) cudaFree(ctx->d_q_buf);
  if (ctx->d_c_raw_buf) cudaFree(ctx->d_c_raw_buf);
  if (ctx->d_c_buf) cudaFree(ctx->d_c_buf);
  if (ctx->d_d_buf) cudaFree(ctx->d_d_buf);
  if (ctx->d_out_idx) cudaFree(ctx->d_out_idx);
  if (ctx->d_out_scr) cudaFree(ctx->d_out_scr);
  if (ctx->workspace) cudaFree(ctx->workspace);
  if (ctx->stream) cudaStreamDestroy(ctx->stream);
  if (ctx->lt_handle) cublasLtDestroy(ctx->lt_handle);
  delete ctx;
}

static uint64_t hash_corpus_bytes_fnv1a(const void* data, size_t byte_len) {
  const uint8_t* p = static_cast<const uint8_t*>(data);
  uint64_t h = 14695981039346656037ULL;
  // Process 8 bytes at a time for fast host-side cache-identity verification.
  size_t i = 0;
  for (; i + 8 <= byte_len; i += 8) {
    uint64_t word = 0;
    std::memcpy(&word, p + i, sizeof(word));
    h ^= word;
    h *= 1099511628211ULL;
  }
  for (; i < byte_len; ++i) {
    h ^= p[i];
    h *= 1099511628211ULL;
  }
  return h;
}

static void lt_free_buf(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  std::free(ptr);
}

static int32_t lt_batch_cosine_topk(
    AtlasContextHandle ctx_handle,
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    AtlasTopKOutputV1* out_topk,
    AtlasStatusRecordV1* out_status) {
  auto* ctx = reinterpret_cast<AtlasCublasLtContext*>(ctx_handle);
  if (!ctx) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "Null AtlasContextHandle");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  const int32_t in_rc = atlas_validate_batch_cosine_inputs_v1(queries, corpus, out_topk);
  if (in_rc != ATLAS_STATUS_OK) {
    write_status(out_status, in_rc, "Invalid batch_cosine_topk inputs");
    return in_rc;
  }

  if (cudaSetDevice(static_cast<int>(ctx->device_index)) != cudaSuccess) {
    write_status(out_status, ATLAS_STATUS_DEVICE_MISMATCH, "cudaSetDevice failed");
    return ATLAS_STATUS_DEVICE_MISMATCH;
  }

  const uint32_t q_count = static_cast<uint32_t>(queries->shape[0]);
  const uint32_t n_count = static_cast<uint32_t>(corpus->shape[0]);
  const uint32_t dim = static_cast<uint32_t>(queries->shape[1]);
  const uint32_t k = out_topk->k < n_count ? out_topk->k : n_count;

  const size_t q_bytes = static_cast<size_t>(q_count) * dim * sizeof(float);
  const size_t c_bytes = static_cast<size_t>(n_count) * dim * sizeof(float);
  const size_t d_bytes = static_cast<size_t>(q_count) * n_count * sizeof(float);
  const size_t out_idx_bytes = static_cast<size_t>(q_count) * out_topk->k * sizeof(uint32_t);
  const size_t out_scr_bytes = static_cast<size_t>(q_count) * out_topk->k * sizeof(float);

  if (ensure_device_buf(&ctx->d_q_raw_buf, &ctx->d_q_raw_cap_bytes, q_bytes) != ATLAS_STATUS_OK ||
      ensure_device_buf(&ctx->d_q_buf, &ctx->d_q_cap_bytes, q_bytes) != ATLAS_STATUS_OK ||
      ensure_device_buf(&ctx->d_c_buf, &ctx->d_c_cap_bytes, c_bytes) != ATLAS_STATUS_OK ||
      ensure_device_buf(&ctx->d_d_buf, &ctx->d_d_cap_bytes, d_bytes) != ATLAS_STATUS_OK ||
      ensure_device_buf(&ctx->d_out_idx, &ctx->d_out_idx_cap_bytes, out_idx_bytes) != ATLAS_STATUS_OK ||
      ensure_device_buf(&ctx->d_out_scr, &ctx->d_out_scr_cap_bytes, out_scr_bytes) != ATLAS_STATUS_OK) {
    ctx->cached_corpus_ptr = nullptr;
    write_status(out_status, ATLAS_STATUS_OUT_OF_MEMORY, "cudaMalloc persistent buffer failed");
    return ATLAS_STATUS_OUT_OF_MEMORY;
  }

  // GPU-side L2 normalization of queries
  cudaMemcpyAsync(ctx->d_q_raw_buf, queries->data_ptr, q_bytes, cudaMemcpyHostToDevice, ctx->stream);
  atlas_launch_l2_normalize_rows_f32(ctx->d_q_raw_buf, ctx->d_q_buf, q_count, dim, ctx->stream);

  const uint64_t corpus_hash = ((corpus->flags & ATLAS_TENSOR_FLAG_READ_ONLY) != 0u)
      ? hash_corpus_bytes_fnv1a(corpus->data_ptr, c_bytes)
      : 0ULL;

  const bool corpus_resident_hit =
      (corpus->flags & ATLAS_TENSOR_FLAG_READ_ONLY) != 0u &&
      ctx->cached_corpus_ptr == corpus->data_ptr &&
      ctx->cached_corpus_hash == corpus_hash &&
      ctx->cached_n == n_count &&
      ctx->cached_dim == dim;

  if (!corpus_resident_hit) {
    if (ensure_device_buf(&ctx->d_c_raw_buf, &ctx->d_c_raw_cap_bytes, c_bytes) != ATLAS_STATUS_OK) {
      ctx->cached_corpus_ptr = nullptr;
      ctx->cached_corpus_hash = 0ULL;
      write_status(out_status, ATLAS_STATUS_OUT_OF_MEMORY, "cudaMalloc corpus raw buffer failed");
      return ATLAS_STATUS_OUT_OF_MEMORY;
    }
    cudaMemcpyAsync(ctx->d_c_raw_buf, corpus->data_ptr, c_bytes, cudaMemcpyHostToDevice, ctx->stream);
    atlas_launch_l2_normalize_rows_f32(ctx->d_c_raw_buf, ctx->d_c_buf, n_count, dim, ctx->stream);
    if ((corpus->flags & ATLAS_TENSOR_FLAG_READ_ONLY) != 0u) {
      ctx->cached_corpus_ptr = corpus->data_ptr;
      ctx->cached_corpus_hash = corpus_hash;
      ctx->cached_n = n_count;
      ctx->cached_dim = dim;
    } else {
      ctx->cached_corpus_ptr = nullptr;
      ctx->cached_corpus_hash = 0ULL;
    }
  }

  // Explicit FP32 pedantic compute policy (no silent TF32/FP16 truncation).
  cublasLtMatmulDesc_t op_desc = nullptr;
  cublasLtMatrixLayout_t a_desc = nullptr, b_desc = nullptr, d_desc = nullptr;

  const cublasOperation_t op_t = CUBLAS_OP_T;
  const cublasOperation_t op_n = CUBLAS_OP_N;
  cublasStatus_t st = cublasLtMatmulDescCreate(&op_desc, CUBLAS_COMPUTE_32F_PEDANTIC, CUDA_R_32F);
  if (st == CUBLAS_STATUS_SUCCESS) st = cublasLtMatmulDescSetAttribute(op_desc, CUBLASLT_MATMUL_DESC_TRANSA, &op_t, sizeof(op_t));
  if (st == CUBLAS_STATUS_SUCCESS) st = cublasLtMatmulDescSetAttribute(op_desc, CUBLASLT_MATMUL_DESC_TRANSB, &op_n, sizeof(op_n));
  if (st == CUBLAS_STATUS_SUCCESS) st = cublasLtMatrixLayoutCreate(&a_desc, CUDA_R_32F, dim, n_count, dim);
  if (st == CUBLAS_STATUS_SUCCESS) st = cublasLtMatrixLayoutCreate(&b_desc, CUDA_R_32F, dim, q_count, dim);
  if (st == CUBLAS_STATUS_SUCCESS) st = cublasLtMatrixLayoutCreate(&d_desc, CUDA_R_32F, n_count, q_count, n_count);

  if (st == CUBLAS_STATUS_SUCCESS && (!ctx->algo_valid || ctx->algo_q != q_count || ctx->algo_n != n_count || ctx->algo_dim != dim)) {
    cublasLtMatmulPreference_t pref = nullptr;
    int returned_algo = 0;
    st = cublasLtMatmulPreferenceCreate(&pref);
    if (st == CUBLAS_STATUS_SUCCESS) {
      st = cublasLtMatmulPreferenceSetAttribute(pref, CUBLASLT_MATMUL_PREF_MAX_WORKSPACE_BYTES, &ctx->workspace_size, sizeof(ctx->workspace_size));
    }
    if (st == CUBLAS_STATUS_SUCCESS) {
      st = cublasLtMatmulAlgoGetHeuristic(ctx->lt_handle, op_desc, a_desc, b_desc, d_desc, d_desc, pref, 1, &ctx->cached_heuristic, &returned_algo);
    }
    if (pref) cublasLtMatmulPreferenceDestroy(pref);
    if (st == CUBLAS_STATUS_SUCCESS && returned_algo > 0) {
      ctx->algo_valid = true;
      ctx->algo_q = q_count;
      ctx->algo_n = n_count;
      ctx->algo_dim = dim;
    } else if (st == CUBLAS_STATUS_SUCCESS) {
      st = CUBLAS_STATUS_NOT_SUPPORTED;
    }
  }

  if (st == CUBLAS_STATUS_SUCCESS) {
    const float alpha = 1.0f;
    const float beta = 0.0f;
    st = cublasLtMatmul(
        ctx->lt_handle,
        op_desc,
        &alpha,
        ctx->d_c_buf, a_desc,
        ctx->d_q_buf, b_desc,
        &beta,
        ctx->d_d_buf, d_desc,
        ctx->d_d_buf, d_desc,
        &ctx->cached_heuristic.algo,
        ctx->workspace,
        ctx->workspace_size,
        ctx->stream);
  }

  if (d_desc) cublasLtMatrixLayoutDestroy(d_desc);
  if (b_desc) cublasLtMatrixLayoutDestroy(b_desc);
  if (a_desc) cublasLtMatrixLayoutDestroy(a_desc);
  if (op_desc) cublasLtMatmulDescDestroy(op_desc);

  if (st != CUBLAS_STATUS_SUCCESS) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, "cublasLtMatmul failed");
    return ATLAS_STATUS_INTERNAL_ERROR;
  }

  // GPU-side canonical Top-K (score desc, ordinal asc): only q_count * k indices/scores cross PCIe.
  atlas_launch_canonical_topk_f32(
      ctx->d_d_buf, q_count, n_count, k, out_topk->k, ctx->d_out_idx, ctx->d_out_scr, ctx->stream);

  cudaMemcpyAsync(out_topk->out_indices, ctx->d_out_idx, out_idx_bytes, cudaMemcpyDeviceToHost, ctx->stream);
  cudaMemcpyAsync(out_topk->out_scores, ctx->d_out_scr, out_scr_bytes, cudaMemcpyDeviceToHost, ctx->stream);
  cudaStreamSynchronize(ctx->stream);

  write_status(
      out_status,
      ATLAS_STATUS_OK,
      corpus_resident_hit ? "executed=cublaslt gpu_topk=1 corpus_cache=HIT" : "executed=cublaslt gpu_topk=1 corpus_cache=MISS");
  return ATLAS_STATUS_OK;
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < sizeof(AtlasNativeBackendVTableV1)) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  out_vtable->abi_version = ATLAS_NATIVE_ABI_V1;
  out_vtable->capabilities = ATLAS_CAP_CUDA_COMPUTE | ATLAS_CAP_BATCH_COSINE_TOPK;
  out_vtable->backend_name = "atlas_backend_cublaslt_cu128";
  out_vtable->backend_revision = "v12.8.0";
  out_vtable->create_context = lt_create_ctx;
  out_vtable->destroy_context = lt_destroy_ctx;
  out_vtable->batch_cosine_topk = lt_batch_cosine_topk;
  out_vtable->free_backend_buffer = lt_free_buf;
  return ATLAS_STATUS_OK;
}
