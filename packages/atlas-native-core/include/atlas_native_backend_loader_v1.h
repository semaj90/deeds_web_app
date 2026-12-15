#ifndef ATLAS_NATIVE_BACKEND_LOADER_V1_H
#define ATLAS_NATIVE_BACKEND_LOADER_V1_H

/*
 * Hardened runtime loader for AtlasNativeCAbiV1 backend shared libraries (OpenSpec Section 11).
 * - Uses explicit absolute DLL paths and LoadLibraryExA with LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR
 *   + LOAD_LIBRARY_SEARCH_SYSTEM32 (no broad PATH mutation).
 * - Resolves `atlas_discover_backend_v1` via GetProcAddress and checks ABI compatibility +
 *   mandatory function pointers before creating an AtlasContext.
 * - Tracks live context and backend-buffer refcounts and blocks unload while live > 0.
 */

#include <stdint.h>
#include <string.h>

#include "atlas_native_c_abi_v1.h"

#if defined(_WIN32)
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <windows.h>
  typedef HMODULE AtlasLibHandle;
#else
  #include <dlfcn.h>
  typedef void* AtlasLibHandle;
#endif

typedef int32_t (*AtlasDiscoverBackendFn)(AtlasNativeBackendVTableV1* out_vtable);

typedef struct AtlasLoadedBackendV1 {
  AtlasLibHandle lib_handle;
  AtlasNativeBackendVTableV1 vtable;
  int32_t live_contexts;
  int32_t live_buffers;
} AtlasLoadedBackendV1;

static inline int32_t atlas_load_backend_by_path_v1(
    const char* absolute_lib_path,
    AtlasLoadedBackendV1* out_backend) {
  if (!absolute_lib_path || !out_backend) return ATLAS_STATUS_INVALID_ARGUMENT;
  memset(out_backend, 0, sizeof(*out_backend));

#if defined(_WIN32)
  /* Require true absolute path on Windows (drive + separator or UNC); reject drive-relative C:foo.dll. */
  const int has_drive_letter =
      ((absolute_lib_path[0] >= 'A' && absolute_lib_path[0] <= 'Z') ||
       (absolute_lib_path[0] >= 'a' && absolute_lib_path[0] <= 'z')) &&
      absolute_lib_path[1] == ':' &&
      (absolute_lib_path[2] == '\\' || absolute_lib_path[2] == '/');
  const int has_unc_prefix =
      absolute_lib_path[0] == '\\' && absolute_lib_path[1] == '\\' && absolute_lib_path[2] != '\0';
  if (!has_drive_letter && !has_unc_prefix) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
  HMODULE mod = LoadLibraryExA(
      absolute_lib_path,
      NULL,
      LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (!mod) return ATLAS_STATUS_INTERNAL_ERROR;
  AtlasDiscoverBackendFn discover =
      (AtlasDiscoverBackendFn)(void*)GetProcAddress(mod, "atlas_discover_backend_v1");
  if (!discover) {
    FreeLibrary(mod);
    return ATLAS_STATUS_NOT_SUPPORTED;
  }
#else
  if (absolute_lib_path[0] != '/') return ATLAS_STATUS_INVALID_ARGUMENT;
  void* mod = dlopen(absolute_lib_path, RTLD_NOW | RTLD_LOCAL);
  if (!mod) return ATLAS_STATUS_INTERNAL_ERROR;
  AtlasDiscoverBackendFn discover =
      (AtlasDiscoverBackendFn)dlsym(mod, "atlas_discover_backend_v1");
  if (!discover) {
    dlclose(mod);
    return ATLAS_STATUS_NOT_SUPPORTED;
  }
#endif

  out_backend->vtable.struct_size = (uint32_t)sizeof(AtlasNativeBackendVTableV1);
  int32_t rc = discover(&out_backend->vtable);
  if (rc != ATLAS_STATUS_OK ||
      !atlas_is_abi_compatible(out_backend->vtable.abi_version) ||
      !out_backend->vtable.create_context ||
      !out_backend->vtable.destroy_context ||
      !out_backend->vtable.batch_cosine_topk ||
      !out_backend->vtable.free_backend_buffer) {
#if defined(_WIN32)
    FreeLibrary(mod);
#else
    dlclose(mod);
#endif
    memset(out_backend, 0, sizeof(*out_backend));
    return (rc != ATLAS_STATUS_OK) ? rc : ATLAS_STATUS_ABI_INCOMPATIBLE;
  }

  out_backend->lib_handle = mod;
  return ATLAS_STATUS_OK;
}

static inline int32_t atlas_backend_create_context_v1(
    AtlasLoadedBackendV1* backend,
    const AtlasConfigV1* config,
    AtlasContextHandle* out_ctx,
    AtlasStatusRecordV1* out_status) {
  if (!backend || !backend->lib_handle || !out_ctx) return ATLAS_STATUS_INVALID_ARGUMENT;
  int32_t rc = backend->vtable.create_context(config, out_ctx, out_status);
  if (rc == ATLAS_STATUS_OK) backend->live_contexts += 1;
  return rc;
}

static inline void atlas_backend_destroy_context_v1(
    AtlasLoadedBackendV1* backend,
    AtlasContextHandle ctx) {
  if (!backend || !backend->lib_handle || !ctx) return;
  backend->vtable.destroy_context(ctx);
  if (backend->live_contexts > 0) backend->live_contexts -= 1;
}

static inline int32_t atlas_unload_backend_v1(AtlasLoadedBackendV1* backend) {
  if (!backend || !backend->lib_handle) return ATLAS_STATUS_INVALID_ARGUMENT;
  if (backend->live_contexts > 0 || backend->live_buffers > 0) {
    return ATLAS_STATUS_OWNERSHIP_AMBIGUOUS;
  }
#if defined(_WIN32)
  FreeLibrary(backend->lib_handle);
#else
  dlclose(backend->lib_handle);
#endif
  memset(backend, 0, sizeof(*backend));
  return ATLAS_STATUS_OK;
}

#endif /* ATLAS_NATIVE_BACKEND_LOADER_V1_H */
