#include <assert.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "atlas_native_c_abi_v1.h"

static int32_t mock_create_ctx(const AtlasConfigV1* cfg, AtlasContextHandle* out_ctx, AtlasStatusRecordV1* out_status) {
  if (!cfg || cfg->struct_size < sizeof(AtlasConfigV1)) return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  if (!out_ctx) return ATLAS_STATUS_INVALID_ARGUMENT;
  *out_ctx = (AtlasContextHandle)(uintptr_t)0x1;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
  }
  return ATLAS_STATUS_OK;
}

static void mock_destroy_ctx(AtlasContextHandle ctx) {
  (void)ctx;
}

static int32_t mock_topk(
    AtlasContextHandle ctx,
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    AtlasTopKOutputV1* out_topk,
    AtlasStatusRecordV1* out_status) {
  int32_t q_ok = atlas_validate_tensor_view_v1(queries, ATLAS_DEVICE_CPU_HOST);
  int32_t c_ok = atlas_validate_tensor_view_v1(corpus, ATLAS_DEVICE_CPU_HOST);
  (void)ctx;
  (void)out_status;
  if (q_ok != ATLAS_STATUS_OK) return q_ok;
  if (c_ok != ATLAS_STATUS_OK) return c_ok;
  if (!out_topk || !out_topk->out_indices || !out_topk->out_scores) return ATLAS_STATUS_INVALID_ARGUMENT;
  out_topk->out_indices[0] = 0u;
  out_topk->out_scores[0] = 1.0f;
  return ATLAS_STATUS_OK;
}

static void mock_free(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  (void)ptr;
}

int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < sizeof(AtlasNativeBackendVTableV1)) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  out_vtable->abi_version = ATLAS_NATIVE_ABI_MAKE_VERSION(1u, 1u);
  out_vtable->capabilities = ATLAS_CAP_CPU_SIMD | ATLAS_CAP_BATCH_COSINE_TOPK;
  out_vtable->backend_name = "atlas_cpu_mock";
  out_vtable->backend_revision = "v1.1";
  out_vtable->create_context = mock_create_ctx;
  out_vtable->destroy_context = mock_destroy_ctx;
  out_vtable->batch_cosine_topk = mock_topk;
  out_vtable->free_backend_buffer = mock_free;
  return ATLAS_STATUS_OK;
}

int main(void) {
  assert(atlas_get_abi_version() == ATLAS_NATIVE_ABI_V1);
  assert(atlas_is_abi_compatible(ATLAS_NATIVE_ABI_MAKE_VERSION(1u, 0u)) == 1);
  assert(atlas_is_abi_compatible(ATLAS_NATIVE_ABI_MAKE_VERSION(1u, 2u)) == 1);
  assert(atlas_is_abi_compatible(ATLAS_NATIVE_ABI_MAKE_VERSION(2u, 0u)) == 0);

  assert(offsetof(AtlasConfigV1, struct_size) == 0);
  assert(offsetof(AtlasConfigV1, abi_version) == 4);
  assert(offsetof(AtlasTensorViewV1, struct_size) == 0);
  assert(offsetof(AtlasTensorViewV1, abi_version) == 4);
  assert(offsetof(AtlasTopKOutputV1, struct_size) == 0);
  assert(offsetof(AtlasStatusRecordV1, struct_size) == 0);

  AtlasNativeBackendVTableV1 vtable;
  memset(&vtable, 0, sizeof(vtable));
  vtable.struct_size = (uint32_t)sizeof(vtable);
  assert(atlas_discover_backend_v1(&vtable) == ATLAS_STATUS_OK);
  assert(atlas_is_abi_compatible(vtable.abi_version) == 1);

  AtlasConfigV1 cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.struct_size = (uint32_t)sizeof(cfg);
  cfg.abi_version = atlas_get_abi_version();
  cfg.preferred_device = ATLAS_DEVICE_CPU_HOST;

  AtlasContextHandle ctx = NULL;
  AtlasStatusRecordV1 status;
  memset(&status, 0, sizeof(status));
  assert(vtable.create_context(&cfg, &ctx, &status) == ATLAS_STATUS_OK);

  float q_buf[4] = {1.0f, 0.0f, 0.0f, 0.0f};
  float c_buf[4] = {1.0f, 0.0f, 0.0f, 0.0f};
  uint32_t out_idx[1] = {99u};
  float out_scr[1] = {0.0f};

  AtlasTensorViewV1 q_view;
  memset(&q_view, 0, sizeof(q_view));
  q_view.struct_size = (uint32_t)sizeof(q_view);
  q_view.abi_version = atlas_get_abi_version();
  q_view.dtype = ATLAS_DTYPE_F32;
  q_view.device = ATLAS_DEVICE_CPU_HOST;
  q_view.layout = ATLAS_LAYOUT_CONTIGUOUS;
  q_view.flags = ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY;
  q_view.ndim = 2u;
  q_view.alignment_bytes = 4u;
  q_view.byte_length = sizeof(q_buf);
  q_view.data_ptr = q_buf;
  q_view.shape[0] = 1;
  q_view.shape[1] = 4;

  AtlasTensorViewV1 c_view = q_view;
  c_view.data_ptr = c_buf;

  AtlasTopKOutputV1 topk = {
      (uint32_t)sizeof(AtlasTopKOutputV1),
      atlas_get_abi_version(),
      1u,
      1u,
      out_idx,
      out_scr
  };

  assert(vtable.batch_cosine_topk(ctx, &q_view, &c_view, &topk, &status) == ATLAS_STATUS_OK);
  assert(out_idx[0] == 0u);

  /* Ambiguous pointer without CALLER_OWNED flag must be rejected */
  q_view.flags = ATLAS_TENSOR_FLAG_READ_ONLY;
  assert(vtable.batch_cosine_topk(ctx, &q_view, &c_view, &topk, &status) == ATLAS_STATUS_OWNERSHIP_AMBIGUOUS);

  vtable.destroy_context(ctx);
  printf("atlas_native_c_abi_v1_test=PASS sizeof_vtable=%zu\n", sizeof(AtlasNativeBackendVTableV1));
  return 0;
}
