#define ATLAS_NATIVE_EXPORTS
#include <stddef.h>
#include <stdint.h>
#include "atlas_native_c_abi_v1.h"

#ifndef ATLAS_TEST_BACKEND_MINOR
#define ATLAS_TEST_BACKEND_MINOR 0u
#endif
#ifndef ATLAS_TEST_BACKEND_MAJOR
#define ATLAS_TEST_BACKEND_MAJOR 1u
#endif
#ifndef ATLAS_TEST_BACKEND_NAME
#define ATLAS_TEST_BACKEND_NAME "atlas_cpu_v1_0"
#endif

static int32_t be_create_ctx(const AtlasConfigV1* cfg, AtlasContextHandle* out_ctx, AtlasStatusRecordV1* out_status) {
  if (!cfg || cfg->struct_size < sizeof(AtlasConfigV1)) return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  if (!out_ctx) return ATLAS_STATUS_INVALID_ARGUMENT;
  *out_ctx = (AtlasContextHandle)(uintptr_t)0x1001;
  (void)out_status;
  return ATLAS_STATUS_OK;
}

static void be_destroy_ctx(AtlasContextHandle ctx) {
  (void)ctx;
}

static int32_t be_batch_cosine_topk(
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
  if (!out_topk || !out_topk->out_indices || !out_topk->out_scores || out_topk->k == 0u) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  const float* q = (const float*)queries->data_ptr;
  const float* c = (const float*)corpus->data_ptr;
  uint32_t cols = (uint32_t)queries->shape[1];
  float dot = 0.0f;
  for (uint32_t i = 0; i < cols; ++i) dot += q[i] * c[i];
  out_topk->out_indices[0] = 0u;
  out_topk->out_scores[0] = dot;
  return ATLAS_STATUS_OK;
}

static void be_free_buf(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  (void)ptr;
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < sizeof(AtlasNativeBackendVTableV1)) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  out_vtable->abi_version = ATLAS_NATIVE_ABI_MAKE_VERSION(ATLAS_TEST_BACKEND_MAJOR, ATLAS_TEST_BACKEND_MINOR);
  out_vtable->capabilities = ATLAS_CAP_CPU_SIMD | ATLAS_CAP_BATCH_COSINE_TOPK;
  out_vtable->backend_name = ATLAS_TEST_BACKEND_NAME;
  out_vtable->backend_revision = "rev-1";
  out_vtable->create_context = be_create_ctx;
  out_vtable->destroy_context = be_destroy_ctx;
  out_vtable->batch_cosine_topk = be_batch_cosine_topk;
  out_vtable->free_backend_buffer = be_free_buf;
  return ATLAS_STATUS_OK;
}
