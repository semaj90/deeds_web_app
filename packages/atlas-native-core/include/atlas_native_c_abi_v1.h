#ifndef ATLAS_NATIVE_C_ABI_V1_H
#define ATLAS_NATIVE_C_ABI_V1_H

/*
 * AtlasNativeCAbiV1 — Standalone C11/C++17 ABI header (OpenSpec Section 9).
 *
 * Isolation & Evolution Rules:
 * - Zero dependency on Node/V8/N-API, LibTorch/ATen/c10, CUDA runtime/driver
 *   handle types (cudaStream_t, cudaEvent_t, CUcontext), or C++ STL containers
 *   (std::string, std::vector, std::span, std::exception).
 * - Append-only evolution within major version 1: existing enum values, struct
 *   field offsets, and vtable slots MUST NEVER change; new fields may only be
 *   appended at the end of a struct and gated by `struct_size` + `abi_version`.
 * - Caller-allocated input/output buffers are the default ownership model.
 *   Where backend allocation is unavoidable, the creator backend MUST expose a
 *   paired release function and free its own allocations.
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define ATLAS_NATIVE_ABI_VERSION_MAJOR 1u
#define ATLAS_NATIVE_ABI_VERSION_MINOR 0u
#define ATLAS_NATIVE_ABI_MAKE_VERSION(maj, min) ((((uint32_t)(maj)) << 16) | ((uint32_t)(min) & 0xFFFFu))
#define ATLAS_NATIVE_ABI_V1 ATLAS_NATIVE_ABI_MAKE_VERSION(ATLAS_NATIVE_ABI_VERSION_MAJOR, ATLAS_NATIVE_ABI_VERSION_MINOR)

#if defined(_WIN32)
  #if defined(ATLAS_NATIVE_EXPORTS)
    #define ATLAS_ABI_EXPORT __declspec(dllexport)
  #else
    #define ATLAS_ABI_EXPORT
  #endif
#else
  #define ATLAS_ABI_EXPORT __attribute__((visibility("default")))
#endif

typedef enum AtlasStatusCode {
  ATLAS_STATUS_OK = 0,
  ATLAS_STATUS_INVALID_ARGUMENT = 1,
  ATLAS_STATUS_ABI_INCOMPATIBLE = 2,
  ATLAS_STATUS_STRUCT_SIZE_INVALID = 3,
  ATLAS_STATUS_OWNERSHIP_AMBIGUOUS = 4,
  ATLAS_STATUS_DEVICE_MISMATCH = 5,
  ATLAS_STATUS_ALIGNMENT_INVALID = 6,
  ATLAS_STATUS_NOT_SUPPORTED = 7,
  ATLAS_STATUS_OUT_OF_MEMORY = 8,
  ATLAS_STATUS_INTERNAL_ERROR = 9
} AtlasStatusCode;

typedef enum AtlasDtype {
  ATLAS_DTYPE_F32 = 1,
  ATLAS_DTYPE_F16 = 2,
  ATLAS_DTYPE_BF16 = 3,
  ATLAS_DTYPE_I8 = 4,
  ATLAS_DTYPE_U8 = 5,
  ATLAS_DTYPE_I32 = 6,
  ATLAS_DTYPE_U32 = 7,
  ATLAS_DTYPE_I64 = 8,
  ATLAS_DTYPE_U64 = 9
} AtlasDtype;

typedef enum AtlasMemoryDevice {
  ATLAS_DEVICE_UNKNOWN = 0,
  ATLAS_DEVICE_CPU_HOST = 1,
  ATLAS_DEVICE_CPU_PINNED = 2,
  ATLAS_DEVICE_CUDA = 3
} AtlasMemoryDevice;

typedef enum AtlasTensorLayout {
  ATLAS_LAYOUT_CONTIGUOUS = 1,
  ATLAS_LAYOUT_STRIDED = 2
} AtlasTensorLayout;

typedef enum AtlasOperation {
  ATLAS_OP_BATCH_COSINE_TOPK = 1,
  ATLAS_OP_RADIX_SORT_U64 = 2,
  ATLAS_OP_DENSE_GEMM = 3,
  ATLAS_OP_FEATURE_PROJECTION = 4
} AtlasOperation;

typedef enum AtlasTensorFlags {
  ATLAS_TENSOR_FLAG_NONE = 0u,
  ATLAS_TENSOR_FLAG_CALLER_OWNED = 1u << 0,
  ATLAS_TENSOR_FLAG_READ_ONLY = 1u << 1,
  ATLAS_TENSOR_FLAG_L2_NORMALIZED = 1u << 2
} AtlasTensorFlags;

typedef enum AtlasCapabilityBits {
  ATLAS_CAP_NONE = 0u,
  ATLAS_CAP_CPU_SIMD = 1u << 0,
  ATLAS_CAP_CUDA_COMPUTE = 1u << 1,
  ATLAS_CAP_BATCH_COSINE_TOPK = 1u << 2,
  ATLAS_CAP_RADIX_SORT = 1u << 3,
  ATLAS_CAP_CUVS_ANN = 1u << 4,
  ATLAS_CAP_LIBTORCH = 1u << 5
} AtlasCapabilityBits;

typedef struct AtlasContext_t* AtlasContextHandle;
typedef struct AtlasArtifact_t* AtlasArtifactHandle;
typedef struct AtlasIndex_t* AtlasIndexHandle;

typedef struct AtlasStatusRecordV1 {
  uint32_t struct_size;
  uint32_t abi_version;
  int32_t code;
  uint32_t reserved;
  char message[256];
} AtlasStatusRecordV1;

typedef struct AtlasConfigV1 {
  uint32_t struct_size;
  uint32_t abi_version;
  uint32_t preferred_device;
  uint32_t device_index;
  uint32_t max_threads;
  uint32_t deterministic_required;
  uint64_t memory_budget_bytes;
} AtlasConfigV1;

typedef struct AtlasTensorViewV1 {
  uint32_t struct_size;
  uint32_t abi_version;
  uint32_t dtype;
  uint32_t device;
  uint32_t layout;
  uint32_t flags;
  uint32_t ndim;
  uint32_t alignment_bytes;
  uint64_t byte_length;
  const void* data_ptr;
  int64_t shape[4];
  int64_t strides[4];
} AtlasTensorViewV1;

typedef struct AtlasTopKOutputV1 {
  uint32_t struct_size;
  uint32_t abi_version;
  uint32_t query_count;
  uint32_t k;
  uint32_t* out_indices;
  float* out_scores;
} AtlasTopKOutputV1;

typedef struct AtlasNativeBackendVTableV1 {
  uint32_t struct_size;
  uint32_t abi_version;
  uint64_t capabilities;
  const char* backend_name;
  const char* backend_revision;
  int32_t (*create_context)(const AtlasConfigV1* config, AtlasContextHandle* out_ctx, AtlasStatusRecordV1* out_status);
  void (*destroy_context)(AtlasContextHandle ctx);
  int32_t (*batch_cosine_topk)(
      AtlasContextHandle ctx,
      const AtlasTensorViewV1* queries,
      const AtlasTensorViewV1* corpus,
      AtlasTopKOutputV1* out_topk,
      AtlasStatusRecordV1* out_status);
  void (*free_backend_buffer)(AtlasContextHandle ctx, void* ptr);
} AtlasNativeBackendVTableV1;

static inline uint32_t atlas_get_abi_version(void) {
  return ATLAS_NATIVE_ABI_V1;
}

static inline int atlas_is_abi_compatible(uint32_t backend_abi_version) {
  uint32_t maj = (backend_abi_version >> 16) & 0xFFFFu;
  uint32_t min = backend_abi_version & 0xFFFFu;
  return (maj == ATLAS_NATIVE_ABI_VERSION_MAJOR) && (min >= ATLAS_NATIVE_ABI_VERSION_MINOR);
}

static inline int32_t atlas_validate_tensor_view_v1(const AtlasTensorViewV1* view, uint32_t expected_device) {
  if (!view || view->struct_size < sizeof(AtlasTensorViewV1)) return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  if (!atlas_is_abi_compatible(view->abi_version)) return ATLAS_STATUS_ABI_INCOMPATIBLE;
  if (!view->data_ptr || view->device == ATLAS_DEVICE_UNKNOWN) return ATLAS_STATUS_OWNERSHIP_AMBIGUOUS;
  if ((view->flags & ATLAS_TENSOR_FLAG_CALLER_OWNED) == 0u) return ATLAS_STATUS_OWNERSHIP_AMBIGUOUS;
  if (expected_device != ATLAS_DEVICE_UNKNOWN && view->device != expected_device) return ATLAS_STATUS_DEVICE_MISMATCH;
  if (view->ndim == 0u || view->ndim > 4u) return ATLAS_STATUS_INVALID_ARGUMENT;
  if (view->alignment_bytes != 0u && (((uintptr_t)view->data_ptr) % view->alignment_bytes) != 0u) {
    return ATLAS_STATUS_ALIGNMENT_INVALID;
  }
  return ATLAS_STATUS_OK;
}

static inline int32_t atlas_validate_batch_cosine_inputs_v1(
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    const AtlasTopKOutputV1* out_topk) {
  int32_t q_rc = atlas_validate_tensor_view_v1(queries, ATLAS_DEVICE_CPU_HOST);
  if (q_rc != ATLAS_STATUS_OK) return q_rc;
  int32_t c_rc = atlas_validate_tensor_view_v1(corpus, ATLAS_DEVICE_CPU_HOST);
  if (c_rc != ATLAS_STATUS_OK) return c_rc;
  if (queries->dtype != ATLAS_DTYPE_F32 || corpus->dtype != ATLAS_DTYPE_F32) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (queries->ndim != 2u || corpus->ndim != 2u ||
      queries->shape[0] <= 0 || corpus->shape[0] <= 0 ||
      queries->shape[1] <= 0 || queries->shape[1] != corpus->shape[1]) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (!out_topk || out_topk->struct_size < sizeof(AtlasTopKOutputV1) ||
      !out_topk->out_indices || !out_topk->out_scores ||
      out_topk->query_count != (uint32_t)queries->shape[0] || out_topk->k == 0u) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  return ATLAS_STATUS_OK;
}

static inline void atlas_select_row_topk_canonical_v1(
    const float* row_scores,
    uint32_t n_count,
    uint32_t k,
    uint32_t* dst_idx,
    float* dst_scr) {
  for (uint32_t j = 0u; j < k; ++j) {
    dst_idx[j] = UINT32_MAX;
    dst_scr[j] = -3.402823466e+38F;
  }
  for (uint32_t n = 0u; n < n_count; ++n) {
    float sim = row_scores[n];
    for (uint32_t j = 0u; j < k; ++j) {
      if (sim > dst_scr[j] || (sim == dst_scr[j] && n < dst_idx[j])) {
        for (uint32_t s = k - 1u; s > j; --s) {
          dst_scr[s] = dst_scr[s - 1u];
          dst_idx[s] = dst_idx[s - 1u];
        }
        dst_scr[j] = sim;
        dst_idx[j] = n;
        break;
      }
    }
  }
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable);

#ifdef __cplusplus
}
#endif

#endif /* ATLAS_NATIVE_C_ABI_V1_H */
