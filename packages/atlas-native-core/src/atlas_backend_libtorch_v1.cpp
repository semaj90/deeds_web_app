#define ATLAS_NATIVE_EXPORTS

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <exception>
#include <limits>
#include <new>

#include <torch/torch.h>
#include <c10/core/InferenceMode.h>
#if defined(USE_CUDA) || defined(ATLAS_LIBTORCH_WITH_CUDA)
#include <ATen/cuda/CUDAContext.h>
#include <c10/cuda/CUDAFunctions.h>
#include <c10/cuda/CUDAStream.h>
#endif

#include "atlas_native_c_abi_v1.h"

struct AtlasLibtorchContext {
  bool use_cuda;
  uint32_t device_index;
  int sm_major;
  int sm_minor;
  uint32_t deterministic_required;
  uint64_t memory_budget_bytes;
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

static int32_t libtorch_create_ctx(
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

  try {
    const bool cuda_avail = torch::cuda::is_available();
    const size_t cuda_count = cuda_avail ? torch::cuda::device_count() : 0u;
    const bool want_cuda = (cfg->preferred_device == ATLAS_DEVICE_CUDA) ||
                           (cfg->preferred_device == ATLAS_DEVICE_UNKNOWN && cuda_avail);

    if (cfg->preferred_device == ATLAS_DEVICE_CUDA && (!cuda_avail || cfg->device_index >= cuda_count)) {
      write_status(out_status, ATLAS_STATUS_DEVICE_MISMATCH, "CUDA requested but unavailable or device_index out of range");
      return ATLAS_STATUS_DEVICE_MISMATCH;
    }

    auto* ctx = new (std::nothrow) AtlasLibtorchContext{};
    if (!ctx) {
      write_status(out_status, ATLAS_STATUS_OUT_OF_MEMORY, "Failed to allocate AtlasLibtorchContext");
      return ATLAS_STATUS_OUT_OF_MEMORY;
    }

    ctx->use_cuda = want_cuda && cuda_avail && (cfg->device_index < cuda_count);
    ctx->device_index = ctx->use_cuda ? cfg->device_index : 0u;
    ctx->sm_major = 0;
    ctx->sm_minor = 0;
    ctx->deterministic_required = cfg->deterministic_required;
    ctx->memory_budget_bytes = cfg->memory_budget_bytes;

    char status_msg[256];
    if (ctx->use_cuda) {
#if defined(USE_CUDA) || defined(ATLAS_LIBTORCH_WITH_CUDA)
      auto* props = at::cuda::getDeviceProperties(static_cast<c10::DeviceIndex>(ctx->device_index));
      ctx->sm_major = props->major;
      ctx->sm_minor = props->minor;
      // Touch internal default stream policy inside backend; never expose cudaStream_t across C ABI.
      (void)c10::cuda::getCurrentCUDAStream(static_cast<c10::DeviceIndex>(ctx->device_index));
#endif
      std::snprintf(
          status_msg,
          sizeof(status_msg),
          "device=cuda:%u cuda_available=1 sm=%d.%d stream=internal_backend_managed",
          ctx->device_index,
          ctx->sm_major,
          ctx->sm_minor);
    } else {
      std::snprintf(
          status_msg,
          sizeof(status_msg),
          "device=cpu cuda_available=%d stream=none",
          cuda_avail ? 1 : 0);
    }

    *out_ctx = reinterpret_cast<AtlasContextHandle>(ctx);
    write_status(out_status, ATLAS_STATUS_OK, status_msg);
    return ATLAS_STATUS_OK;
  } catch (const c10::Error& e) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, e.what_without_backtrace());
    return ATLAS_STATUS_INTERNAL_ERROR;
  } catch (const std::exception& e) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, e.what());
    return ATLAS_STATUS_INTERNAL_ERROR;
  }
}

static void libtorch_destroy_ctx(AtlasContextHandle ctx) {
  auto* typed = reinterpret_cast<AtlasLibtorchContext*>(ctx);
  delete typed;
}

static void libtorch_free_buf(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  std::free(ptr);
}

static int32_t libtorch_batch_cosine_topk(
    AtlasContextHandle ctx_handle,
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    AtlasTopKOutputV1* out_topk,
    AtlasStatusRecordV1* out_status) {
  auto* ctx = reinterpret_cast<AtlasLibtorchContext*>(ctx_handle);
  if (!ctx) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "Null AtlasContextHandle");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  const int32_t q_rc = atlas_validate_tensor_view_v1(queries, ATLAS_DEVICE_CPU_HOST);
  const int32_t c_rc = atlas_validate_tensor_view_v1(corpus, ATLAS_DEVICE_CPU_HOST);
  if (q_rc != ATLAS_STATUS_OK) {
    write_status(out_status, q_rc, "Invalid queries tensor view");
    return q_rc;
  }
  if (c_rc != ATLAS_STATUS_OK) {
    write_status(out_status, c_rc, "Invalid corpus tensor view");
    return c_rc;
  }
  if (queries->dtype != ATLAS_DTYPE_F32 || corpus->dtype != ATLAS_DTYPE_F32) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "Only ATLAS_DTYPE_F32 is supported");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (queries->ndim != 2u || corpus->ndim != 2u ||
      queries->shape[0] <= 0 || corpus->shape[0] <= 0 ||
      queries->shape[1] <= 0 || queries->shape[1] != corpus->shape[1]) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "Shape mismatch in queries/corpus");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (!out_topk || out_topk->struct_size < sizeof(AtlasTopKOutputV1) ||
      !out_topk->out_indices || !out_topk->out_scores ||
      out_topk->query_count != static_cast<uint32_t>(queries->shape[0]) || out_topk->k == 0u) {
    write_status(out_status, ATLAS_STATUS_INVALID_ARGUMENT, "Invalid AtlasTopKOutputV1");
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  try {
    c10::InferenceMode guard;
    const int64_t q_count = queries->shape[0];
    const int64_t n_count = corpus->shape[0];
    const int64_t dim = queries->shape[1];
    const uint32_t k = out_topk->k < static_cast<uint32_t>(n_count)
                             ? out_topk->k
                             : static_cast<uint32_t>(n_count);

    auto f32_cpu = torch::TensorOptions().dtype(torch::kFloat32).device(torch::kCPU);
    torch::Tensor q_cpu = torch::from_blob(
        const_cast<void*>(queries->data_ptr), {q_count, dim}, f32_cpu);
    torch::Tensor c_cpu = torch::from_blob(
        const_cast<void*>(corpus->data_ptr), {n_count, dim}, f32_cpu);

    torch::Device exec_dev = ctx->use_cuda
                                 ? torch::Device(torch::kCUDA, static_cast<c10::DeviceIndex>(ctx->device_index))
                                 : torch::Device(torch::kCPU);

    torch::Tensor q_exec = ctx->use_cuda ? q_cpu.to(exec_dev) : q_cpu;
    torch::Tensor c_exec = ctx->use_cuda ? c_cpu.to(exec_dev) : c_cpu;

    torch::Tensor q_norm = torch::nn::functional::normalize(
        q_exec, torch::nn::functional::NormalizeFuncOptions().p(2.0).dim(1).eps(1e-12));
    torch::Tensor c_norm = torch::nn::functional::normalize(
        c_exec, torch::nn::functional::NormalizeFuncOptions().p(2.0).dim(1).eps(1e-12));

    torch::Tensor sims_cpu = torch::matmul(q_norm, c_norm.transpose(0, 1)).to(torch::kCPU).contiguous();
    const float* sim_ptr = sims_cpu.data_ptr<float>();

    for (int64_t q = 0; q < q_count; ++q) {
      uint32_t* dst_idx = out_topk->out_indices + static_cast<size_t>(q) * out_topk->k;
      float* dst_scr = out_topk->out_scores + static_cast<size_t>(q) * out_topk->k;
      for (uint32_t j = 0; j < k; ++j) {
        dst_idx[j] = std::numeric_limits<uint32_t>::max();
        dst_scr[j] = -std::numeric_limits<float>::infinity();
      }
      const float* row = sim_ptr + static_cast<size_t>(q) * static_cast<size_t>(n_count);
      for (int64_t n = 0; n < n_count; ++n) {
        const float sim = row[n];
        const uint32_t ord = static_cast<uint32_t>(n);
        for (uint32_t j = 0; j < k; ++j) {
          if (sim > dst_scr[j] || (sim == dst_scr[j] && ord < dst_idx[j])) {
            for (uint32_t s = k - 1u; s > j; --s) {
              dst_scr[s] = dst_scr[s - 1u];
              dst_idx[s] = dst_idx[s - 1u];
            }
            dst_scr[j] = sim;
            dst_idx[j] = ord;
            break;
          }
        }
      }
    }

    write_status(out_status, ATLAS_STATUS_OK, ctx->use_cuda ? "executed=cuda" : "executed=cpu");
    return ATLAS_STATUS_OK;
  } catch (const c10::Error& e) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, e.what_without_backtrace());
    return ATLAS_STATUS_INTERNAL_ERROR;
  } catch (const std::exception& e) {
    write_status(out_status, ATLAS_STATUS_INTERNAL_ERROR, e.what());
    return ATLAS_STATUS_INTERNAL_ERROR;
  }
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < sizeof(AtlasNativeBackendVTableV1)) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  out_vtable->abi_version = ATLAS_NATIVE_ABI_V1;
  uint64_t caps = ATLAS_CAP_LIBTORCH | ATLAS_CAP_BATCH_COSINE_TOPK;
  if (torch::cuda::is_available()) {
    caps |= ATLAS_CAP_CUDA_COMPUTE;
  }
  out_vtable->capabilities = caps;
  out_vtable->backend_name = "atlas_backend_libtorch_2_8_cu128";
  out_vtable->backend_revision = "v2.8.0+cu128";
  out_vtable->create_context = libtorch_create_ctx;
  out_vtable->destroy_context = libtorch_destroy_ctx;
  out_vtable->batch_cosine_topk = libtorch_batch_cosine_topk;
  out_vtable->free_backend_buffer = libtorch_free_buf;
  return ATLAS_STATUS_OK;
}
