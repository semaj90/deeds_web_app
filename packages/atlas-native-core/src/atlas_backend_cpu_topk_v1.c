#define ATLAS_NATIVE_EXPORTS
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "atlas_native_c_abi_v1.h"

static int32_t cpu_create_ctx(const AtlasConfigV1* cfg, AtlasContextHandle* out_ctx, AtlasStatusRecordV1* out_status) {
  if (!cfg || cfg->struct_size < sizeof(AtlasConfigV1)) return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  if (!atlas_is_abi_compatible(cfg->abi_version)) return ATLAS_STATUS_ABI_INCOMPATIBLE;
  if (!out_ctx) return ATLAS_STATUS_INVALID_ARGUMENT;
  *out_ctx = (AtlasContextHandle)(uintptr_t)0x2001;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
  }
  return ATLAS_STATUS_OK;
}

static void cpu_destroy_ctx(AtlasContextHandle ctx) {
  (void)ctx;
}

static void cpu_free_buf(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  free(ptr);
}

static int32_t cpu_batch_cosine_topk(
    AtlasContextHandle ctx,
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    AtlasTopKOutputV1* out_topk,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  (void)out_status;
  int32_t q_rc = atlas_validate_tensor_view_v1(queries, ATLAS_DEVICE_CPU_HOST);
  int32_t c_rc = atlas_validate_tensor_view_v1(corpus, ATLAS_DEVICE_CPU_HOST);
  if (q_rc != ATLAS_STATUS_OK) return q_rc;
  if (c_rc != ATLAS_STATUS_OK) return c_rc;
  if (queries->dtype != ATLAS_DTYPE_F32 || corpus->dtype != ATLAS_DTYPE_F32) return ATLAS_STATUS_INVALID_ARGUMENT;
  if (queries->ndim != 2u || corpus->ndim != 2u || queries->shape[1] != corpus->shape[1] || queries->shape[1] <= 0) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (!out_topk || out_topk->struct_size < sizeof(AtlasTopKOutputV1) ||
      !out_topk->out_indices || !out_topk->out_scores ||
      out_topk->query_count != (uint32_t)queries->shape[0] || out_topk->k == 0u) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  uint32_t q_count = (uint32_t)queries->shape[0];
  uint32_t n_count = (uint32_t)corpus->shape[0];
  uint32_t dim = (uint32_t)queries->shape[1];
  uint32_t k = out_topk->k < n_count ? out_topk->k : n_count;
  const float* q_data = (const float*)queries->data_ptr;
  const float* c_data = (const float*)corpus->data_ptr;

  float* c_norms = (float*)malloc((size_t)n_count * sizeof(float));
  if (!c_norms) return ATLAS_STATUS_OUT_OF_MEMORY;
  for (uint32_t n = 0; n < n_count; ++n) {
    double ss = 0.0;
    const float* row = c_data + (size_t)n * dim;
    for (uint32_t d = 0; d < dim; ++d) ss += (double)row[d] * (double)row[d];
    c_norms[n] = (ss > 0.0) ? (float)sqrt(ss) : 1.0f;
  }

  for (uint32_t q = 0; q < q_count; ++q) {
    const float* q_row = q_data + (size_t)q * dim;
    double q_ss = 0.0;
    for (uint32_t d = 0; d < dim; ++d) q_ss += (double)q_row[d] * (double)q_row[d];
    float q_norm = (q_ss > 0.0) ? (float)sqrt(q_ss) : 1.0f;

    uint32_t* dst_idx = out_topk->out_indices + (size_t)q * out_topk->k;
    float* dst_scr = out_topk->out_scores + (size_t)q * out_topk->k;
    for (uint32_t j = 0; j < k; ++j) {
      dst_idx[j] = UINT32_MAX;
      dst_scr[j] = -INFINITY;
    }

    for (uint32_t n = 0; n < n_count; ++n) {
      const float* c_row = c_data + (size_t)n * dim;
      double dot = 0.0;
      for (uint32_t d = 0; d < dim; ++d) dot += (double)q_row[d] * (double)c_row[d];
      float sim = (float)(dot / ((double)q_norm * (double)c_norms[n]));

      /* Canonical deterministic tie order: higher score first, then smaller ordinal n. */
      for (uint32_t j = 0; j < k; ++j) {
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

  free(c_norms);
  return ATLAS_STATUS_OK;
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < sizeof(AtlasNativeBackendVTableV1)) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  out_vtable->abi_version = ATLAS_NATIVE_ABI_V1;
  out_vtable->capabilities = ATLAS_CAP_CPU_SIMD | ATLAS_CAP_BATCH_COSINE_TOPK;
  out_vtable->backend_name = "atlas_backend_cpu_topk_v1";
  out_vtable->backend_revision = "v1.0.0";
  out_vtable->create_context = cpu_create_ctx;
  out_vtable->destroy_context = cpu_destroy_ctx;
  out_vtable->batch_cosine_topk = cpu_batch_cosine_topk;
  out_vtable->free_backend_buffer = cpu_free_buf;
  return ATLAS_STATUS_OK;
}
