#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "atlas_native_backend_loader_v1.h"

int main(int argc, char** argv) {
  assert(argc == 5);
  const char* dll_v1_0 = argv[1];
  const char* dll_v1_2 = argv[2];
  const char* dll_v2_bad = argv[3];
  const char* dll_nosym = argv[4];

  /* Reject relative paths to prevent cwd/PATH hijacking */
  AtlasLoadedBackendV1 rel_be;
  assert(atlas_load_backend_by_path_v1("relative_backend.dll", &rel_be) == ATLAS_STATUS_INVALID_ARGUMENT);

  /* Reject missing DLL cleanly */
  AtlasLoadedBackendV1 miss_be;
  assert(atlas_load_backend_by_path_v1("C:\\nonexistent\\missing_atlas_backend.dll", &miss_be) == ATLAS_STATUS_INTERNAL_ERROR);

  /* Reject DLL missing mandatory atlas_discover_backend_v1 symbol */
  AtlasLoadedBackendV1 nosym_be;
  assert(atlas_load_backend_by_path_v1(dll_nosym, &nosym_be) == ATLAS_STATUS_NOT_SUPPORTED);

  /* Reject incompatible major ABI v2.0 before creating context */
  AtlasLoadedBackendV1 bad_be;
  assert(atlas_load_backend_by_path_v1(dll_v2_bad, &bad_be) == ATLAS_STATUS_ABI_INCOMPATIBLE);

  /* Load two compatible backend revisions (1.0 and 1.2) and verify operation parity */
  const char* paths[2] = { dll_v1_0, dll_v1_2 };
  float q_buf[4] = { 0.5f, 0.5f, 0.5f, 0.5f };
  float c_buf[4] = { 1.0f, 0.0f, 1.0f, 0.0f };

  for (int i = 0; i < 2; ++i) {
    AtlasLoadedBackendV1 be;
    assert(atlas_load_backend_by_path_v1(paths[i], &be) == ATLAS_STATUS_OK);

    AtlasConfigV1 cfg = { (uint32_t)sizeof(AtlasConfigV1), atlas_get_abi_version(), ATLAS_DEVICE_CPU_HOST, 0u, 1u, 1u, 1024ull };
    AtlasContextHandle ctx = NULL;
    AtlasStatusRecordV1 st;
    memset(&st, 0, sizeof(st));
    assert(atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) == ATLAS_STATUS_OK);

    /* Unload must be blocked while context is live (11.5) */
    assert(atlas_unload_backend_v1(&be) == ATLAS_STATUS_OWNERSHIP_AMBIGUOUS);

    AtlasTensorViewV1 q_view = {
      (uint32_t)sizeof(AtlasTensorViewV1), atlas_get_abi_version(),
      ATLAS_DTYPE_F32, ATLAS_DEVICE_CPU_HOST, ATLAS_LAYOUT_CONTIGUOUS,
      ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY,
      2u, 4u, sizeof(q_buf), q_buf, { 1, 4, 0, 0 }, { 4, 1, 0, 0 }
    };
    AtlasTensorViewV1 c_view = q_view;
    c_view.data_ptr = c_buf;
    uint32_t out_idx[1] = { 99u };
    float out_scr[1] = { 0.0f };
    AtlasTopKOutputV1 out_topk = { (uint32_t)sizeof(AtlasTopKOutputV1), atlas_get_abi_version(), 1u, 1u, out_idx, out_scr };

    assert(be.vtable.batch_cosine_topk(ctx, &q_view, &c_view, &out_topk, &st) == ATLAS_STATUS_OK);
    assert(out_idx[0] == 0u);
    assert(out_scr[0] > 0.99f && out_scr[0] < 1.01f);

    /* 19.7 / 22.7: Repeated caller-owned native calls without cross-DLL allocator leak */
    for (int iter = 0; iter < 1000; ++iter) {
      assert(be.vtable.batch_cosine_topk(ctx, &q_view, &c_view, &out_topk, &st) == ATLAS_STATUS_OK);
      assert(out_idx[0] == 0u);
    }

    atlas_backend_destroy_context_v1(&be, ctx);
    assert(atlas_unload_backend_v1(&be) == ATLAS_STATUS_OK);
    /* Old-generation unloaded handle must fail closed on reuse */
    assert(be.module_handle == NULL);
    assert(atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK);
  }

  /* 10.5: Repeated 20-cycle load -> execute -> destroy -> unload (FreeLibrary) stress */
  for (int cycle = 0; cycle < 20; ++cycle) {
    AtlasLoadedBackendV1 cycle_be;
    assert(atlas_load_backend_by_path_v1(dll_v1_0, &cycle_be) == ATLAS_STATUS_OK);
    AtlasConfigV1 cfg = { (uint32_t)sizeof(AtlasConfigV1), atlas_get_abi_version(), ATLAS_DEVICE_CPU_HOST, 0u, 1u, 1u, 1024ull };
    AtlasContextHandle ctx = NULL;
    AtlasStatusRecordV1 st;
    memset(&st, 0, sizeof(st));
    assert(atlas_backend_create_context_v1(&cycle_be, &cfg, &ctx, &st) == ATLAS_STATUS_OK);
    assert(atlas_unload_backend_v1(&cycle_be) == ATLAS_STATUS_OWNERSHIP_AMBIGUOUS);
    atlas_backend_destroy_context_v1(&cycle_be, ctx);
    assert(atlas_unload_backend_v1(&cycle_be) == ATLAS_STATUS_OK);
    assert(cycle_be.module_handle == NULL);
  }

  printf("atlas_backend_loader_test=PASS\n");
  return 0;
}
