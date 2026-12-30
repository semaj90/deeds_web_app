/**
 * N-API Native Addon: tensorrt_bridge
 *
 * Exposes GPU-accelerated functions to Node.js via TypedArrays:
 *   - bridgeSIMD(json: string) → number
 *   - checkCudaAvailable() → number (1 = CUDA, 0 = CPU)
 *   - graphSimilarity(Float32Array, n, dim) → Float32Array[n*n]
 *   - clusterEmbeddings(Float32Array, n, dim, k, maxIters) → Int32Array[n]
 *   - computeCaseEmbedding(Float32Array weights, Float32Array embeddings, n, dim) → Float32Array[dim]
 *
 * ArrayBuffer Pool:
 *   All typed-array outputs are backed by a thread_local free-list pool
 *   (g_ab_pool) keyed by power-of-2 byte capacity.  When V8 GCs the JS
 *   ArrayBuffer, pool_finalizer() either returns the raw allocation to the
 *   bucket (if not full) or free()s it.  This eliminates the per-call
 *   malloc/free churn that dominated profiling on RTX 3060 Ti (sm_86).
 *
 *   Sizing: min bucket = 64 bytes (one cache line); max 8 buffers per bucket;
 *   no global cap — pool naturally self-sizes to the hot working set.
 */

#include <cassert>
#include <vector>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include "native_execution_counters.h"
#include "atlas_native_backend_loader_v1.h"
#if __has_include(<node_api.h>)
#include <node_api.h>
#else
#include <cstddef>
#include <cstdint>
#include <cstdlib>

using napi_env             = void*;
using napi_value           = void*;
using napi_callback_info   = void*;
using napi_status          = int32_t;
using napi_valuetype       = int32_t;
using napi_typedarray_type = int32_t;
using napi_finalize        = void(*)(napi_env env, void* finalize_data, void* finalize_hint);

enum : int32_t { napi_ok = 0, napi_generic_failure = 9 };
enum : int32_t { napi_string = 4 };
enum : int32_t { napi_int8_array = 0, napi_uint8_array = 1, napi_int32_array = 5, napi_uint32_array = 6, napi_float32_array = 7 };

#define NAPI_AUTO_LENGTH ((size_t)-1)

extern "C" {
napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**);
napi_status napi_throw_error(napi_env, const char*, const char*);
napi_status napi_throw_type_error(napi_env, const char*, const char*);
napi_status napi_typeof(napi_env, napi_value, napi_valuetype*);
napi_status napi_get_value_string_utf8(napi_env, napi_value, char*, size_t, size_t*);
napi_status napi_get_value_int32(napi_env, napi_value, int32_t*);
napi_status napi_get_value_double(napi_env, napi_value, double*);
napi_status napi_create_int32(napi_env, int32_t, napi_value*);
napi_status napi_create_double(napi_env, double, napi_value*);
napi_status napi_create_string_utf8(napi_env, const char*, size_t, napi_value*);
napi_status napi_create_function(napi_env, const char*, size_t, napi_value(*)(napi_env, napi_callback_info), void*, napi_value*);
napi_status napi_set_named_property(napi_env, napi_value, const char*, napi_value);
napi_status napi_get_typedarray_info(napi_env, napi_value, napi_typedarray_type*, size_t*, void**, napi_value*, size_t*);
napi_status napi_create_typedarray(napi_env, napi_typedarray_type, size_t, napi_value, size_t, napi_value*);
napi_status napi_create_arraybuffer(napi_env, size_t, void**, napi_value*);
napi_status napi_create_external_arraybuffer(napi_env, void*, size_t, napi_finalize, void*, napi_value*);
napi_status napi_create_object(napi_env, napi_value*);
}

#ifndef NAPI_MODULE
#define NAPI_MODULE(modname, regfunc)
#endif
#endif

#include <unordered_map>
#include <vector>
#include <string>
#include <cstring>
#include <algorithm>
#include <cmath>
#include <limits>
#include <initializer_list>

#include "gpu_error_codes.h"
#include "native_runtime_info.h"
#include "graph_search.h"
#include "tree_ensemble.h"
#include "manifold_interpolate.h"
#include "nes_lut_filter.h"
#include "nes_lut_filter_avx2.h"
#include "mrl_prefix_renorm_avx2.h"
#if __has_include(<node_api.h>)
#include "psw_chr3d_napi_v1.h"
#endif
#if defined(_MSC_VER)
#include <intrin.h>
#endif

extern "C" bool nes_lut_match_mask_avx2_tu(
    const std::uint8_t* lut,
    std::size_t n,
    const std::uint8_t* allowed,
    std::size_t k,
    std::uint32_t* out);

extern "C" bool batch_cosine_dot_norm_avx2_tu(
    const float* q,
    const float* row,
    std::int32_t dim,
    double* out_dot,
    double* out_row_norm_sq);

extern "C" void rotate4d_quaternions_avx2_tu(
    const float* vectors4d,
    const float* qL,
    const float* qR,
    std::int32_t n,
    float* out4d);
extern "C" void rotate4d_quaternions_avx512_tu(
    const float* vectors4d, const float* qL, const float* qR, std::int32_t n, float* out4d);

static void rotate4d_quaternions_scalar_reference(
    const float* vectors4d, const float* qL, const float* qR, std::int32_t n, float* out4d) {
  const double lw=qL[0],lx=qL[1],ly=qL[2],lz=qL[3],rw=qR[0],rx=-qR[1],ry=-qR[2],rz=-qR[3];
  for(std::int32_t i=0;i<n;++i) {
    const float* v=vectors4d+static_cast<size_t>(i)*4; const double x=v[0],y=v[1],z=v[2],w=v[3];
    const double tw=lw*x-lx*y-ly*z-lz*w,tx=lw*y+lx*x+ly*w-lz*z;
    const double ty=lw*z-lx*w+ly*x+lz*y,tz=lw*w+lx*z-ly*y+lz*x;
    float* o=out4d+static_cast<size_t>(i)*4;
    o[0]=static_cast<float>(tw*rw-tx*rx-ty*ry-tz*rz);
    o[1]=static_cast<float>(tw*rx+tx*rw+ty*rz-tz*ry);
    o[2]=static_cast<float>(tw*ry-tx*rz+ty*rw+tz*rx);
    o[3]=static_cast<float>(tw*rz+tx*ry-ty*rx+tz*rw);
  }
}

static bool nes_lut_runtime_supports_avx2() {
  static const bool supported = nes_lut_cpu_supports_avx2();
  return supported;
}

static bool nes_lut_runtime_supports_avx512f() {
  static const bool supported = []() -> bool {
#if defined(_MSC_VER) && (defined(_M_X64) || defined(_M_IX86))
    int info[4] = {0, 0, 0, 0};
    __cpuid(info, 0);
    if (info[0] < 7) return false;
    __cpuid(info, 1);
    const bool osxsave = (info[2] & (1 << 27)) != 0;
    const bool avx     = (info[2] & (1 << 28)) != 0;
    if (!osxsave || !avx) return false;
    if ((_xgetbv(0) & 0xE6) != 0xE6) return false;
    __cpuidex(info, 7, 0);
    return (info[1] & (1 << 16)) != 0;
#elif defined(__x86_64__) || defined(__i386__)
    return __builtin_cpu_supports("avx512f");
#else
    return false;
#endif
  }();
  return supported;
}

extern "C" napi_callback atlas_core_napi_page_rank_callback(void);

static std::vector<std::string> g_registered_exports;

struct ExportBackendClassification {
  const char* backend;
  const char* basis;
};

static bool exportNameIn(const std::string& name,
                         std::initializer_list<const char*> names) {
  for (const char* candidate : names) {
    if (name == candidate) return true;
  }
  return false;
}

// This is the configured/available implementation class, not proof that a
// function executed on that backend. P1.3 counters provide execution evidence.
static ExportBackendClassification classifyExportBackend(
    const std::string& name,
    const AtlasCudaRuntimeInfo& runtime_info,
    bool torch_cuda_available) {
  if (name == "atlasPageRank") {
    return {"cpu_reference", "atlas_core_c_abi_cpu_implementation"};
  }

  if (exportNameIn(name, {
        "graphSimilarity", "graphSimilarityHalf", "clusterEmbeddings",
        "computeCaseEmbedding", "poolStats", "simdJsonParse",
        "simdJsonValidate", "simdJsonExtractNumbers", "simdJsonBackend",
        "simdJsonValidateAstSpans",
        "simdJsonToCSR",
        "getBackendInfo", "checkCudaAvailable"})) {
    return {"cpu_fallback", "source_declares_cpu_implementation"};
  }

  if (exportNameIn(name, {"getExecutionCounters", "resetExecutionCounters"})) {
    return {"cpu_fallback", "host_counter_control_only"};
  }

  if (name == "mrlPrefixRenormF32") {
    return mrl_cpu_supports_avx2()
      ? ExportBackendClassification{"cpu_avx2_fma", "cpuid_fma_and_os_ymm_state_verified"}
      : ExportBackendClassification{"unavailable", "requires_avx2_fma_and_os_ymm_state"};
  }

  if (exportNameIn(name, {"graphBFS", "graphBFSExtended", "graphAStar", "graphGreedySearch", "traverseAstLinkedList", "forestPredict", "slerpEmbeddings", "manifoldInterpolate4D", "matchNesLutMask", "nesLutSupportsAvx2", "batchCosineTopKMasked", "nesLutFilterMask", "nesLutFilterMaskScalar", "nesLutFilterMaskAvx2", "rotate4dQuaternions", "hilbert4dEncode", "hammingRangeFilter"})) {
    return {"cpu_reference", "bounded_graph_search_and_manifold_interpolation"};
  }

  if (name == "batchCosineSimilarity" || name == "batchCosineTopK" || name == "graphCandidateGatherGPU") {
#if defined(SIMD_HAVE_LIBTORCH) && SIMD_HAVE_LIBTORCH
    return torch_cuda_available
      ? ExportBackendClassification{"libtorch_cuda", "libtorch_cuda_runtime_available"}
      : ExportBackendClassification{"cpu_fallback", "libtorch_cpu_or_scalar_fallback"};
#else
    return {"cpu_fallback", "no_libtorch_scalar_fallback"};
#endif
  }

  if (exportNameIn(name, {
        "pageRankGPU", "attentionScoreGPU", "rewardScoreGPU", "softmaxGPU",
        "topKIndicesGPU", "kmeansWithCentroids", "trainSOM",
        "autoencoderEncode", "autoencoderDecode", "pcaProject",
        "attentionScoreGPU_fp16", "rewardScoreGPU_fp16",
        "batchCosineSimilarity_fp16"})) {
#if defined(SIMD_HAVE_LIBTORCH) && SIMD_HAVE_LIBTORCH
    return torch_cuda_available
      ? ExportBackendClassification{"libtorch_cuda", "libtorch_cuda_runtime_available"}
      : ExportBackendClassification{"cpu_fallback", "libtorch_cpu_runtime_available"};
#else
    return {"no_libtorch_stub", "libtorch_translation_unit_not_linked"};
#endif
  }

  if (exportNameIn(name, {"lstmAdd", "dotProduct", "scale", "relu", "somCache"})) {
    return runtime_info.cuda_runtime_available
      ? ExportBackendClassification{"cuda_kernel", "cuda_runtime_device_available"}
      : ExportBackendClassification{"cpu_fallback", "cpu_fallback_translation_unit"};
  }

  if (exportNameIn(name, {"captureGraph", "replayGraph", "replayGraphOnStream", "cudaGraphCount"})) {
    return runtime_info.cuda_runtime_available
      ? ExportBackendClassification{"cuda_kernel", "cuda_runtime_device_available"}
      : ExportBackendClassification{"unavailable", "cuda_graph_requires_runtime_device"};
  }

  if (name == "getCudaMemory") {
    return runtime_info.cuda_runtime_available
      ? ExportBackendClassification{"cpu_fallback", "host_cuda_runtime_query"}
      : ExportBackendClassification{"unavailable", "cuda_runtime_unavailable"};
  }

  if (exportNameIn(name, {"bridgeSIMD", "cuvsCompressEmbedding"})) {
    return {"unavailable", "implementation_missing_or_known_stub"};
  }

  // Fail closed if a future export is added without an audited mapping.
  return {"unavailable", "unmapped_export_fail_closed"};
}

// External C functions from other compilation units
extern "C" int bridgeSIMDToTensorRT(const char* json);

// pytorch_graph.cc (pageRank, attention, reward, softmax, topK, kMeans, SOM)
extern "C" int pageRankGPU(const float* adj, int n, float damping, int iters, float* out, int out_len);
extern "C" int attentionScoreGPU(const float* query, int dim, const float* keys, int n, float* out, int out_len);
extern "C" int rewardScoreGPU(const float* gen, const float* ref, int n, int dim, float* out, int out_len);
extern "C" int softmaxGPU(const float* logits, int n, float* out, int out_len);
extern "C" int topKIndicesGPU(const float* scores, int n, int k, int* out, int out_len);

// pytorch_graph_fp16.cc (Phase H3: FP16 GPU ops for 1.8× throughput)
extern "C" int attentionScoreGPU_fp16(const float* query, int dim, const float* keys, int n, float* out, int out_len);
extern "C" int rewardScoreGPU_fp16(const float* gen, const float* ref, int n, int dim, float* out, int out_len);
extern "C" int batchCosineSimilarity_fp16(const float* query, int dim, const float* corpus, int n, float* scores, int scores_len);
extern "C" int batchCosineSimilarity(const float* query, int dim, const float* corpus, int n, float* scores, int scores_len);
extern "C" int batchCosineTopK(const float* query, const float* corpus, int n, int dim, int k,
                               int32_t* indices, float* scores, int output_len, int* backend_out);
extern "C" int graphCandidateGatherGPU(
    const int32_t* candidate_indices, int32_t candidate_count,
    const float* embeddings, int32_t num_nodes, int32_t dim,
    const float* query, int32_t top_k,
    float* out_gathered_embeddings, float* out_scores, int32_t* out_topk_indices,
    double* out_transfer_ms, double* out_kernel_ms, int32_t* out_backend);
extern "C" int kmeansWithCentroids(const float* embeddings, int n, int dim, int k, int max_iters,
                                    int* assignments_out, int assignments_len,
                                    float* centroids_out, int centroids_len,
                                    int* out_reseeded_count);

#if !defined(SIMD_HAVE_LIBTORCH) || !SIMD_HAVE_LIBTORCH
extern "C" int attentionScoreGPU_fp16(const float* query, int dim, const float* keys, int n, float* out, int out_len) {
  return attentionScoreGPU(query, dim, keys, n, out, out_len);
}

extern "C" int rewardScoreGPU_fp16(const float* gen, const float* ref, int n, int dim, float* out, int out_len) {
  return rewardScoreGPU(gen, ref, n, dim, out, out_len);
}

extern "C" int batchCosineSimilarity_fp16(const float* query, int dim, const float* corpus, int n, float* scores, int scores_len) {
  return batchCosineSimilarity(query, dim, corpus, n, scores, scores_len);
}
#endif
extern "C" int trainSOM(const float* data, int n, int dim, int grid_w, int grid_h,
                         int iters, float lr_init, float lr_final,
                         float radius_init, float radius_final,
                         float* weights_out, int weights_len, int* bmu_out, int bmu_len);
extern "C" int autoencoderEncodeGPU(const float* input, int n, int input_dim,
                                     const float* W, const float* b, int hidden,
                                     float* output, int output_len);
extern "C" int autoencoderDecodeGPU(const float* encoded, int n, int hidden,
                                     const float* W, const float* b, int output_dim,
                                     float* output, int output_len);
extern "C" int pcaProjectGPU(const float* data, int n, int dim,
                               const float* mean, const float* components, int k,
                               float* output, int output_len);

// LibTorch graph analysis (libtorch_graph.cc)
extern "C" int graphSimilarity(const float* embeddings, int n, int dim, float* output, int output_len);
extern "C" int clusterEmbeddings(const float* embeddings, int n, int dim, int k, int max_iters, int* assignments, int assignments_len, int* out_reseeded_count);
extern "C" int computeCaseEmbedding(const float* weights, int n, const float* embeddings, int dim, float* output, int output_len);
extern "C" int checkCudaAvailable();
extern "C" int getCudaMemory(int64_t *free_bytes, int64_t *total_bytes);
extern "C" int graphSimilarityHalf(const float* embeddings, int n, int dim, float* output, int output_len);

// LSTM bridge (lstm_bridge.cc → lstm_gpu.cu)
extern "C" int bridge_run_lstm(const float* a, const float* b, float* out, int n);
extern "C" int bridge_dot_product(const float* a, const float* b, float* out, int n);
extern "C" int bridge_scale(const float* in, float* out, float scalar, int n);
extern "C" int bridge_relu(const float* in, float* out, int n);

// CUDA Graph capture/replay (cuda_graph_bridge.cu)
extern "C" int captureGraph(const char* key, int n, int dim);
extern "C" int replayGraph(const char* key, const float* input, int input_len, float* output, int output_len);
extern "C" int replayGraphOnStream(const char* key, const float* input, int input_len, float* output, int output_len, int stream_id);
extern "C" int cudaGraphCount();
extern "C" int cudaStreamCount();

// cuVS ANN compression stub (cuvs_bridge.cc)
extern "C" napi_value RegisterCuvsCompress(napi_env env, napi_callback_info info);

// SOM cache (som_cache.cu)
extern "C" void runSOMCache(const float* in, float* out, int n);

// simdjson bridge (simdjson_bridge.cc)
extern "C" napi_value RegisterSimdJsonParse(napi_env env, napi_callback_info info);
extern "C" napi_value RegisterSimdJsonValidate(napi_env env, napi_callback_info info);
extern "C" napi_value RegisterSimdJsonValidateAstSpans(napi_env env, napi_callback_info info);
extern "C" napi_value RegisterSimdJsonExtractNumbers(napi_env env, napi_callback_info info);
extern "C" napi_value RegisterSimdJsonBackend(napi_env env, napi_callback_info info);
extern "C" napi_value RegisterSimdJsonToCSR(napi_env env, napi_callback_info info);

// ── ArrayBuffer pool ─────────────────────────────────────────────────────────
//
// Strategy: napi_create_external_arraybuffer transfers ownership of a raw
// malloc'd region to V8.  When V8 GCs the backing store, pool_finalizer fires
// and either recycles the region into g_ab_pool or free()s it.
//
// thread_local is correct here: all N-API callbacks for a given V8 isolate
// execute on the same OS thread, so there is no concurrent access to the pool.
// Worker threads (worker_threads module) each get their own thread_local
// instance automatically — no mutex needed anywhere.
//
// Bucket key = power-of-2 byte capacity (min 64 bytes = one cache line).
// Minimum 64 bytes ensures natural alignment for AVX2 loads (32-byte aligned
// addresses within 64-byte regions), which matters for sm_86 GPU data prep.

static constexpr size_t AB_POOL_MAX_PER_BUCKET = 8;
// Cap on idle (recycled, not yet handed out) bytes per thread. The per-bucket count cap alone let 8 large
// buffers per size class sit idle; this bounds the total.
static constexpr size_t AB_POOL_MAX_IDLE_BYTES = 256U * 1024U * 1024U;
static thread_local size_t g_ab_pool_idle_bytes = 0;
// Telemetry (per thread): leased = handed to JS and not yet finalized; idle = parked in the pool.
static thread_local size_t g_ab_leased_bytes = 0;
static thread_local size_t g_ab_peak_leased_bytes = 0;
static thread_local size_t g_ab_alloc_count = 0;
static thread_local size_t g_ab_reuse_count = 0;
static thread_local size_t g_ab_rejected_returns = 0;
static constexpr size_t L1_CACHE_LINE_BYTES = 64U;

static thread_local std::unordered_map<size_t, std::vector<void*>> g_ab_pool;

// Portable branch-prediction hints.
// MSVC takes the first branch (no __builtin_expect).
// GCC/Clang (Linux/WSL2 target, CUDA host compiler) take the second.
// The _MSC_VER guard avoids C4067 "unexpected tokens after #if" that MSVC
// emits when it encounters __has_builtin(__builtin_expect) in the condition.
#if defined(_MSC_VER)
#  define AB_LIKELY(x)   (x)
#  define AB_UNLIKELY(x) (x)
#elif defined(__has_builtin) && __has_builtin(__builtin_expect)
#  define AB_LIKELY(x)   __builtin_expect(!!(x), 1)
#  define AB_UNLIKELY(x) __builtin_expect(!!(x), 0)
#else
#  define AB_LIKELY(x)   (x)
#  define AB_UNLIKELY(x) (x)
#endif

// Round up n to the next power of 2, minimum 64 (one L1 cache line).
static inline size_t ab_next_pow2(size_t n) {
  if (n <= L1_CACHE_LINE_BYTES)
    return L1_CACHE_LINE_BYTES;
  size_t p = L1_CACHE_LINE_BYTES;
  while (p < n) {
    p <<= 1u;
  }
  return p;
}

// V8 GC finalizer — called when the JS ArrayBuffer becomes unreachable.
// hint encodes the power-of-2 capacity so we return to the correct bucket.
static void pool_finalizer(napi_env /*env*/, void* data, void* hint) {
    const size_t cap = reinterpret_cast<size_t>(hint);
    g_ab_leased_bytes = (g_ab_leased_bytes >= cap) ? g_ab_leased_bytes - cap : 0;
    auto& bucket = g_ab_pool[cap];
    if (bucket.size() < AB_POOL_MAX_PER_BUCKET && g_ab_pool_idle_bytes + cap <= AB_POOL_MAX_IDLE_BYTES) {
        bucket.push_back(data);  // recycle — no free()
        g_ab_pool_idle_bytes += cap;
    } else {
        ++g_ab_rejected_returns;  // cap reached: freed instead of cached
        free(data);              // bucket full — release to OS
    }
}

// Acquire a buffer of at least `bytes` from the pool (or malloc a new one).
// Zeros only the *used* portion so callers get clean output without paying
// to zero the entire power-of-2 allocation.
static void* pool_acquire(size_t bytes, size_t* cap_out) {
    const size_t cap = ab_next_pow2(bytes);
    *cap_out = cap;
    auto& bucket = g_ab_pool[cap];
    // Hot path: pool hit — AB_LIKELY keeps the branch predictor on the fast lane.
    if (AB_LIKELY(!bucket.empty())) {
        void* ptr = bucket.back();
        bucket.pop_back();
        g_ab_pool_idle_bytes -= cap;  // block leaves the idle pool
        ++g_ab_reuse_count;
        memset(ptr, 0, bytes);  // zero used region only
        return ptr;
    }
    // Cold path (first call per bucket size) — allocate a fresh block.
    // malloc on x86-64 returns 16-byte-aligned memory; sufficient for AVX2
    // unaligned loads used inside the GPU kernels.
    void* ptr = malloc(cap);
    if (AB_LIKELY(ptr != nullptr)) { memset(ptr, 0, bytes); ++g_ab_alloc_count; }
    return ptr;
}

// Create an external ArrayBuffer backed by a pooled allocation.
// Replaces every napi_create_arraybuffer call in this file.
// AB_UNLIKELY on null: malloc rarely fails in a healthy Node.js process —
// keeps the happy-path instructions in the L1 I-cache.
static napi_status create_pooled_ab(napi_env env, size_t bytes,
                                     void** out_data, napi_value* out_ab) {
    size_t cap = 0;
    void* ptr = pool_acquire(bytes, &cap);
    if (AB_UNLIKELY(ptr == nullptr)) { return napi_generic_failure; }
    *out_data = ptr;
    // hint = capacity as void* — recovered in pool_finalizer to pick bucket.
    napi_status st = napi_create_external_arraybuffer(
        env, ptr, bytes,
        pool_finalizer,
        reinterpret_cast<void*>(cap),
        out_ab
    );
    if (AB_UNLIKELY(st != napi_ok)) {
        // V8 did not take ownership, so no finalizer will run: release the block here.
        free(ptr);
        *out_data = nullptr;
        return st;
    }
    g_ab_leased_bytes += cap;
    if (g_ab_leased_bytes > g_ab_peak_leased_bytes) { g_ab_peak_leased_bytes = g_ab_leased_bytes; }
    return st;
}

// ── Helpers ──────────────────────────────────────────────────────────

static napi_value throw_type_error(napi_env env, const char *msg) {
  napi_throw_type_error(env, nullptr, msg);
  return nullptr;
}

static napi_value throw_error(napi_env env, const char *msg) {
  napi_throw_error(env, nullptr, msg);
  return nullptr;
}

static napi_status registerFn(napi_env env, napi_value exports,
                               const char* name,
                               napi_value (*cb)(napi_env, napi_callback_info)) {
  napi_value fn;
  napi_status s = napi_create_function(env, name, NAPI_AUTO_LENGTH, cb, nullptr, &fn);
  if (s != napi_ok) return s;
  s = napi_set_named_property(env, exports, name, fn);
  if (s == napi_ok) g_registered_exports.emplace_back(name);
  return s;
}

// ── BridgeSIMD(json: string) → number ───────────────────────────────

static napi_value BridgeSIMD(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 1) return throw_type_error(env, "Expected one argument (JSON string)");

  napi_valuetype t;
  napi_typeof(env, argv[0], &t);
  if (t != napi_string) return throw_type_error(env, "Expected a JSON string");

  size_t str_len = 0;
  napi_get_value_string_utf8(env, argv[0], nullptr, 0, &str_len);
  std::vector<char> buf(str_len + 1);
  napi_get_value_string_utf8(env, argv[0], buf.data(), buf.size(), &str_len);
  buf[str_len] = '\0';

  int r = bridgeSIMDToTensorRT(buf.data());
  napi_value result;
  napi_create_int32(env, r, &result);
  return result;
}

// ── CheckCuda() → number (1=CUDA, 0=CPU) ────────────────────────────

static napi_value CheckCuda(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result;
  napi_create_int32(env, checkCudaAvailable(), &result);
  return result;
}

// ── GraphSimilarity(Float32Array, n, dim) → Float32Array[n*n] ────────

static napi_value GraphSimilarityWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 3) return throw_type_error(env, "graphSimilarity(Float32Array, n, dim)");

  // Get typed array data
  napi_typedarray_type arr_type;
  size_t arr_len;
  void* arr_data;
  napi_get_typedarray_info(env, argv[0], &arr_type, &arr_len, &arr_data, nullptr, nullptr);

  int32_t n, dim;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);

  if (n <= 0 || dim <= 0 || (size_t)(n * dim) > arr_len)
    return throw_type_error(env, "Invalid dimensions for embeddings array");

  // Binding-level hard cap — defence-in-depth before the C function enforces MAX_N_SIMILARITY.
  // Keeps the n*n allocation from happening even if the C call is somehow bypassed.
  if (n > 4096)
    return throw_error(env, "graphSimilarity: n exceeds hard cap (4096); use batchCosineSimilarity for pairwise scores");

  // Allocate output: n*n float32 values — pooled
  int output_len = n * n;
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)output_len * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "graphSimilarity: output allocation failed");

  int rc = graphSimilarity((const float*)arr_data, n, dim, (float*)out_data, output_len);
  if (rc != 0) {
    const char* msg;
    switch (rc) {
      case GPU_ERR_INPUT_TOO_LARGE:    msg = "graphSimilarity: input too large (n > 4096)";   break;
      case GPU_ERR_CUDA_OOM:           msg = "graphSimilarity: CUDA out of memory";            break;
      case GPU_ERR_DEVICE_UNAVAILABLE: msg = "graphSimilarity: CUDA device unavailable";      break;
      default:                         msg = "graphSimilarity: GPU error";                     break;
    }
    return throw_error(env, msg);
  }

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, output_len, arraybuffer, 0, &result);
  return result;
}

// ── ClusterEmbeddings(Float32Array, n, dim, k, maxIters) → Int32Array[n] ─

static napi_value ClusterEmbeddingsWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 5) return throw_type_error(env, "clusterEmbeddings(Float32Array, n, dim, k, maxIters)");

  napi_typedarray_type arr_type;
  size_t arr_len;
  void* arr_data;
  napi_get_typedarray_info(env, argv[0], &arr_type, &arr_len, &arr_data, nullptr, nullptr);

  int32_t n, dim, k, max_iters;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);
  napi_get_value_int32(env, argv[3], &k);
  napi_get_value_int32(env, argv[4], &max_iters);

  if (n <= 0 || dim <= 0 || k <= 0 || (size_t)(n * dim) > arr_len)
    return throw_type_error(env, "Invalid dimensions for cluster input");

  // Allocate output: n int32 assignments — pooled
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)n * sizeof(int32_t), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "clusterEmbeddings: output allocation failed");

  int reseeded_cluster = 0;
  int rc = clusterEmbeddings((const float*)arr_data, n, dim, k, max_iters, (int*)out_data, n, &reseeded_cluster);
  if (rc != 0) {
    const char* msg;
    switch (rc) {
      case GPU_ERR_INPUT_TOO_LARGE:    msg = "clusterEmbeddings: n exceeds max clustering cap";  break;
      case GPU_ERR_CUDA_OOM:           msg = "clusterEmbeddings: CUDA out of memory";             break;
      case GPU_ERR_DEVICE_UNAVAILABLE: msg = "clusterEmbeddings: CUDA device unavailable";        break;
      case GPU_ERR_INVALID_ARGS:       msg = "clusterEmbeddings: invalid arguments (n/dim/k<=0)"; break;
      case GPU_ERR_BUFFER_TOO_SMALL:   msg = "clusterEmbeddings: output buffer too small";        break;
      case GPU_ERR_TORCH_EXCEPTION:    msg = "clusterEmbeddings: LibTorch exception (see logs)";  break;
      default:                         msg = "clusterEmbeddings: GPU/CPU error";                   break;
    }
    return throw_error(env, msg);
  }

  // Return typed array; reseeded_cluster count reflects empty-cluster re-seedings (P0 guard).
  // Callers needing the reseeded count should use kmeansWithCentroids() which returns
  // { assignments, centroids, reseeded } as a richer object.
  napi_value result;
  napi_create_typedarray(env, napi_int32_array, n, arraybuffer, 0, &result);
  return result;
}

// ── ComputeCaseEmbedding(Float32Array weights, Float32Array embeddings, n, dim) → Float32Array[dim] ─

static napi_value ComputeCaseEmbeddingWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 4) return throw_type_error(env, "computeCaseEmbedding(Float32Array weights, Float32Array embeddings, n, dim)");

  // Weights array
  size_t w_len;
  void* w_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &w_len, &w_data, nullptr, nullptr);

  // Embeddings array
  size_t e_len;
  void* e_data;
  napi_get_typedarray_info(env, argv[1], nullptr, &e_len, &e_data, nullptr, nullptr);

  int32_t n, dim;
  napi_get_value_int32(env, argv[2], &n);
  napi_get_value_int32(env, argv[3], &dim);

  if (n <= 0 || dim <= 0 || (size_t)n > w_len || (size_t)(n * dim) > e_len)
    return throw_type_error(env, "Invalid dimensions for weighted embedding input");

  // Allocate output: dim float32 values — pooled
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)dim * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "computeCaseEmbedding: output allocation failed");

  int rc = computeCaseEmbedding((const float*)w_data, n, (const float*)e_data, dim, (float*)out_data, dim);
  if (rc != 0) return throw_error(env, "computeCaseEmbedding failed (GPU/CPU error)");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, dim, arraybuffer, 0, &result);
  return result;
}

// ── LSTMAdd(Float32Array a, Float32Array b, n) → Float32Array[n] ─────

static napi_value LSTMAddWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 3) return throw_type_error(env, "lstmAdd(Float32Array a, Float32Array b, n)");

  size_t a_len;
  void* a_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &a_len, &a_data, nullptr, nullptr);

  size_t b_len;
  void* b_data;
  napi_get_typedarray_info(env, argv[1], nullptr, &b_len, &b_data, nullptr, nullptr);

  int32_t n;
  napi_get_value_int32(env, argv[2], &n);

  if (n <= 0 || (size_t)n > a_len || (size_t)n > b_len)
    return throw_type_error(env, "Invalid length for LSTM add input");

  // Pooled output
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "lstmAdd: output allocation failed");

  int rc = bridge_run_lstm((const float*)a_data, (const float*)b_data, (float*)out_data, n);
  if (rc != 0) return throw_error(env, "LSTM add failed (GPU/CPU error)");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, arraybuffer, 0, &result);
  return result;
}

// ── SOMCache(Float32Array in, n) → Float32Array[n] ───────────────────

static napi_value SOMCacheWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 2) return throw_type_error(env, "somCache(Float32Array in, n)");

  size_t in_len;
  void* in_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &in_len, &in_data, nullptr, nullptr);

  int32_t n;
  napi_get_value_int32(env, argv[1], &n);

  if (n <= 0 || (size_t)n > in_len)
    return throw_type_error(env, "Invalid length for SOM cache input");

  // Pooled output
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "somCache: output allocation failed");

  runSOMCache((const float*)in_data, (float*)out_data, n);

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, arraybuffer, 0, &result);
  return result;
}

// ── DotProduct(Float32Array a, Float32Array b, n) → Float32Array[1] ──

static napi_value DotProductWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 3) return throw_type_error(env, "dotProduct(Float32Array a, Float32Array b, n)");

  size_t a_len = 0;
  void* a_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &a_len, &a_data, nullptr, nullptr) != napi_ok) {
    return throw_type_error(env, "dotProduct: Argument 1 must be a Float32Array");
  }

  size_t b_len = 0;
  void* b_data = nullptr;
  if (napi_get_typedarray_info(env, argv[1], nullptr, &b_len, &b_data, nullptr, nullptr) != napi_ok) {
    return throw_type_error(env, "dotProduct: Argument 2 must be a Float32Array");
  }

  int32_t n;
  napi_get_value_int32(env, argv[2], &n);

  if (n <= 0 || (size_t)n > a_len || (size_t)n > b_len)
    return throw_type_error(env, "Invalid length for dot product input");

  // Pooled output — min bucket is 64 bytes, 1 float fits with margin
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "dotProduct: output allocation failed");

  int rc = bridge_dot_product((const float*)a_data, (const float*)b_data, (float*)out_data, n);
  if (rc != 0) return throw_error(env, "dotProduct failed (GPU/CPU error)");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, 1, arraybuffer, 0, &result);
  return result;
}

// ── Scale(Float32Array in, scalar, n) → Float32Array[n] ──────────────

static napi_value ScaleWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 3) return throw_type_error(env, "scale(Float32Array in, scalar, n)");

  size_t in_len;
  void* in_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &in_len, &in_data, nullptr, nullptr);

  // Get scalar as double then cast to float
  double scalar_d;
  napi_get_value_double(env, argv[1], &scalar_d);
  float scalar = (float)scalar_d;

  int32_t n;
  napi_get_value_int32(env, argv[2], &n);

  if (n <= 0 || (size_t)n > in_len)
    return throw_type_error(env, "Invalid length for scale input");

  // Pooled output
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "scale: output allocation failed");

  int rc = bridge_scale((const float*)in_data, (float*)out_data, scalar, n);
  if (rc != 0) return throw_error(env, "scale failed (GPU/CPU error)");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, arraybuffer, 0, &result);
  return result;
}

// ── ReLU(Float32Array in, n) → Float32Array[n] ──────────────────────

static napi_value ReLUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 2) return throw_type_error(env, "relu(Float32Array in, n)");

  size_t in_len;
  void* in_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &in_len, &in_data, nullptr, nullptr);

  int32_t n;
  napi_get_value_int32(env, argv[1], &n);

  if (n <= 0 || (size_t)n > in_len)
    return throw_type_error(env, "Invalid length for ReLU input");

  // Pooled output
  void* out_data;
  napi_value arraybuffer;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &arraybuffer) != napi_ok)
    return throw_error(env, "relu: output allocation failed");

  int rc = bridge_relu((const float*)in_data, (float*)out_data, n);
  if (rc != 0) return throw_error(env, "relu failed (GPU/CPU error)");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, arraybuffer, 0, &result);
  return result;
}

// ── GetCudaMemory(BigInt64Array free, BigInt64Array total) → number ──

static napi_value GetCudaMemoryWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 2) return throw_type_error(env, "getCudaMemory(BigInt64Array free, BigInt64Array total)");

  size_t f_len;
  void* f_data;
  napi_get_typedarray_info(env, argv[0], nullptr, &f_len, &f_data, nullptr, nullptr);

  size_t t_len;
  void* t_data;
  napi_get_typedarray_info(env, argv[1], nullptr, &t_len, &t_data, nullptr, nullptr);

  if (f_len < 1 || t_len < 1)
    return throw_type_error(env, "Output arrays must have at least 1 element");

  int rc = getCudaMemory((int64_t*)f_data, (int64_t*)t_data);
  napi_value result;
  napi_create_int32(env, rc, &result);
  return result;
}

// ── BatchCosineSimilarity(Float32Array query, dim, Float32Array corpus, n, Float32Array scores, scoresLen) → number ─

static bool tryBatchCosineTopKViaAtlasCAbi(
    const float* query_data,
    const float* corpus_data,
    int32_t n,
    int32_t dim,
    int32_t k,
    int32_t* out_indices,
    float* out_scores,
    const char** out_backend_name);

static napi_value BatchCosineSimilarityWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 6) return throw_type_error(env, "batchCosineSimilarity(query, dim, corpus, n, scores, scoresLen)");

  napi_typedarray_type q_type, c_type, s_type;
  size_t q_len = 0, c_len = 0, s_len = 0;
  void *q_data = nullptr, *c_data = nullptr, *s_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &q_type, &q_len, &q_data, nullptr, nullptr) != napi_ok ||
      napi_get_typedarray_info(env, argv[2], &c_type, &c_len, &c_data, nullptr, nullptr) != napi_ok ||
      napi_get_typedarray_info(env, argv[4], &s_type, &s_len, &s_data, nullptr, nullptr) != napi_ok ||
      q_type != napi_float32_array || c_type != napi_float32_array || s_type != napi_float32_array) {
    return throw_type_error(env, "query, corpus, and scores must be Float32Array");
  }

  int32_t dim = 0, n = 0, scores_len = 0;
  if (napi_get_value_int32(env, argv[1], &dim) != napi_ok ||
      napi_get_value_int32(env, argv[3], &n) != napi_ok ||
      napi_get_value_int32(env, argv[5], &scores_len) != napi_ok ||
      dim <= 0 || n <= 0 || scores_len < n ||
      q_len < static_cast<size_t>(dim) ||
      static_cast<size_t>(n) > SIZE_MAX / static_cast<size_t>(dim) ||
      c_len < static_cast<size_t>(n) * static_cast<size_t>(dim) ||
      s_len < static_cast<size_t>(n)) {
    return throw_type_error(env, "invalid batchCosineSimilarity dimensions or typed-array lengths");
  }

  int rc = -1;
  {
    std::vector<int32_t> tmp_idx(static_cast<size_t>(n), 0);
    std::vector<float> tmp_scores(static_cast<size_t>(n), 0.0f);
    const char* backend_name = nullptr;
    if (tryBatchCosineTopKViaAtlasCAbi(
            static_cast<const float*>(q_data),
            static_cast<const float*>(c_data),
            n, dim, n,
            tmp_idx.data(), tmp_scores.data(), &backend_name)) {
      float* out_scores = static_cast<float*>(s_data);
      bool ok = true;
      for (int32_t i = 0; i < n; ++i) {
        const int32_t idx = tmp_idx[static_cast<size_t>(i)];
        if (idx < 0 || idx >= n) {
          ok = false;
          break;
        }
        out_scores[idx] = tmp_scores[static_cast<size_t>(i)];
      }
      if (ok) rc = 0;
    }
  }
  if (rc != 0) {
    rc = batchCosineSimilarity(static_cast<const float*>(q_data), dim, static_cast<const float*>(c_data), n, static_cast<float*>(s_data), scores_len);
  }
  napi_value result;
  napi_create_int32(env, rc, &result);
  return result;
}

static std::string getAtlasNativeBackendPath() {
#ifdef _WIN32
  char buf[4096];
  const DWORD len = GetEnvironmentVariableA("ATLAS_NATIVE_BACKEND_PATH", buf, static_cast<DWORD>(sizeof(buf)));
  if (len > 0 && len < sizeof(buf)) {
    return std::string(buf, static_cast<size_t>(len));
  }
  return {};
#else
  const char* p = std::getenv("ATLAS_NATIVE_BACKEND_PATH");
  return (p && p[0]) ? std::string(p) : std::string();
#endif
}

static bool tryBatchCosineTopKViaAtlasCAbi(
    const float* query_data,
    const float* corpus_data,
    int32_t n,
    int32_t dim,
    int32_t k,
    int32_t* out_indices,
    float* out_scores,
    const char** out_backend_name) {
  const std::string backend_path = getAtlasNativeBackendPath();
  if (backend_path.empty()) return false;

  AtlasLoadedBackendV1 be;
  if (atlas_load_backend_by_path_v1(backend_path.c_str(), &be) != ATLAS_STATUS_OK) return false;

  const uint32_t abi_ver = atlas_get_abi_version();
  const uint64_t q_bytes = static_cast<uint64_t>(dim) * sizeof(float);
  const uint64_t c_bytes = static_cast<uint64_t>(n) * static_cast<uint64_t>(dim) * sizeof(float);
  const uint64_t job_budget_bytes = q_bytes + c_bytes + (64ull * 1024ull * 1024ull);
  AtlasConfigV1 cfg = {
    static_cast<uint32_t>(sizeof(AtlasConfigV1)), abi_ver,
    ATLAS_DEVICE_CUDA, 0u, 1u, /*deterministic_required=*/1u, job_budget_bytes
  };
  AtlasContextHandle ctx = nullptr;
  AtlasStatusRecordV1 st{};
  if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
    cfg.preferred_device = ATLAS_DEVICE_CPU_HOST;
    if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
      atlas_unload_backend_v1(&be);
      return false;
    }
  }

  AtlasTensorViewV1 q_view = {
    static_cast<uint32_t>(sizeof(AtlasTensorViewV1)), abi_ver,
    ATLAS_DTYPE_F32, ATLAS_DEVICE_CPU_HOST, ATLAS_LAYOUT_CONTIGUOUS,
    ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY,
    2u, static_cast<uint32_t>(alignof(float)),
    q_bytes,
    query_data,
    { 1u, static_cast<uint32_t>(dim), 0u, 0u },
    { static_cast<uint64_t>(dim), 1ull, 0ull, 0ull }
  };
  AtlasTensorViewV1 c_view = {
    static_cast<uint32_t>(sizeof(AtlasTensorViewV1)), abi_ver,
    ATLAS_DTYPE_F32, ATLAS_DEVICE_CPU_HOST, ATLAS_LAYOUT_CONTIGUOUS,
    ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY,
    2u, static_cast<uint32_t>(alignof(float)),
    c_bytes,
    corpus_data,
    { static_cast<uint32_t>(n), static_cast<uint32_t>(dim), 0u, 0u },
    { static_cast<uint64_t>(dim), 1ull, 0ull, 0ull }
  };

  std::vector<uint32_t> tmp_idx(static_cast<size_t>(k), 0u);
  AtlasTopKOutputV1 out_topk = {
    static_cast<uint32_t>(sizeof(AtlasTopKOutputV1)), abi_ver,
    1u, static_cast<uint32_t>(k), tmp_idx.data(), out_scores
  };
  const int32_t rc = be.vtable.batch_cosine_topk(ctx, &q_view, &c_view, &out_topk, &st);
  atlas_backend_destroy_context_v1(&be, ctx);
  atlas_unload_backend_v1(&be);
  if (rc != ATLAS_STATUS_OK) return false;

  for (int32_t i = 0; i < k; ++i) {
    out_indices[i] = static_cast<int32_t>(tmp_idx[static_cast<size_t>(i)]);
  }
  *out_backend_name = "atlas_c_abi";
  return true;
}

static napi_value BatchCosineTopKWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 5) return throw_type_error(env, "batchCosineTopK(query, corpus, n, dim, k)");
  napi_typedarray_type query_type, corpus_type;
  size_t query_len = 0, corpus_len = 0;
  void *query_data = nullptr, *corpus_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &query_type, &query_len, &query_data, nullptr, nullptr) != napi_ok ||
      napi_get_typedarray_info(env, argv[1], &corpus_type, &corpus_len, &corpus_data, nullptr, nullptr) != napi_ok ||
      query_type != napi_float32_array || corpus_type != napi_float32_array)
    return throw_type_error(env, "query and corpus must be Float32Array");
  int32_t n, dim, k;
  if (napi_get_value_int32(env, argv[2], &n) != napi_ok ||
      napi_get_value_int32(env, argv[3], &dim) != napi_ok ||
      napi_get_value_int32(env, argv[4], &k) != napi_ok ||
      n <= 0 || dim <= 0 || k <= 0 || k > n ||
      query_len < static_cast<size_t>(dim) ||
      static_cast<size_t>(n) > SIZE_MAX / static_cast<size_t>(dim) ||
      static_cast<size_t>(n) * static_cast<size_t>(dim) > SIZE_MAX / sizeof(float) ||
      corpus_len < static_cast<size_t>(n) * static_cast<size_t>(dim))
    return throw_type_error(env, "invalid batchCosineTopK dimensions or typed-array lengths");

  void *indices_data = nullptr, *scores_data = nullptr;
  napi_value indices_ab, scores_ab;
  if (create_pooled_ab(env, static_cast<size_t>(k) * sizeof(int32_t), &indices_data, &indices_ab) != napi_ok ||
      create_pooled_ab(env, static_cast<size_t>(k) * sizeof(float), &scores_data, &scores_ab) != napi_ok)
    return throw_error(env, "batchCosineTopK output allocation failed");
  const char* backend_name = "cpu";
  if (!tryBatchCosineTopKViaAtlasCAbi(
          static_cast<const float*>(query_data),
          static_cast<const float*>(corpus_data),
          n, dim, k,
          static_cast<int32_t*>(indices_data),
          static_cast<float*>(scores_data),
          &backend_name)) {
    int backend = 0;
    const int rc = batchCosineTopK(static_cast<const float*>(query_data), static_cast<const float*>(corpus_data),
        n, dim, k, static_cast<int32_t*>(indices_data), static_cast<float*>(scores_data), k, &backend);
    if (rc != 0) return throw_error(env, "batchCosineTopK native execution failed");
    backend_name = backend == 1 ? "cuda_cublas" : "cpu";
  }

  napi_value result, indices, scores, backend_value;
  napi_create_object(env, &result);
  napi_create_typedarray(env, napi_int32_array, k, indices_ab, 0, &indices);
  napi_create_typedarray(env, napi_float32_array, k, scores_ab, 0, &scores);
  napi_create_string_utf8(env, backend_name, NAPI_AUTO_LENGTH, &backend_value);
  napi_set_named_property(env, result, "indices", indices);
  napi_set_named_property(env, result, "scores", scores);
  napi_set_named_property(env, result, "backend", backend_value);
  return result;
}

// ── batchCosineTopKMasked(query, corpus, n, dim, k, activeMask, outIndices?, outScores?) ──
// Zero-copy bitset-filtered cosine Top-K: evaluates only candidates whose bit is set
// in activeMask (LSB-first Uint32Array matching matchNesLutMask / PFB1), skipping
// intermediate gathered Float32Array copies and optionally reusing caller buffers.
static napi_value BatchCosineTopKMaskedWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value argv[9];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 6) {
    return throw_type_error(env, "batchCosineTopKMasked(query, corpus, n, dim, k, activeMask, outIndices?, outScores?)");
  }

  napi_typedarray_type query_type, corpus_type, mask_type;
  size_t query_len = 0, corpus_len = 0, mask_len = 0;
  void *query_data = nullptr, *corpus_data = nullptr, *mask_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &query_type, &query_len, &query_data, nullptr, nullptr) != napi_ok ||
      napi_get_typedarray_info(env, argv[1], &corpus_type, &corpus_len, &corpus_data, nullptr, nullptr) != napi_ok ||
      query_type != napi_float32_array || corpus_type != napi_float32_array) {
    return throw_type_error(env, "query and corpus must be Float32Array");
  }
  if (napi_get_typedarray_info(env, argv[5], &mask_type, &mask_len, &mask_data, nullptr, nullptr) != napi_ok ||
      mask_type != napi_uint32_array) {
    return throw_type_error(env, "activeMask must be Uint32Array");
  }

  const auto read_positive_int32 = [env](napi_value value, int32_t* output) {
    double number = 0.0;
    if (napi_get_value_double(env, value, &number) != napi_ok ||
        !std::isfinite(number) || number < 1.0 ||
        number > static_cast<double>(INT32_MAX) || std::floor(number) != number) {
      return false;
    }
    *output = static_cast<int32_t>(number);
    return true;
  };

  int32_t n = 0, dim = 0, k = 0;
  if (!read_positive_int32(argv[2], &n) ||
      !read_positive_int32(argv[3], &dim) ||
      !read_positive_int32(argv[4], &k) ||
      query_len < static_cast<size_t>(dim) ||
      static_cast<size_t>(n) > SIZE_MAX / static_cast<size_t>(dim) ||
      corpus_len < static_cast<size_t>(n) * static_cast<size_t>(dim) ||
      mask_len < (static_cast<size_t>(n) + 31u) / 32u) {
    return throw_type_error(env, "invalid batchCosineTopKMasked dimensions or mask length");
  }

  const auto* q = static_cast<const float*>(query_data);
  const auto* corpus = static_cast<const float*>(corpus_data);
  const auto* mask = static_cast<const std::uint32_t*>(mask_data);

  double q_norm_sq = 0.0;
  for (int32_t d = 0; d < dim; ++d) {
    if (!std::isfinite(q[d])) return throw_type_error(env, "query and active corpus values must be finite");
    q_norm_sq += static_cast<double>(q[d]) * q[d];
  }
  const double q_norm = std::sqrt(q_norm_sq);
  if (!std::isfinite(q_norm) || q_norm <= 0.0) {
    return throw_type_error(env, "query vector must have a finite non-zero norm");
  }

  struct ScoredIdx { int32_t idx; float score; };
  constexpr size_t kStackTopKCapacity = 64;
  const size_t topk_capacity = std::min(static_cast<size_t>(k), static_cast<size_t>(n));
  ScoredIdx stack_topk[kStackTopKCapacity];
  std::vector<ScoredIdx> heap_topk;
  ScoredIdx* topk = stack_topk;
  if (topk_capacity > kStackTopKCapacity) {
    heap_topk.resize(topk_capacity);
    topk = heap_topk.data();
  }
  // With this comparator, the heap root is the worst retained result:
  // lowest score first, then highest index for deterministic ties.
  const auto worse_first = [](const ScoredIdx& a, const ScoredIdx& b) {
    if (a.score != b.score) return a.score > b.score;
    return a.idx < b.idx;
  };
  size_t topk_count = 0;
  int32_t evaluated = 0;
  int32_t force_scalar_flag = 0;
  const bool force_scalar = (argc >= 9 && napi_get_value_int32(env, argv[8], &force_scalar_flag) == napi_ok && force_scalar_flag != 0);
  const bool use_avx2 = !force_scalar && nes_lut_runtime_supports_avx2() && dim >= 8;
  const char* backend_name = (use_avx2) ? "cpu_masked_bitset_avx2" : "cpu_masked_bitset";

  bool used_atlas_c_abi = false;
  const std::string atlas_backend_env = !force_scalar ? getAtlasNativeBackendPath() : std::string();
  if (!atlas_backend_env.empty()) {
    std::vector<int32_t> active_orig_idx;
    std::vector<float> active_corpus;
    active_orig_idx.reserve(static_cast<size_t>(n));
    for (int32_t i = 0; i < n; ++i) {
      if (((mask[i >> 5] >> (i & 31)) & 1u) == 0u) continue;
      const float* row = corpus + static_cast<size_t>(i) * static_cast<size_t>(dim);
      double r_norm_sq = 0.0;
      for (int32_t d = 0; d < dim; ++d) {
        const double rv = row[d];
        if (!std::isfinite(rv)) return throw_type_error(env, "query and active corpus values must be finite");
        r_norm_sq += rv * rv;
      }
      if (!std::isfinite(r_norm_sq) || r_norm_sq <= 0.0) {
        return throw_type_error(env, "active corpus vector must have a finite non-zero norm");
      }
      active_orig_idx.push_back(i);
      active_corpus.insert(active_corpus.end(), row, row + dim);
    }
    evaluated = static_cast<int32_t>(active_orig_idx.size());
    if (evaluated > 0) {
      const int32_t eff_k = std::min(k, evaluated);
      std::vector<int32_t> c_abi_idx(static_cast<size_t>(eff_k), 0);
      std::vector<float> c_abi_scores(static_cast<size_t>(eff_k), 0.0f);
      const char* c_abi_name = nullptr;
      if (tryBatchCosineTopKViaAtlasCAbi(
              q, active_corpus.data(), evaluated, dim, eff_k,
              c_abi_idx.data(), c_abi_scores.data(), &c_abi_name)) {
        for (int32_t j = 0; j < eff_k; ++j) {
          const int32_t mapped = c_abi_idx[static_cast<size_t>(j)];
          if (mapped >= 0 && mapped < evaluated) {
            topk[topk_count++] = ScoredIdx{active_orig_idx[static_cast<size_t>(mapped)], c_abi_scores[static_cast<size_t>(j)]};
          }
        }
        backend_name = "atlas_c_abi_masked";
        used_atlas_c_abi = true;
      } else {
        evaluated = 0;
      }
    } else {
      used_atlas_c_abi = true;
      backend_name = "atlas_c_abi_masked";
    }
  }

  if (!used_atlas_c_abi) {
    for (int32_t i = 0; i < n; ++i) {
      if (((mask[i >> 5] >> (i & 31)) & 1u) == 0u) continue;
      ++evaluated;
      const float* row = corpus + static_cast<size_t>(i) * static_cast<size_t>(dim);
      double dot = 0.0, r_norm_sq = 0.0;
      if (use_avx2) {
        if (!batch_cosine_dot_norm_avx2_tu(q, row, dim, &dot, &r_norm_sq)) {
          return throw_type_error(env, "query and active corpus values must be finite");
        }
      } else {
        for (int32_t d = 0; d < dim; ++d) {
          const double rv = row[d];
          if (!std::isfinite(rv)) return throw_type_error(env, "query and active corpus values must be finite");
          dot += static_cast<double>(q[d]) * rv;
          r_norm_sq += rv * rv;
        }
      }
      if (!std::isfinite(r_norm_sq) || r_norm_sq <= 0.0) {
        return throw_type_error(env, "active corpus vector must have a finite non-zero norm");
      }
      const double denom = q_norm * std::sqrt(r_norm_sq);
      const float score = denom > 0.0 ? static_cast<float>(dot / denom) : 0.0f;
      const ScoredIdx candidate{i, score};
      if (topk_count < topk_capacity) {
        topk[topk_count++] = candidate;
        std::push_heap(topk, topk + topk_count, worse_first);
      } else if (topk_capacity > 0 &&
          (candidate.score > topk[0].score ||
           (candidate.score == topk[0].score && candidate.idx < topk[0].idx))) {
        std::pop_heap(topk, topk + topk_count, worse_first);
        topk[topk_count - 1] = candidate;
        std::push_heap(topk, topk + topk_count, worse_first);
      }
    }
    if (topk_count > 1) std::sort_heap(topk, topk + topk_count, worse_first);
    backend_name = (use_avx2 && evaluated > 0) ? "cpu_masked_bitset_avx2" : "cpu_masked_bitset";
  }
  const size_t out_count = topk_count;

  napi_value indices_val = nullptr, scores_val = nullptr;
  int32_t* indices_ptr = nullptr;
  float* scores_ptr = nullptr;

  if (argc >= 8) {
    napi_typedarray_type idx_t, sc_t;
    size_t idx_len = 0, sc_len = 0;
    void *idx_d = nullptr, *sc_d = nullptr;
    if (napi_get_typedarray_info(env, argv[6], &idx_t, &idx_len, &idx_d, nullptr, nullptr) == napi_ok &&
        idx_t == napi_int32_array && idx_len >= out_count &&
        napi_get_typedarray_info(env, argv[7], &sc_t, &sc_len, &sc_d, nullptr, nullptr) == napi_ok &&
        sc_t == napi_float32_array && sc_len >= out_count) {
      indices_val = argv[6];
      scores_val = argv[7];
      indices_ptr = static_cast<int32_t*>(idx_d);
      scores_ptr = static_cast<float*>(sc_d);
    }
  }

  if (!indices_ptr || !scores_ptr) {
    void *idx_buf = nullptr, *sc_buf = nullptr;
    napi_value idx_ab, sc_ab;
    const size_t alloc_count = out_count > 0 ? out_count : 1;
    if (create_pooled_ab(env, alloc_count * sizeof(int32_t), &idx_buf, &idx_ab) != napi_ok ||
        create_pooled_ab(env, alloc_count * sizeof(float), &sc_buf, &sc_ab) != napi_ok) {
      return throw_error(env, "batchCosineTopKMasked output allocation failed");
    }
    napi_create_typedarray(env, napi_int32_array, out_count, idx_ab, 0, &indices_val);
    napi_create_typedarray(env, napi_float32_array, out_count, sc_ab, 0, &scores_val);
    indices_ptr = static_cast<int32_t*>(idx_buf);
    scores_ptr = static_cast<float*>(sc_buf);
  }

  for (size_t j = 0; j < out_count; ++j) {
    indices_ptr[j] = topk[j].idx;
    scores_ptr[j] = topk[j].score;
  }

  napi_value result, count_val, eval_val, backend_val;
  napi_create_object(env, &result);
  napi_create_int32(env, static_cast<int32_t>(out_count), &count_val);
  napi_create_int32(env, evaluated, &eval_val);
  napi_create_string_utf8(env, backend_name, NAPI_AUTO_LENGTH, &backend_val);
  napi_set_named_property(env, result, "indices", indices_val);
  napi_set_named_property(env, result, "scores", scores_val);
  napi_set_named_property(env, result, "count", count_val);
  napi_set_named_property(env, result, "evaluatedCount", eval_val);
  napi_set_named_property(env, result, "backend", backend_val);
  return result;
}

// ── graphCandidateGatherGPU(options | args) ──────────────────────────
// Performs candidate index gathering on GPU via LibTorch index_select,
// with optional GEMM cosine rescoring against a query vector,
// and separately measures host-to-device transfer time and GPU kernel time.
static napi_value GraphCandidateGatherGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 1) {
    return throw_type_error(env, "graphCandidateGatherGPU: expected object or positional arguments");
  }

  napi_value v_cand_indices = nullptr;
  napi_value v_embeddings = nullptr;
  int32_t num_nodes = 0;
  int32_t dim = 0;
  napi_value v_query = nullptr;
  int32_t top_k = 0;

  napi_valuetype arg0_type;
  napi_typeof(env, argv[0], &arg0_type);

  if (arg0_type == napi_object) {
    bool is_ta = false;
    napi_is_typedarray(env, argv[0], &is_ta);
    if (!is_ta) {
      napi_get_named_property(env, argv[0], "candidateIndices", &v_cand_indices);
      napi_get_named_property(env, argv[0], "embeddings", &v_embeddings);
      napi_value v_nn, v_d, v_q, v_tk;
      if (napi_get_named_property(env, argv[0], "numNodes", &v_nn) == napi_ok) {
        napi_get_value_int32(env, v_nn, &num_nodes);
      }
      if (napi_get_named_property(env, argv[0], "dim", &v_d) == napi_ok) {
        napi_get_value_int32(env, v_d, &dim);
      }
      if (napi_get_named_property(env, argv[0], "query", &v_q) == napi_ok) {
        napi_valuetype vt_q;
        napi_typeof(env, v_q, &vt_q);
        if (vt_q != napi_undefined && vt_q != napi_null) v_query = v_q;
      }
      if (napi_get_named_property(env, argv[0], "topK", &v_tk) == napi_ok) {
        napi_valuetype vt_tk;
        napi_typeof(env, v_tk, &vt_tk);
        if (vt_tk == napi_number) napi_get_value_int32(env, v_tk, &top_k);
      }
    } else {
      v_cand_indices = argv[0];
      if (argc > 1) v_embeddings = argv[1];
      if (argc > 2) napi_get_value_int32(env, argv[2], &num_nodes);
      if (argc > 3) napi_get_value_int32(env, argv[3], &dim);
      if (argc > 4) {
        napi_valuetype vt;
        napi_typeof(env, argv[4], &vt);
        if (vt != napi_undefined && vt != napi_null) v_query = argv[4];
      }
      if (argc > 5) napi_get_value_int32(env, argv[5], &top_k);
    }
  } else {
    return throw_type_error(env, "graphCandidateGatherGPU: invalid arguments");
  }

  if (!v_cand_indices || !v_embeddings || num_nodes <= 0 || dim <= 0) {
    return throw_type_error(env, "graphCandidateGatherGPU: missing required parameters (candidateIndices, embeddings, numNodes, dim)");
  }

  size_t cand_len = 0;
  void* cand_data = nullptr;
  napi_typedarray_type cand_ta_type;
  if (napi_get_typedarray_info(env, v_cand_indices, &cand_ta_type, &cand_len, &cand_data, nullptr, nullptr) != napi_ok ||
      cand_ta_type != napi_int32_array || cand_len == 0) {
    return throw_type_error(env, "graphCandidateGatherGPU: candidateIndices must be a non-empty Int32Array");
  }

  size_t emb_len = 0;
  void* emb_data = nullptr;
  napi_typedarray_type emb_ta_type;
  if (napi_get_typedarray_info(env, v_embeddings, &emb_ta_type, &emb_len, &emb_data, nullptr, nullptr) != napi_ok ||
      emb_ta_type != napi_float32_array || emb_len < static_cast<size_t>(num_nodes) * static_cast<size_t>(dim)) {
    return throw_type_error(env, "graphCandidateGatherGPU: embeddings must be Float32Array of size >= numNodes * dim");
  }

  void* query_data = nullptr;
  if (v_query != nullptr) {
    size_t q_len = 0;
    napi_typedarray_type q_ta_type;
    if (napi_get_typedarray_info(env, v_query, &q_ta_type, &q_len, &query_data, nullptr, nullptr) != napi_ok ||
        q_ta_type != napi_float32_array || q_len < static_cast<size_t>(dim)) {
      return throw_type_error(env, "graphCandidateGatherGPU: query must be Float32Array of size >= dim");
    }
  }

  int32_t candidate_count = static_cast<int32_t>(cand_len);

  void* gathered_data = nullptr;
  napi_value ab_gathered;
  size_t gathered_bytes = static_cast<size_t>(candidate_count) * static_cast<size_t>(dim) * sizeof(float);
  if (create_pooled_ab(env, gathered_bytes, &gathered_data, &ab_gathered) != napi_ok) {
    return throw_error(env, "graphCandidateGatherGPU: output allocation failed");
  }

  void* scores_data = nullptr;
  napi_value ab_scores = nullptr;
  void* topk_idx_data = nullptr;
  napi_value ab_topk_idx = nullptr;
  int32_t actual_k = 0;

  if (query_data != nullptr) {
    if (top_k > 0) {
      actual_k = std::min(top_k, candidate_count);
      create_pooled_ab(env, static_cast<size_t>(actual_k) * sizeof(float), &scores_data, &ab_scores);
      create_pooled_ab(env, static_cast<size_t>(actual_k) * sizeof(int32_t), &topk_idx_data, &ab_topk_idx);
    } else {
      create_pooled_ab(env, static_cast<size_t>(candidate_count) * sizeof(float), &scores_data, &ab_scores);
    }
  }

  double transfer_ms = 0.0;
  double kernel_ms = 0.0;
  int32_t backend = 0;

  int rc = graphCandidateGatherGPU(
      static_cast<const int32_t*>(cand_data), candidate_count,
      static_cast<const float*>(emb_data), num_nodes, dim,
      static_cast<const float*>(query_data),
      actual_k,
      static_cast<float*>(gathered_data),
      static_cast<float*>(scores_data),
      static_cast<int32_t*>(topk_idx_data),
      &transfer_ms,
      &kernel_ms,
      &backend
  );

  if (rc != 0) {
    return throw_error(env, "graphCandidateGatherGPU: execution failed (check bounds or CUDA device)");
  }

  napi_value result_obj;
  napi_create_object(env, &result_obj);

  napi_value ta_gathered;
  napi_create_typedarray(env, napi_float32_array, static_cast<size_t>(candidate_count) * static_cast<size_t>(dim), ab_gathered, 0, &ta_gathered);
  napi_set_named_property(env, result_obj, "gatheredEmbeddings", ta_gathered);

  if (query_data != nullptr) {
    if (actual_k > 0) {
      napi_value ta_scores, ta_topk_idx, ta_cand_ordinals;
      napi_create_typedarray(env, napi_float32_array, actual_k, ab_scores, 0, &ta_scores);
      napi_create_typedarray(env, napi_int32_array, actual_k, ab_topk_idx, 0, &ta_topk_idx);
      napi_set_named_property(env, result_obj, "scores", ta_scores);
      napi_set_named_property(env, result_obj, "topKIndices", ta_topk_idx);

      void* ord_data = nullptr;
      napi_value ab_ord;
      if (create_pooled_ab(env, static_cast<size_t>(actual_k) * sizeof(int32_t), &ord_data, &ab_ord) == napi_ok) {
        int32_t* dst_ord = static_cast<int32_t*>(ord_data);
        const int32_t* src_cand = static_cast<const int32_t*>(cand_data);
        const int32_t* src_sub = static_cast<const int32_t*>(topk_idx_data);
        for (int32_t i = 0; i < actual_k; ++i) {
          int32_t sub = src_sub[i];
          dst_ord[i] = (sub >= 0 && sub < candidate_count) ? src_cand[sub] : -1;
        }
        napi_create_typedarray(env, napi_int32_array, actual_k, ab_ord, 0, &ta_cand_ordinals);
        napi_set_named_property(env, result_obj, "candidateOrdinals", ta_cand_ordinals);
      }
    } else {
      napi_value ta_scores;
      napi_create_typedarray(env, napi_float32_array, candidate_count, ab_scores, 0, &ta_scores);
      napi_set_named_property(env, result_obj, "scores", ta_scores);
    }
  }

  napi_value telemetry_obj;
  napi_create_object(env, &telemetry_obj);
  napi_value val_trans, val_kern, val_tot, val_cnt, val_dim, val_backend;
  napi_create_double(env, transfer_ms, &val_trans);
  napi_create_double(env, kernel_ms, &val_kern);
  napi_create_double(env, transfer_ms + kernel_ms, &val_tot);
  napi_create_int32(env, candidate_count, &val_cnt);
  napi_create_int32(env, dim, &val_dim);
  const char* bname = backend == 1 ? "cuda_libtorch" : "cpu_fallback";
  napi_create_string_utf8(env, bname, NAPI_AUTO_LENGTH, &val_backend);

  napi_set_named_property(env, telemetry_obj, "transferDurationMs", val_trans);
  napi_set_named_property(env, telemetry_obj, "kernelDurationMs", val_kern);
  napi_set_named_property(env, telemetry_obj, "totalDurationMs", val_tot);
  napi_set_named_property(env, telemetry_obj, "candidateCount", val_cnt);
  napi_set_named_property(env, telemetry_obj, "dim", val_dim);
  napi_set_named_property(env, telemetry_obj, "backend", val_backend);

  napi_set_named_property(env, result_obj, "telemetry", telemetry_obj);
  return result_obj;
}

// ── GraphSimilarityHalf(Float32Array embeddings, n, dim, Float32Array output, outputLen) → number ─

static napi_value GraphSimilarityHalfWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 5) return throw_type_error(env, "graphSimilarityHalf(embeddings, n, dim, output, outputLen)");

  void* in_data;
  napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &in_data, nullptr, nullptr);

  int32_t n, dim;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);

  void* out_data;
  napi_get_typedarray_info(env, argv[3], nullptr, nullptr, &out_data, nullptr, nullptr);

  int32_t output_len;
  napi_get_value_int32(env, argv[4], &output_len);

  int rc = graphSimilarityHalf((const float*)in_data, n, dim, (float*)out_data, output_len);
  napi_value result;
  napi_create_int32(env, rc, &result);
  return result;
}

// ── PageRankGPU(Float32Array adj, n, damping, iters) → Float32Array[n] ──────

static napi_value PageRankGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "pageRankGPU(Float32Array adj, n, damping, iters)");
  void* adj_data; size_t adj_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &adj_len, &adj_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[1], &n);
  double damping_d; napi_get_value_double(env, argv[2], &damping_d); float damping = (float)damping_d;
  int32_t iters; napi_get_value_int32(env, argv[3], &iters);
  if (n <= 0 || (size_t)(n * n) > adj_len) return throw_type_error(env, "adj must have n*n elements");
  // Pooled output
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "pageRankGPU: output allocation failed");
  if (pageRankGPU((const float*)adj_data, n, damping, iters, (float*)out_data, n) != 0)
    return throw_error(env, "pageRankGPU failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// ── AttentionScoreGPU(Float32Array query, dim, Float32Array keys, n) → Float32Array[n] ─

static napi_value AttentionScoreGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "attentionScoreGPU(query, dim, keys, n)");
  void* q_data; napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &q_data, nullptr, nullptr);
  int32_t dim; napi_get_value_int32(env, argv[1], &dim);
  void* k_data; napi_get_typedarray_info(env, argv[2], nullptr, nullptr, &k_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[3], &n);
  if (dim <= 0 || n <= 0) return throw_type_error(env, "dim and n must be positive");
  // Pooled output
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "attentionScoreGPU: output allocation failed");
  if (attentionScoreGPU((const float*)q_data, dim, (const float*)k_data, n, (float*)out_data, n) != 0)
    return throw_error(env, "attentionScoreGPU failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// ── RewardScoreGPU(Float32Array gen, Float32Array ref, n, dim) → Float32Array[n] ─

static napi_value RewardScoreGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "rewardScoreGPU(gen, ref, n, dim)");
  void* g_data; napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &g_data, nullptr, nullptr);
  void* r_data; napi_get_typedarray_info(env, argv[1], nullptr, nullptr, &r_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[2], &n);
  int32_t dim; napi_get_value_int32(env, argv[3], &dim);
  if (n <= 0 || dim <= 0) return throw_type_error(env, "n and dim must be positive");
  // Pooled output
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "rewardScoreGPU: output allocation failed");
  if (rewardScoreGPU((const float*)g_data, (const float*)r_data, n, dim, (float*)out_data, n) != 0)
    return throw_error(env, "rewardScoreGPU failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// ── SoftmaxGPU(Float32Array logits, n) → Float32Array[n] ────────────────────

static napi_value SoftmaxGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2; napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) return throw_type_error(env, "softmaxGPU(Float32Array logits, n)");
  void* in_data; size_t in_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &in_len, &in_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[1], &n);
  if (n <= 0 || (size_t)n > in_len) return throw_type_error(env, "n exceeds array length");
  // Pooled output
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "softmaxGPU: output allocation failed");
  if (softmaxGPU((const float*)in_data, n, (float*)out_data, n) != 0)
    return throw_error(env, "softmaxGPU failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// ── Phase H3: FP16 GPU Wrappers ──────────────────────────────────────────────
// AttentionScoreGPU_fp16 — scaled dot-product attention in FP16 (2× faster)
// Signature: (query: Float32Array, dim: number, keys: Float32Array, n: number) → Float32Array[n]
static napi_value AttentionScoreGPU_fp16Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "attentionScoreGPU_fp16(query, dim, keys, n)");
  void* q_data; napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &q_data, nullptr, nullptr);
  int32_t dim; napi_get_value_int32(env, argv[1], &dim);
  void* k_data; napi_get_typedarray_info(env, argv[2], nullptr, nullptr, &k_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[3], &n);
  if (n <= 0 || dim <= 0) return throw_type_error(env, "n and dim must be positive");
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "attentionScoreGPU_fp16: output allocation failed");
  if (attentionScoreGPU_fp16((const float*)q_data, dim, (const float*)k_data, n, (float*)out_data, n) != 0)
    return throw_error(env, "attentionScoreGPU_fp16 failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// RewardScoreGPU_fp16 — cosine similarity in FP16 (2× faster)
static napi_value RewardScoreGPU_fp16Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "rewardScoreGPU_fp16(gen, ref, n, dim)");
  void* g_data; napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &g_data, nullptr, nullptr);
  void* r_data; napi_get_typedarray_info(env, argv[1], nullptr, nullptr, &r_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[2], &n);
  int32_t dim; napi_get_value_int32(env, argv[3], &dim);
  if (n <= 0 || dim <= 0) return throw_type_error(env, "n and dim must be positive");
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "rewardScoreGPU_fp16: output allocation failed");
  if (rewardScoreGPU_fp16((const float*)g_data, (const float*)r_data, n, dim, (float*)out_data, n) != 0)
    return throw_error(env, "rewardScoreGPU_fp16 failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// BatchCosineSimilarity_fp16 — batch cosine in FP16 (1.8× faster)
static napi_value BatchCosineSimilarity_fp16Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "batchCosineSimilarity_fp16(query, corpus, n, dim)");
  void* q_data; napi_get_typedarray_info(env, argv[0], nullptr, nullptr, &q_data, nullptr, nullptr);
  void* c_data; napi_get_typedarray_info(env, argv[1], nullptr, nullptr, &c_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[2], &n);
  int32_t dim; napi_get_value_int32(env, argv[3], &dim);
  if (n <= 0 || dim <= 0) return throw_type_error(env, "n and dim must be positive");
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "batchCosineSimilarity_fp16: output allocation failed");
  if (batchCosineSimilarity_fp16((const float*)q_data, dim, (const float*)c_data, n, (float*)out_data, n) != 0)
    return throw_error(env, "batchCosineSimilarity_fp16 failed");
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n, ab, 0, &result);
  return result;
}

// ── TopKIndicesGPU(Float32Array scores, n, k) → Int32Array[k] ───────────────

static napi_value TopKIndicesGPUWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3; napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return throw_type_error(env, "topKIndicesGPU(Float32Array scores, n, k)");
  void* s_data; size_t s_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &s_len, &s_data, nullptr, nullptr);
  int32_t n; napi_get_value_int32(env, argv[1], &n);
  int32_t k; napi_get_value_int32(env, argv[2], &k);
  if (n <= 0 || k <= 0 || k > n || (size_t)n > s_len) return throw_type_error(env, "invalid n/k");
  // Pooled output
  void* out_data; napi_value ab;
  if (create_pooled_ab(env, (size_t)k * sizeof(int32_t), &out_data, &ab) != napi_ok)
    return throw_error(env, "topKIndicesGPU: output allocation failed");
  if (topKIndicesGPU((const float*)s_data, n, k, (int*)out_data, k) != 0)
    return throw_error(env, "topKIndicesGPU failed");
  napi_value result;
  napi_create_typedarray(env, napi_int32_array, k, ab, 0, &result);
  return result;
}

// ── KmeansWithCentroids(Float32Array embeddings, n, dim, k, maxIters) → { assignments: Int32Array[n], centroids: Float32Array[k*dim] } ─
// TypeScript unpacks with Int32Array.from() and Float32Array.subarray().

static napi_value KmeansWithCentroidsWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5; napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 5) return throw_type_error(env, "kmeansWithCentroids(Float32Array, n, dim, k, maxIters)");

  void* emb_data; size_t emb_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &emb_len, &emb_data, nullptr, nullptr);
  int32_t n, dim, k, max_iters;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);
  napi_get_value_int32(env, argv[3], &k);
  napi_get_value_int32(env, argv[4], &max_iters);
  if (n <= 0 || dim <= 0 || k <= 0 || (size_t)(n * dim) > emb_len)
    return throw_type_error(env, "kmeansWithCentroids: invalid dimensions");

  // Allocate assignments (int32) and centroids (float32) — both pooled
  void* a_data; napi_value a_ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(int32_t), &a_data, &a_ab) != napi_ok)
    return throw_error(env, "kmeansWithCentroids: assignments allocation failed");
  void* c_data; napi_value c_ab;
  if (create_pooled_ab(env, (size_t)k * dim * sizeof(float), &c_data, &c_ab) != napi_ok)
    return throw_error(env, "kmeansWithCentroids: centroids allocation failed");

  int reseeded_kmeans = 0;
  int rc = kmeansWithCentroids((const float*)emb_data, n, dim, k, max_iters,
                                (int*)a_data, n, (float*)c_data, k * dim, &reseeded_kmeans);
  if (rc < 0) return throw_error(env, "kmeansWithCentroids failed");

  // Return [assignments: Int32Array, centroids: Float32Array] as a 2-element JS Array
  napi_value assignments, centroids;
  napi_create_typedarray(env, napi_int32_array,   (size_t)n,         a_ab, 0, &assignments);
  napi_create_typedarray(env, napi_float32_array, (size_t)(k * dim), c_ab, 0, &centroids);

  // Build result object { assignments, centroids, reseeded }
  napi_value reseeded_val;
  napi_create_int32(env, reseeded_kmeans, &reseeded_val);
  napi_value obj;
  napi_create_object(env, &obj);
  napi_set_named_property(env, obj, "assignments", assignments);
  napi_set_named_property(env, obj, "centroids",   centroids);
  napi_set_named_property(env, obj, "reseeded",    reseeded_val);
  return obj;
}

// ── TrainSOM(Float32Array data, n, dim, gridW, gridH, iters, lrInit, lrFinal, radInit, radFinal) ─
// Returns { weights: Float32Array[gridW*gridH*dim], bmu: Int32Array[n] }

static napi_value TrainSOMWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 10; napi_value argv[10];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 10) return throw_type_error(env, "trainSOM(data, n, dim, gridW, gridH, iters, lrInit, lrFinal, radInit, radFinal)");

  void* data_ptr; size_t data_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &data_len, &data_ptr, nullptr, nullptr);
  int32_t n, dim, grid_w, grid_h, iters;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);
  napi_get_value_int32(env, argv[3], &grid_w);
  napi_get_value_int32(env, argv[4], &grid_h);
  napi_get_value_int32(env, argv[5], &iters);
  double lr_i_d, lr_f_d, r_i_d, r_f_d;
  napi_get_value_double(env, argv[6], &lr_i_d);
  napi_get_value_double(env, argv[7], &lr_f_d);
  napi_get_value_double(env, argv[8], &r_i_d);
  napi_get_value_double(env, argv[9], &r_f_d);
  if (n <= 0 || dim <= 0 || grid_w <= 0 || grid_h <= 0 || iters <= 0)
    return throw_type_error(env, "trainSOM: invalid dimensions");

  const int neurons = grid_w * grid_h;
  // Pooled outputs
  void* w_data; napi_value w_ab;
  if (create_pooled_ab(env, (size_t)neurons * dim * sizeof(float), &w_data, &w_ab) != napi_ok)
    return throw_error(env, "trainSOM: weights allocation failed");
  void* b_data; napi_value b_ab;
  if (create_pooled_ab(env, (size_t)n * sizeof(int32_t), &b_data, &b_ab) != napi_ok)
    return throw_error(env, "trainSOM: bmu allocation failed");

  int rc = trainSOM((const float*)data_ptr, n, dim, grid_w, grid_h, iters,
                     (float)lr_i_d, (float)lr_f_d, (float)r_i_d, (float)r_f_d,
                     (float*)w_data, neurons * dim, (int*)b_data, n);
  if (rc < 0) return throw_error(env, "trainSOM failed");

  napi_value weights, bmu, obj;
  napi_create_typedarray(env, napi_float32_array, (size_t)neurons * dim, w_ab, 0, &weights);
  napi_create_typedarray(env, napi_int32_array,   (size_t)n,             b_ab, 0, &bmu);
  napi_create_object(env, &obj);
  napi_set_named_property(env, obj, "weights", weights);
  napi_set_named_property(env, obj, "bmu",     bmu);
  return obj;
}

// ── PoolStats() → { totalBuckets, totalPooled, totalCapacityBytes } ──────────
//
// Exposes the ArrayBuffer pool's runtime state for Langfuse / admin dashboards.
// Call from TypeScript: addon.poolStats() → { totalBuckets, totalPooled, totalCapacityBytes }
//
//   totalBuckets       — number of distinct power-of-2 capacity buckets with >= 1 entry
//   totalPooled        — total buffers currently sitting in the pool (not in use by V8)
//   totalCapacityBytes — sum of (capacity × count) across all buckets (upper bound on
//                        reclaimed bytes; actual used bytes = sum of sizes at acquire time)
//
// This is deliberately read-only and lock-free: it reads thread_local g_ab_pool
// from the N-API callback thread (same thread that writes the pool).

static napi_value PoolStatsWrapper(napi_env env, napi_callback_info info) {
  (void)info;

  size_t totalBuckets = 0;
  size_t totalPooled  = 0;
  size_t totalCapacityBytes = 0;

  for (const auto& kv : g_ab_pool) {
    if (!kv.second.empty()) {
      totalBuckets++;
      totalPooled       += kv.second.size();
      totalCapacityBytes += kv.first * kv.second.size(); // capacity × count
    }
  }

  napi_value obj, vBuckets, vPooled, vBytes;
  napi_create_object(env, &obj);
  const auto setNum = [&](const char* name, size_t v) {
    napi_value n; napi_create_double(env, static_cast<double>(v), &n); napi_set_named_property(env, obj, name, n);
  };
  setNum("idleBytes", g_ab_pool_idle_bytes);
  setNum("leasedBytes", g_ab_leased_bytes);
  setNum("peakLeasedBytes", g_ab_peak_leased_bytes);
  setNum("allocationCount", g_ab_alloc_count);
  setNum("reuseCount", g_ab_reuse_count);
  setNum("rejectedPoolReturns", g_ab_rejected_returns);
  setNum("maxIdleBytesPerThread", AB_POOL_MAX_IDLE_BYTES);
  napi_create_int32(env, static_cast<int32_t>(totalBuckets), &vBuckets);
  napi_create_int32(env, static_cast<int32_t>(totalPooled),  &vPooled);
  // Use double for byte counts — may exceed 2^31 on memory-heavy workloads
  napi_create_double(env, static_cast<double>(totalCapacityBytes), &vBytes);
  napi_set_named_property(env, obj, "totalBuckets",       vBuckets);
  napi_set_named_property(env, obj, "totalPooled",        vPooled);
  napi_set_named_property(env, obj, "totalCapacityBytes", vBytes);
  return obj;
}

// ── AutoencoderEncode(Float32Array input, n, inputDim, Float32Array W, Float32Array b, hidden)
//    → Float32Array[n * hidden]
static napi_value AutoencoderEncodeWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6; napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 6) return throw_type_error(env, "autoencoderEncode(input, n, inputDim, W, b, hidden)");

  void* in_ptr; size_t in_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &in_len, &in_ptr, nullptr, nullptr);
  void* w_ptr; size_t w_len;
  napi_get_typedarray_info(env, argv[3], nullptr, &w_len, &w_ptr, nullptr, nullptr);
  void* b_ptr; size_t b_len;
  napi_get_typedarray_info(env, argv[4], nullptr, &b_len, &b_ptr, nullptr, nullptr);
  int32_t n, input_dim, hidden;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &input_dim);
  napi_get_value_int32(env, argv[5], &hidden);
  if (n <= 0 || input_dim <= 0 || hidden <= 0)
    return throw_type_error(env, "autoencoderEncode: invalid dimensions");

  void* out_data; napi_value out_ab;
  if (create_pooled_ab(env, (size_t)n * hidden * sizeof(float), &out_data, &out_ab) != napi_ok)
    return throw_error(env, "autoencoderEncode: output allocation failed");

  int rc = autoencoderEncodeGPU((const float*)in_ptr, n, input_dim,
                                 (const float*)w_ptr, (const float*)b_ptr, hidden,
                                 (float*)out_data, n * hidden);
  if (rc < 0) return throw_error(env, "autoencoderEncode failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, (size_t)n * hidden, out_ab, 0, &result);
  return result;
}

// ── AutoencoderDecode(Float32Array encoded, n, hidden, Float32Array W, Float32Array b, outputDim)
//    → Float32Array[n * outputDim]
static napi_value AutoencoderDecodeWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6; napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 6) return throw_type_error(env, "autoencoderDecode(encoded, n, hidden, W, b, outputDim)");

  void* enc_ptr; size_t enc_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &enc_len, &enc_ptr, nullptr, nullptr);
  void* w_ptr; size_t w_len;
  napi_get_typedarray_info(env, argv[3], nullptr, &w_len, &w_ptr, nullptr, nullptr);
  void* b_ptr; size_t b_len;
  napi_get_typedarray_info(env, argv[4], nullptr, &b_len, &b_ptr, nullptr, nullptr);
  int32_t n, hidden, output_dim;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &hidden);
  napi_get_value_int32(env, argv[5], &output_dim);
  if (n <= 0 || hidden <= 0 || output_dim <= 0)
    return throw_type_error(env, "autoencoderDecode: invalid dimensions");

  void* out_data; napi_value out_ab;
  if (create_pooled_ab(env, (size_t)n * output_dim * sizeof(float), &out_data, &out_ab) != napi_ok)
    return throw_error(env, "autoencoderDecode: output allocation failed");

  int rc = autoencoderDecodeGPU((const float*)enc_ptr, n, hidden,
                                  (const float*)w_ptr, (const float*)b_ptr, output_dim,
                                  (float*)out_data, n * output_dim);
  if (rc < 0) return throw_error(env, "autoencoderDecode failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, (size_t)n * output_dim, out_ab, 0, &result);
  return result;
}

//    → Float32Array[n * k]
static napi_value PcaProjectWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6; napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 6) return throw_type_error(env, "pcaProject(data, n, dim, mean, components, k)");

  void* data_ptr; size_t data_len;
  napi_get_typedarray_info(env, argv[0], nullptr, &data_len, &data_ptr, nullptr, nullptr);
  void* mean_ptr; size_t mean_len;
  napi_get_typedarray_info(env, argv[3], nullptr, &mean_len, &mean_ptr, nullptr, nullptr);
  void* comp_ptr; size_t comp_len;
  napi_get_typedarray_info(env, argv[4], nullptr, &comp_len, &comp_ptr, nullptr, nullptr);
  int32_t n, dim, k;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);
  napi_get_value_int32(env, argv[5], &k);
  if (n <= 0 || dim <= 0 || k <= 0 || k > dim)
    return throw_type_error(env, "pcaProject: invalid dimensions");

  void* out_data; napi_value out_ab;
  if (create_pooled_ab(env, (size_t)n * k * sizeof(float), &out_data, &out_ab) != napi_ok)
    return throw_error(env, "pcaProject: output allocation failed");

  int rc = pcaProjectGPU((const float*)data_ptr, n, dim,
                          (const float*)mean_ptr, (const float*)comp_ptr, k,
                          (float*)out_data, n * k);
  if (rc < 0) return throw_error(env, "pcaProject failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, (size_t)n * k, out_ab, 0, &result);
  return result;
}

// ── CUDA Graph capture/replay wrappers ───────────────────────────────

static napi_value CaptureGraphWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return throw_type_error(env, "captureGraph(key:string, n:number, dim:number)");

  char key_buf[256] = {0};
  size_t key_len = 0;
  if (napi_get_value_string_utf8(env, argv[0], key_buf, sizeof(key_buf), &key_len) != napi_ok)
    return throw_type_error(env, "captureGraph: key must be a string");

  int32_t n = 0, dim = 0;
  napi_get_value_int32(env, argv[1], &n);
  napi_get_value_int32(env, argv[2], &dim);

  int rc = captureGraph(key_buf, n, dim);
  napi_value result;
  napi_create_int32(env, rc, &result);
  return result;
}

static napi_value ReplayGraphWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) return throw_type_error(env, "replayGraph(key:string, input:Float32Array)");

  char key_buf[256] = {0};
  size_t key_len = 0;
  if (napi_get_value_string_utf8(env, argv[0], key_buf, sizeof(key_buf), &key_len) != napi_ok)
    return throw_type_error(env, "replayGraph: key must be a string");

  bool is_ta = false;
  napi_is_typedarray(env, argv[1], &is_ta);
  if (!is_ta) return throw_type_error(env, "replayGraph: input must be a Float32Array");

  napi_typedarray_type ta_type;
  size_t in_len = 0;
  void* in_data = nullptr;
  napi_get_typedarray_info(env, argv[1], &ta_type, &in_len, &in_data, nullptr, nullptr);
  if (ta_type != napi_float32_array)
    return throw_type_error(env, "replayGraph: input must be a Float32Array");

  // Output sized by the captured graph; allocate generously (n rows scalar output).
  // The native function validates input_len against the captured shape.
  // We allocate input_len/dim_estimate worst-case (n rows) — but the captured n
  // is known by cudaGraphCount-style introspection. Simplest: allocate same size
  // as input, trim on JS side.
  napi_value out_ab;
  void* out_data = nullptr;
  size_t out_len = in_len;  // upper bound
  napi_create_arraybuffer(env, out_len * sizeof(float), &out_data, &out_ab);

  int rc = replayGraph(key_buf, (const float*)in_data, (int)in_len, (float*)out_data, (int)out_len);
  if (rc != 0) {
    char msg[128];
    snprintf(msg, sizeof(msg), "replayGraph failed: rc=%d", rc);
    return throw_error(env, msg);
  }
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, out_len, out_ab, 0, &result);
  return result;
}

// ── Phase H2: stream-aware replay wrapper ────────────────────────────────
// Called as: replayGraphOnStream(key: string, input: Float32Array, stream_id: number)
// Returns: Float32Array (same layout as replayGraph)
static napi_value ReplayGraphOnStreamWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 3) return throw_type_error(env, "replayGraphOnStream(key:string, input:Float32Array, stream_id:number)");

  char key_buf[256] = {0};
  size_t key_len = 0;
  if (napi_get_value_string_utf8(env, argv[0], key_buf, sizeof(key_buf), &key_len) != napi_ok)
    return throw_type_error(env, "replayGraphOnStream: key must be a string");

  bool is_ta = false;
  napi_is_typedarray(env, argv[1], &is_ta);
  if (!is_ta) return throw_type_error(env, "replayGraphOnStream: input must be a Float32Array");

  napi_typedarray_type ta_type;
  size_t in_len = 0;
  void* in_data = nullptr;
  napi_get_typedarray_info(env, argv[1], &ta_type, &in_len, &in_data, nullptr, nullptr);
  if (ta_type != napi_float32_array)
    return throw_type_error(env, "replayGraphOnStream: input must be a Float32Array");

  int32_t stream_id = 0;
  if (napi_get_value_int32(env, argv[2], &stream_id) != napi_ok)
    return throw_type_error(env, "replayGraphOnStream: stream_id must be a number");

  napi_value out_ab;
  void* out_data = nullptr;
  size_t out_len = in_len;
  napi_create_arraybuffer(env, out_len * sizeof(float), &out_data, &out_ab);

  int rc = replayGraphOnStream(key_buf, (const float*)in_data, (int)in_len, (float*)out_data, (int)out_len, (int)stream_id);
  if (rc != 0) {
    char msg[128];
    snprintf(msg, sizeof(msg), "replayGraphOnStream failed: rc=%d", rc);
    return throw_error(env, msg);
  }
  napi_value result;
  napi_create_typedarray(env, napi_float32_array, out_len, out_ab, 0, &result);
  return result;
}

static napi_value CudaGraphCountWrapper(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result;
  napi_create_int32(env, cudaGraphCount(), &result);
  return result;
}

// ── Backend Info (P1.2) ─────────────────────────────────────────────
static napi_value GetBackendInfoWrapper(napi_env env, napi_callback_info info) {
  (void)info;

  napi_value obj;
  napi_create_object(env, &obj);

  // Addon version
  napi_value v_version;
  napi_create_string_utf8(env, "1.0.0", NAPI_AUTO_LENGTH, &v_version);
  napi_set_named_property(env, obj, "addon_version", v_version);

  // Build identity is useful for forensics, but a dirty source tree is not
  // represented by the commit alone.
#ifdef TENSORRT_BRIDGE_BUILD_COMMIT
  napi_value v_commit;
  napi_create_string_utf8(env, TENSORRT_BRIDGE_BUILD_COMMIT, NAPI_AUTO_LENGTH, &v_commit);
  napi_set_named_property(env, obj, "build_commit", v_commit);

#ifdef TENSORRT_BRIDGE_BUILD_DIRTY
  napi_value v_build_dirty;
  napi_create_int32(env, TENSORRT_BRIDGE_BUILD_DIRTY, &v_build_dirty);
#else
  napi_value v_build_dirty;
  napi_create_int32(env, -1, &v_build_dirty);
#endif
  napi_set_named_property(env, obj, "build_dirty", v_build_dirty);

#ifdef NDEBUG
  napi_value v_build_type;
  napi_create_string_utf8(env, "release", NAPI_AUTO_LENGTH, &v_build_type);
#else
  napi_value v_build_type;
  napi_create_string_utf8(env, "debug_or_unoptimized", NAPI_AUTO_LENGTH, &v_build_type);
#endif
  napi_set_named_property(env, obj, "build_type", v_build_type);
#else
  napi_value v_commit;
  napi_create_string_utf8(env, "unknown", NAPI_AUTO_LENGTH, &v_commit);
  napi_set_named_property(env, obj, "build_commit", v_commit);
#endif

  // LibTorch version
#if defined(TENSORRT_BRIDGE_LIBTORCH_VERSION)
  napi_value v_libtorch_version;
  napi_create_string_utf8(env, TENSORRT_BRIDGE_LIBTORCH_VERSION, NAPI_AUTO_LENGTH, &v_libtorch_version);
#else
  napi_value v_libtorch_version;
  napi_create_string_utf8(env, "not-linked", NAPI_AUTO_LENGTH, &v_libtorch_version);
#endif
  napi_set_named_property(env, obj, "libtorch_version", v_libtorch_version);

  // Runtime device facts come from a .cu translation unit; __CUDA_ARCH__ is
  // a compile-time kernel target, not the active device's compute capability.
  AtlasCudaRuntimeInfo runtime_info{};
  atlasGetCudaRuntimeInfo(&runtime_info);
  const int torch_cuda_available = checkCudaAvailable();

  napi_value v_cuda_available;
  napi_create_int32(env, torch_cuda_available, &v_cuda_available);
  napi_set_named_property(env, obj, "cuda_available", v_cuda_available);

  napi_value v_cuda_compiled;
  napi_create_int32(env, runtime_info.cuda_compiled, &v_cuda_compiled);
  napi_set_named_property(env, obj, "cuda_compiled", v_cuda_compiled);

  napi_value v_cuda_runtime_available;
  napi_create_int32(env, runtime_info.cuda_runtime_available, &v_cuda_runtime_available);
  napi_set_named_property(env, obj, "cuda_runtime_available", v_cuda_runtime_available);

  napi_value v_runtime_version;
  napi_create_int32(env, runtime_info.cuda_runtime_version, &v_runtime_version);
  napi_set_named_property(env, obj, "cuda_runtime_version", v_runtime_version);

  napi_value v_driver_version;
  napi_create_int32(env, runtime_info.cuda_driver_version, &v_driver_version);
  napi_set_named_property(env, obj, "cuda_driver_version", v_driver_version);

  napi_value v_device_index;
  napi_create_int32(env, runtime_info.device_index, &v_device_index);
  napi_set_named_property(env, obj, "cuda_device_index", v_device_index);

  napi_value v_device_name;
  napi_create_string_utf8(env, runtime_info.device_name, NAPI_AUTO_LENGTH, &v_device_name);
  napi_set_named_property(env, obj, "cuda_device_name", v_device_name);

  napi_value v_cuda_cap;
  napi_create_int32(env, runtime_info.compute_major * 10 + runtime_info.compute_minor, &v_cuda_cap);
  napi_set_named_property(env, obj, "cuda_compute_capability", v_cuda_cap);

  napi_value v_free_bytes;
  napi_create_double(env, static_cast<double>(runtime_info.free_bytes), &v_free_bytes);
  napi_set_named_property(env, obj, "cuda_free_bytes", v_free_bytes);

  napi_value v_total_bytes;
  napi_create_double(env, static_cast<double>(runtime_info.total_bytes), &v_total_bytes);
  napi_set_named_property(env, obj, "cuda_total_bytes", v_total_bytes);

  napi_value v_runtime_query_status;
  napi_create_int32(env, runtime_info.query_status, &v_runtime_query_status);
  napi_set_named_property(env, obj, "cuda_runtime_query_status", v_runtime_query_status);

  // LibTorch built flag
#if defined(SIMD_HAVE_LIBTORCH) && SIMD_HAVE_LIBTORCH
  napi_value v_libtorch_built;
  napi_create_int32(env, 1, &v_libtorch_built);
#else
  napi_value v_libtorch_built;
  napi_create_int32(env, 0, &v_libtorch_built);
#endif
  napi_set_named_property(env, obj, "libtorch_built", v_libtorch_built);

  // cuBLAS availability (compile-time detection)
#if defined(SIMD_HAVE_CUBLAS) && SIMD_HAVE_CUBLAS
  napi_value v_cublas;
  napi_create_int32(env, 1, &v_cublas);
#else
  napi_value v_cublas;
  napi_create_int32(env, 0, &v_cublas);
#endif
  napi_set_named_property(env, obj, "cublas_available", v_cublas);

#if defined(SIMD_HAVE_CUDNN) && SIMD_HAVE_CUDNN
  napi_value v_cudnn;
  napi_create_int32(env, 1, &v_cudnn);
#else
  napi_value v_cudnn;
  napi_create_int32(env, 0, &v_cudnn);
#endif
  napi_set_named_property(env, obj, "cudnn_available", v_cudnn);

#if defined(SIMD_HAVE_TENSORRT) && SIMD_HAVE_TENSORRT
  napi_value v_tensorrt;
  napi_create_int32(env, 1, &v_tensorrt);
#else
  napi_value v_tensorrt;
  napi_create_int32(env, 0, &v_tensorrt);
#endif
  napi_set_named_property(env, obj, "tensorrt_available", v_tensorrt);

  // Export presence is known at module initialization. The backend class is
  // derived from linked implementation + runtime capability; execution is
  // deliberately unobserved until P1.3 counters are wired.
  napi_value per_export_backend;
  napi_create_object(env, &per_export_backend);
  for (const auto& export_name : g_registered_exports) {
    const ExportBackendClassification classification =
      classifyExportBackend(export_name, runtime_info, torch_cuda_available != 0);
    napi_value backend_state;
    napi_create_object(env, &backend_state);
    napi_value backend_name;
    napi_create_string_utf8(env, classification.backend, NAPI_AUTO_LENGTH, &backend_name);
    napi_set_named_property(env, backend_state, "backend", backend_name);
    napi_value basis;
    napi_create_string_utf8(env, classification.basis, NAPI_AUTO_LENGTH, &basis);
    napi_set_named_property(env, backend_state, "basis", basis);
    napi_value execution_observed;
    napi_get_boolean(env, false, &execution_observed);
    napi_set_named_property(env, backend_state, "execution_observed", execution_observed);
    napi_set_named_property(env, per_export_backend, export_name.c_str(), backend_state);
  }
  napi_set_named_property(env, obj, "per_export_backend", per_export_backend);

  return obj;
}

static napi_value GetExecutionCountersWrapper(napi_env env, napi_callback_info info) {
  (void)info;
  std::uint64_t values[static_cast<std::size_t>(AtlasExecutionCounter::count)]{};
  atlasNativeCounterSnapshot(values, static_cast<std::size_t>(AtlasExecutionCounter::count));
  napi_value obj;
  napi_create_object(env, &obj);
  const char* names[] = {"cuda_execution", "cpu_fallback", "stub_invocation", "cuda_error_fallback", "oom_fallback"};
  for (std::size_t i = 0; i < static_cast<std::size_t>(AtlasExecutionCounter::count); ++i) {
    napi_value value;
    napi_create_double(env, static_cast<double>(values[i]), &value);
    napi_set_named_property(env, obj, names[i], value);
  }
  return obj;
}

static napi_value ResetExecutionCountersWrapper(napi_env env, napi_callback_info info) {
  (void)info;
  atlasNativeCounterReset();
  napi_value result;
  napi_get_undefined(env, &result);
  return result;
}

// ── Graph Search: BFS ────────────────────────────────────────────────
static napi_value GraphBFSWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "graphBFS(Int32Array rowPtr, Int32Array colIndices, startNode, maxNodes)");

  size_t row_len, col_len;
  void *row_data, *col_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &row_len, &row_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "rowPtr must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &col_len, &col_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "colIndices must be an Int32Array");

  int32_t start_node, max_nodes;
  napi_get_value_int32(env, argv[2], &start_node);
  napi_get_value_int32(env, argv[3], &max_nodes);

  if (row_len < 2 || max_nodes <= 0 || max_nodes > 4096)
    return throw_type_error(env, "Invalid graph dimensions or max_nodes budget");

  int32_t num_nodes = static_cast<int32_t>(row_len - 1);
  int32_t num_edges = static_cast<int32_t>(col_len);

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(max_nodes) * sizeof(int32_t), &out_data, &ab) != napi_ok)
    return throw_error(env, "graphBFS: allocation failed");

  int32_t out_count = 0;
  int rc = graphBFS(
      reinterpret_cast<const int32_t*>(row_data), num_nodes,
      reinterpret_cast<const int32_t*>(col_data), num_edges,
      start_node, max_nodes,
      reinterpret_cast<int32_t*>(out_data), max_nodes,
      &out_count
  );

  if (rc != GRAPH_SEARCH_SUCCESS) {
    if (rc == GRAPH_SEARCH_ERR_BUDGET_EXCEEDED) return throw_error(env, "BFS_BUDGET");
    return throw_error(env, "graphBFS failed");
  }

  napi_value result;
  napi_create_typedarray(env, napi_int32_array, out_count, ab, 0, &result);
  return result;
}

// ── Graph Search: BFS Extended ───────────────────────────────────────
static napi_value GraphBFSExtendedWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return throw_type_error(env, "graphBFSExtended(Int32Array rowPtr, Int32Array colIndices, startNode, [maxDepth], [maxVisited], [maxEdgesScanned])");

  size_t row_len, col_len;
  void *row_data, *col_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &row_len, &row_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "rowPtr must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &col_len, &col_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "colIndices must be an Int32Array");

  int32_t start_node;
  napi_get_value_int32(env, argv[2], &start_node);

  if (row_len < 2)
    return throw_type_error(env, "Invalid graph dimensions: rowPtr must have at least 2 elements");

  int32_t num_nodes = static_cast<int32_t>(row_len - 1);
  int32_t num_edges = static_cast<int32_t>(col_len);

  int32_t max_depth = 1000000;
  int32_t max_visited = num_nodes;
  double max_edges_double = 0.0;

  if (argc > 3) {
    napi_get_value_int32(env, argv[3], &max_depth);
  }
  if (argc > 4) {
    napi_get_value_int32(env, argv[4], &max_visited);
  }
  if (argc > 5) {
    napi_get_value_double(env, argv[5], &max_edges_double);
  }

  uint64_t max_edges_scanned = (max_edges_double > 0) ? static_cast<uint64_t>(max_edges_double) : 0;

  // Allocate typed arrays for results:
  // 1. visited: capacity max_visited
  void* visited_data;
  napi_value visited_ab;
  if (create_pooled_ab(env, static_cast<size_t>(max_visited) * sizeof(int32_t), &visited_data, &visited_ab) != napi_ok)
    return throw_error(env, "graphBFSExtended: visited allocation failed");

  // 2. distances: capacity num_nodes
  void* distances_data;
  napi_value distances_ab;
  if (create_pooled_ab(env, static_cast<size_t>(num_nodes) * sizeof(int32_t), &distances_data, &distances_ab) != napi_ok)
    return throw_error(env, "graphBFSExtended: distances allocation failed");

  // 3. predecessors: capacity num_nodes
  void* preds_data;
  napi_value preds_ab;
  if (create_pooled_ab(env, static_cast<size_t>(num_nodes) * sizeof(int32_t), &preds_data, &preds_ab) != napi_ok)
    return throw_error(env, "graphBFSExtended: predecessors allocation failed");

  int32_t visited_count = 0;
  int32_t truncated = 0;
  uint64_t edges_scanned = 0;

  int rc = graphBFSExtended(
      reinterpret_cast<const int32_t*>(row_data), num_nodes,
      reinterpret_cast<const int32_t*>(col_data), num_edges,
      start_node, max_depth, max_visited, max_edges_scanned,
      reinterpret_cast<int32_t*>(visited_data), &visited_count,
      reinterpret_cast<int32_t*>(distances_data),
      reinterpret_cast<int32_t*>(preds_data),
      &truncated, &edges_scanned
  );

  if (rc != GRAPH_SEARCH_SUCCESS) {
    return throw_error(env, "graphBFSExtended failed: invalid arguments or corrupted CSR layout");
  }

  napi_value visited_val, distances_val, preds_val;
  napi_create_typedarray(env, napi_int32_array, visited_count, visited_ab, 0, &visited_val);
  napi_create_typedarray(env, napi_int32_array, num_nodes, distances_ab, 0, &distances_val);
  napi_create_typedarray(env, napi_int32_array, num_nodes, preds_ab, 0, &preds_val);

  napi_value trunc_val, edges_val;
  napi_create_int32(env, truncated, &trunc_val);
  napi_create_double(env, static_cast<double>(edges_scanned), &edges_val);

  napi_value result_obj;
  napi_create_object(env, &result_obj);
  napi_set_named_property(env, result_obj, "visited", visited_val);
  napi_set_named_property(env, result_obj, "distances", distances_val);
  napi_set_named_property(env, result_obj, "predecessors", preds_val);
  napi_set_named_property(env, result_obj, "truncated", trunc_val);
  napi_set_named_property(env, result_obj, "edgesScanned", edges_val);

  return result_obj;
}

// ── Graph Search: A* ─────────────────────────────────────────────────
static napi_value GraphAStarWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value argv[7];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 7) return throw_type_error(env, "graphAStar(rowPtr, colIndices, edgeWeights, heuristics, start, goal, maxExpansions)");

  size_t row_len, col_len, w_len;
  void *row_data, *col_data, *w_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &row_len, &row_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "rowPtr must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &col_len, &col_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "colIndices must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[2], nullptr, &w_len, &w_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "edgeWeights must be a Float32Array");

  const float* h_ptr = nullptr;
  napi_valuetype h_type;
  napi_typeof(env, argv[3], &h_type);
  if (h_type == napi_object) {
    size_t h_len;
    void* h_data;
    if (napi_get_typedarray_info(env, argv[3], nullptr, &h_len, &h_data, nullptr, nullptr) == napi_ok) {
      h_ptr = reinterpret_cast<const float*>(h_data);
    }
  }

  int32_t start, goal, max_expansions;
  napi_get_value_int32(env, argv[4], &start);
  napi_get_value_int32(env, argv[5], &goal);
  napi_get_value_int32(env, argv[6], &max_expansions);

  if (row_len < 2 || max_expansions <= 0)
    return throw_type_error(env, "Invalid graph dimensions or max_expansions");

  int32_t num_nodes = static_cast<int32_t>(row_len - 1);
  int32_t num_edges = static_cast<int32_t>(col_len);

  std::vector<int32_t> temp_out(static_cast<size_t>(num_nodes));
  int32_t out_count = 0;
  int rc = graphAStar(
      reinterpret_cast<const int32_t*>(row_data), num_nodes,
      reinterpret_cast<const int32_t*>(col_data), num_edges,
      reinterpret_cast<const float*>(w_data),
      h_ptr, start, goal, max_expansions,
      temp_out.data(), num_nodes, &out_count
  );

  if (rc == GRAPH_SEARCH_ERR_HEURISTIC_INVALID) return throw_error(env, "ASTAR_HEURISTIC_INVALID");
  if (rc == GRAPH_SEARCH_ERR_EDGE_WEIGHT_INVALID) return throw_error(env, "ASTAR_EDGE_WEIGHT_INVALID");
  if (rc == GRAPH_SEARCH_ERR_BUDGET_EXCEEDED) return throw_error(env, "ASTAR_BUDGET");

  if (rc != GRAPH_SEARCH_SUCCESS || out_count == 0) {
    void* out_data;
    napi_value ab;
    create_pooled_ab(env, sizeof(int32_t), &out_data, &ab);
    napi_value result;
    napi_create_typedarray(env, napi_int32_array, 0, ab, 0, &result);
    return result;
  }

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(out_count) * sizeof(int32_t), &out_data, &ab) != napi_ok)
    return throw_error(env, "graphAStar: allocation failed");

  std::memcpy(out_data, temp_out.data(), static_cast<size_t>(out_count) * sizeof(int32_t));
  napi_value result;
  napi_create_typedarray(env, napi_int32_array, out_count, ab, 0, &result);
  return result;
}

// ── Graph Search: Greedy Best-First ──────────────────────────────────
static napi_value GraphGreedySearchWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 6) return throw_type_error(env, "graphGreedySearch(rowPtr, colIndices, heuristics, start, goal, maxExpansions)");

  size_t row_len, col_len, h_len;
  void *row_data, *col_data, *h_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &row_len, &row_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "rowPtr must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &col_len, &col_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "colIndices must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[2], nullptr, &h_len, &h_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "heuristics must be a Float32Array");

  int32_t start, goal, max_expansions;
  napi_get_value_int32(env, argv[3], &start);
  napi_get_value_int32(env, argv[4], &goal);
  napi_get_value_int32(env, argv[5], &max_expansions);

  if (row_len < 2 || max_expansions <= 0)
    return throw_type_error(env, "Invalid graph dimensions or max_expansions");

  int32_t num_nodes = static_cast<int32_t>(row_len - 1);
  int32_t num_edges = static_cast<int32_t>(col_len);

  std::vector<int32_t> temp_out(static_cast<size_t>(num_nodes));
  int32_t out_count = 0;
  int rc = graphGreedySearch(
      reinterpret_cast<const int32_t*>(row_data), num_nodes,
      reinterpret_cast<const int32_t*>(col_data), num_edges,
      reinterpret_cast<const float*>(h_data),
      start, goal, max_expansions,
      temp_out.data(), num_nodes, &out_count
  );

  if (rc == GRAPH_SEARCH_ERR_HEURISTIC_INVALID) return throw_error(env, "GREEDY_HEURISTIC_INVALID");
  if (rc == GRAPH_SEARCH_ERR_BUDGET_EXCEEDED) return throw_error(env, "GREEDY_BUDGET");

  if (rc != GRAPH_SEARCH_SUCCESS || out_count == 0) {
    void* out_data;
    napi_value ab;
    create_pooled_ab(env, sizeof(int32_t), &out_data, &ab);
    napi_value result;
    napi_create_typedarray(env, napi_int32_array, 0, ab, 0, &result);
    return result;
  }

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(out_count) * sizeof(int32_t), &out_data, &ab) != napi_ok)
    return throw_error(env, "graphGreedySearch: allocation failed");

  std::memcpy(out_data, temp_out.data(), static_cast<size_t>(out_count) * sizeof(int32_t));
  napi_value result;
  napi_create_typedarray(env, napi_int32_array, out_count, ab, 0, &result);
  return result;
}

// ── AST Linked-List Traversal ────────────────────────────────────────
static napi_value TraverseAstLinkedListWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 5) return throw_type_error(env, "traverseAstLinkedList(firstChild, nextSibling, startNode, maxDepth, maxNodes)");

  size_t fc_len, ns_len;
  void *fc_data, *ns_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &fc_len, &fc_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "firstChild must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &ns_len, &ns_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "nextSibling must be an Int32Array");

  int32_t start_node, max_depth, max_nodes;
  napi_get_value_int32(env, argv[2], &start_node);
  napi_get_value_int32(env, argv[3], &max_depth);
  napi_get_value_int32(env, argv[4], &max_nodes);

  if (fc_len != ns_len || max_nodes <= 0)
    return throw_type_error(env, "Mismatched AST arrays or invalid max_nodes");

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(max_nodes) * sizeof(int32_t), &out_data, &ab) != napi_ok)
    return throw_error(env, "traverseAstLinkedList: allocation failed");

  int32_t out_count = 0;
  int rc = traverseAstLinkedList(
      reinterpret_cast<const int32_t*>(fc_data),
      reinterpret_cast<const int32_t*>(ns_data),
      static_cast<int32_t>(fc_len),
      start_node, max_depth,
      reinterpret_cast<int32_t*>(out_data), max_nodes,
      &out_count
  );

  if (rc != GRAPH_SEARCH_SUCCESS) return throw_error(env, "traverseAstLinkedList failed");

  napi_value result;
  napi_create_typedarray(env, napi_int32_array, out_count, ab, 0, &result);
  return result;
}

// ── Decision Tree & Forest Predict ───────────────────────────────────
static napi_value ForestPredictWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value argv[9];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 9) return throw_type_error(env, "forestPredict(features, nRows, nCols, featureIndices, thresholds, leftChildren, rightChildren, leafValues, treeRoots)");

  size_t feat_len, fi_len, th_len, lc_len, rc_len, lv_len, tr_len;
  void *feat_data, *fi_data, *th_data, *lc_data, *rc_data, *lv_data, *tr_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &feat_len, &feat_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "features must be a Float32Array");

  int32_t n_rows, n_cols;
  napi_get_value_int32(env, argv[1], &n_rows);
  napi_get_value_int32(env, argv[2], &n_cols);

  if (napi_get_typedarray_info(env, argv[3], nullptr, &fi_len, &fi_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "featureIndices must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[4], nullptr, &th_len, &th_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "thresholds must be a Float32Array");
  if (napi_get_typedarray_info(env, argv[5], nullptr, &lc_len, &lc_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "leftChildren must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[6], nullptr, &rc_len, &rc_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "rightChildren must be an Int32Array");
  if (napi_get_typedarray_info(env, argv[7], nullptr, &lv_len, &lv_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "leafValues must be a Float32Array");
  if (napi_get_typedarray_info(env, argv[8], nullptr, &tr_len, &tr_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "treeRoots must be an Int32Array");

  if (fi_len != th_len || fi_len != lc_len || fi_len != rc_len || fi_len != lv_len) {
    return throw_type_error(env, "Tree node parameter array lengths must match");
  }

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(n_rows) * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "forestPredict: allocation failed");

  int rc = forestPredict(
      reinterpret_cast<const float*>(feat_data), n_rows, n_cols,
      reinterpret_cast<const int32_t*>(fi_data),
      reinterpret_cast<const float*>(th_data),
      reinterpret_cast<const int32_t*>(lc_data),
      reinterpret_cast<const int32_t*>(rc_data),
      reinterpret_cast<const float*>(lv_data),
      static_cast<int32_t>(fi_len),
      reinterpret_cast<const int32_t*>(tr_data),
      static_cast<int32_t>(tr_len),
      reinterpret_cast<float*>(out_data), n_rows
  );

  if (rc != TREE_ENSEMBLE_SUCCESS) return throw_error(env, "forestPredict failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, n_rows, ab, 0, &result);
  return result;
}

// ── Manifold: SLERP Embeddings ───────────────────────────────────────
static napi_value SlerpEmbeddingsWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return throw_type_error(env, "slerpEmbeddings(Float32Array v1, Float32Array v2, float t)");

  size_t v1_len, v2_len;
  void *v1_data, *v2_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &v1_len, &v1_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "v1 must be a Float32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &v2_len, &v2_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "v2 must be a Float32Array");

  if (v1_len != v2_len || v1_len == 0)
    return throw_type_error(env, "v1 and v2 must have matching non-zero lengths");

  double t_val;
  napi_get_value_double(env, argv[2], &t_val);

  int32_t dim = static_cast<int32_t>(v1_len);
  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(dim) * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "slerpEmbeddings: allocation failed");

  int rc = slerpEmbeddings(
      reinterpret_cast<const float*>(v1_data),
      reinterpret_cast<const float*>(v2_data),
      static_cast<float>(t_val),
      dim,
      reinterpret_cast<float*>(out_data),
      dim
  );

  if (rc != MANIFOLD_INTERP_SUCCESS) return throw_error(env, "slerpEmbeddings failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, dim, ab, 0, &result);
  return result;
}

// ── Manifold: 4D RBF Interpolation ───────────────────────────────────
static napi_value ManifoldInterpolate4DWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 5) return throw_type_error(env, "manifoldInterpolate4D(Float32Array coords4D, Float32Array embeddings, int32_t n, int32_t dim, Float32Array query4D, [float epsilon])");

  size_t c_len, e_len, q_len;
  void *c_data, *e_data, *q_data;
  if (napi_get_typedarray_info(env, argv[0], nullptr, &c_len, &c_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "coords4D must be a Float32Array");
  if (napi_get_typedarray_info(env, argv[1], nullptr, &e_len, &e_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "embeddings must be a Float32Array");

  int32_t n, dim;
  napi_get_value_int32(env, argv[2], &n);
  napi_get_value_int32(env, argv[3], &dim);

  if (napi_get_typedarray_info(env, argv[4], nullptr, &q_len, &q_data, nullptr, nullptr) != napi_ok)
    return throw_type_error(env, "query4D must be a Float32Array");

  if (c_len < static_cast<size_t>(n) * 4 || e_len < static_cast<size_t>(n) * static_cast<size_t>(dim) || q_len < 4) {
    return throw_type_error(env, "Array dimension mismatch for 4D manifold interpolation");
  }

  double eps_val = 2.0;
  if (argc > 5) {
    napi_get_value_double(env, argv[5], &eps_val);
  }

  void* out_data;
  napi_value ab;
  if (create_pooled_ab(env, static_cast<size_t>(dim) * sizeof(float), &out_data, &ab) != napi_ok)
    return throw_error(env, "manifoldInterpolate4D: allocation failed");

  int rc = manifoldInterpolate4D(
      reinterpret_cast<const float*>(c_data),
      reinterpret_cast<const float*>(e_data),
      n, dim,
      reinterpret_cast<const float*>(q_data),
      static_cast<float>(eps_val),
      reinterpret_cast<float*>(out_data),
      dim
  );

  if (rc != MANIFOLD_INTERP_SUCCESS) return throw_error(env, "manifoldInterpolate4D failed");

  napi_value result;
  napi_create_typedarray(env, napi_float32_array, dim, ab, 0, &result);
  return result;
}

// ── NES LUT Filter (NLUT-07 / CPU-AVX2-01) ───────────────────────────

static napi_value NesLutSupportsAvx2Wrapper(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result;
  napi_create_int32(env, nes_lut_runtime_supports_avx2() ? 1 : 0, &result);
  return result;
}

static napi_value MatchNesLutMaskWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) {
    return throw_type_error(env, "Expected (lut: Uint8Array, allowed: Uint8Array, forceScalar?: number, out?: Uint32Array)");
  }

  napi_typedarray_type lut_type, allowed_type;
  size_t lut_len = 0, allowed_len = 0;
  void* lut_data = nullptr;
  void* allowed_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &lut_type, &lut_len, &lut_data, nullptr, nullptr) != napi_ok ||
      lut_type != napi_uint8_array) {
    return throw_type_error(env, "lut must be a Uint8Array");
  }
  if (napi_get_typedarray_info(env, argv[1], &allowed_type, &allowed_len, &allowed_data, nullptr, nullptr) != napi_ok ||
      allowed_type != napi_uint8_array) {
    return throw_type_error(env, "allowed must be a Uint8Array");
  }

  if (allowed_len == 0 || allowed_len > nes_lut::kMaxAllowed) {
    return throw_type_error(env, "NES_LUT_ALLOWED_COUNT_INVALID");
  }
  const auto* allowed_ptr = reinterpret_cast<const std::uint8_t*>(allowed_data);
  if (!nes_lut::valid_allowed(allowed_ptr, allowed_len)) {
    return throw_type_error(env, "NES_LUT_ALLOWED_DUPLICATE");
  }

  int32_t force_scalar = 0;
  if (argc >= 3) {
    napi_valuetype t3;
    if (napi_typeof(env, argv[2], &t3) == napi_ok && t3 == 2 /* napi_number */) {
      napi_get_value_int32(env, argv[2], &force_scalar);
    }
  }

  const size_t words = (lut_len + 31) / 32;
  std::uint32_t* out_ptr = nullptr;
  napi_value result = nullptr;
  bool has_caller_out = false;

  if (argc >= 4) {
    napi_typedarray_type out_type;
    size_t out_len = 0;
    void* caller_out = nullptr;
    if (napi_get_typedarray_info(env, argv[3], &out_type, &out_len, &caller_out, nullptr, nullptr) == napi_ok &&
        out_type == napi_uint32_array && out_len >= words) {
      has_caller_out = true;
      out_ptr = reinterpret_cast<std::uint32_t*>(caller_out);
      result = argv[3];
    }
  }

  if (words == 0) {
    if (has_caller_out) return result;
    void* dummy_out = nullptr;
    napi_value ab;
    if (create_pooled_ab(env, sizeof(std::uint32_t), &dummy_out, &ab) != napi_ok) {
      return throw_error(env, "matchNesLutMask: allocation failed");
    }
    napi_create_typedarray(env, napi_uint32_array, 0, ab, 0, &result);
    return result;
  }

  if (!has_caller_out) {
    const size_t alloc_bytes = words * sizeof(std::uint32_t);
    void* out_data = nullptr;
    napi_value ab;
    if (create_pooled_ab(env, alloc_bytes, &out_data, &ab) != napi_ok) {
      return throw_error(env, "matchNesLutMask: allocation failed");
    }
    out_ptr = reinterpret_cast<std::uint32_t*>(out_data);
    napi_create_typedarray(env, napi_uint32_array, words, ab, 0, &result);
  }

  const auto* lut_ptr = reinterpret_cast<const std::uint8_t*>(lut_data);
  const bool use_avx2 = !force_scalar && (lut_len >= 1024) && nes_lut_runtime_supports_avx2();
  const bool ok = use_avx2
    ? nes_lut_match_mask_avx2_tu(lut_ptr, lut_len, allowed_ptr, allowed_len, out_ptr)
    : nes_lut::match_mask_scalar(lut_ptr, lut_len, allowed_ptr, allowed_len, out_ptr);

  if (!ok) {
    return throw_error(env, "matchNesLutMask failed");
  }

  return result;
}

static bool read_size_value(napi_env env, napi_value value, size_t* out, bool allow_zero) {
  double number = 0.0;
  if (napi_get_value_double(env, value, &number) != napi_ok ||
      !std::isfinite(number) || number < (allow_zero ? 0.0 : 1.0) ||
      number > 9007199254740991.0 ||
      number > static_cast<double>(std::numeric_limits<size_t>::max()) ||
      std::floor(number) != number) {
    return false;
  }
  *out = static_cast<size_t>(number);
  return true;
}

// The kernel uses unaligned AVX2 loads/stores, so valid Float32Array views do
// not need 32-byte base alignment. N-API returns the view's adjusted data
// pointer, preserving TypedArray byte offsets. This call is synchronous: the
// backing stores remain rooted by the JS arguments for the duration of the call.
static bool tryMrlPrefixRenormViaAtlasCAbi(
    const float* input_data,
    size_t rows,
    size_t input_dim,
    size_t output_dim,
    float* output_data,
    int32_t* out_rc) {
  const std::string backend_path = getAtlasNativeBackendPath();
  if (backend_path.empty() || rows == 0 || input_dim == 0 || output_dim == 0) return false;
  if (output_dim > UINT32_MAX) return false;

  AtlasLoadedBackendV1 be;
  if (atlas_load_backend_by_path_v1(backend_path.c_str(), &be) != ATLAS_STATUS_OK) return false;
  if (!atlas_vtable_has_mrl_prefix_renorm_v1(&be.vtable)) {
    atlas_unload_backend_v1(&be);
    return false;
  }

  const uint32_t abi_ver = be.vtable.abi_version;
  const uint64_t in_bytes = static_cast<uint64_t>(rows) * static_cast<uint64_t>(input_dim) * sizeof(float);
  const uint64_t out_bytes = static_cast<uint64_t>(rows) * static_cast<uint64_t>(output_dim) * sizeof(float);
  AtlasConfigV1 cfg = {
    static_cast<uint32_t>(sizeof(AtlasConfigV1)), abi_ver,
    ATLAS_DEVICE_CPU_HOST, 0u, 1u, /*deterministic_required=*/1u,
    in_bytes + out_bytes + (64ull * 1024ull * 1024ull)
  };
  AtlasContextHandle ctx = nullptr;
  AtlasStatusRecordV1 st{};
  if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
    atlas_unload_backend_v1(&be);
    return false;
  }

  AtlasTensorViewV1 in_view = {
    static_cast<uint32_t>(sizeof(AtlasTensorViewV1)), abi_ver,
    ATLAS_DTYPE_F32, ATLAS_DEVICE_CPU_HOST, ATLAS_LAYOUT_CONTIGUOUS,
    ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY,
    2u, static_cast<uint32_t>(alignof(float)),
    in_bytes,
    input_data,
    { static_cast<int64_t>(rows), static_cast<int64_t>(input_dim), 0, 0 },
    { static_cast<int64_t>(input_dim), 1, 0, 0 }
  };

  *out_rc = be.vtable.mrl_prefix_renorm_f32(
      ctx, &in_view, static_cast<uint32_t>(output_dim), output_data, out_bytes, &st);
  atlas_backend_destroy_context_v1(&be, ctx);
  atlas_unload_backend_v1(&be);
  return true;
}

static napi_value MrlPrefixRenormF32Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) {
    return throw_type_error(env, "mrlPrefixRenormF32(input, rows, inputDim, outputDim, output?)");
  }

  napi_typedarray_type input_type;
  size_t input_len = 0;
  void* input_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &input_type, &input_len, &input_data, nullptr, nullptr) != napi_ok ||
      input_type != napi_float32_array) {
    return throw_type_error(env, "input must be a Float32Array");
  }

  size_t rows = 0, input_dim = 0, output_dim = 0;
  if (!read_size_value(env, argv[1], &rows, true) ||
      !read_size_value(env, argv[2], &input_dim, false) ||
      !read_size_value(env, argv[3], &output_dim, false) ||
      output_dim > input_dim || rows > std::numeric_limits<size_t>::max() / input_dim ||
      input_len < rows * input_dim || rows > std::numeric_limits<size_t>::max() / output_dim ||
      rows * output_dim > std::numeric_limits<size_t>::max() / sizeof(float)) {
    return throw_type_error(env, "invalid MRL row/dimension values or insufficient input length");
  }

  const size_t output_len = rows * output_dim;
  float* output_data = nullptr;
  napi_value output_array = nullptr;
  napi_value output_buffer = nullptr;
  if (argc >= 5) {
    napi_typedarray_type output_type;
    size_t supplied_output_len = 0;
    void* supplied_output_data = nullptr;
    if (napi_get_typedarray_info(env, argv[4], &output_type, &supplied_output_len, &supplied_output_data, nullptr, nullptr) != napi_ok ||
        output_type != napi_float32_array || supplied_output_len < output_len) {
      return throw_type_error(env, "output must be a sufficiently large Float32Array");
    }
    output_data = static_cast<float*>(supplied_output_data);
    output_array = argv[4];
  } else {
    void* raw_output = nullptr;
    if (create_pooled_ab(env, output_len * sizeof(float), &raw_output, &output_buffer) != napi_ok ||
        napi_create_typedarray(env, napi_float32_array, output_len, output_buffer, 0, &output_array) != napi_ok) {
      return throw_error(env, "mrlPrefixRenormF32 output allocation failed");
    }
    output_data = static_cast<float*>(raw_output);
  }

  int32_t cabi_rc = ATLAS_STATUS_OK;
  if (tryMrlPrefixRenormViaAtlasCAbi(
          static_cast<const float*>(input_data), rows, input_dim, output_dim, output_data, &cabi_rc)) {
    if (cabi_rc != ATLAS_STATUS_OK) {
      return throw_error(env, "MRL_PREFIX_C_ABI_FAILED");
    }
    return output_array;
  }

  const int status = mrl_prefix_renorm_f32(static_cast<const float*>(input_data), rows, input_dim, output_dim, output_data);
  if (status != MRL_OK) {
    if (status == MRL_ERR_UNSUPPORTED_HARDWARE) return throw_error(env, "MRL_AVX2_FMA_OS_STATE_UNAVAILABLE");
    if (status == MRL_ERR_ZERO_NORM) return throw_error(env, "MRL_PREFIX_ZERO_OR_NONFINITE_NORM");
    if (status == MRL_ERR_SIZE_OVERFLOW) return throw_error(env, "MRL_PREFIX_SIZE_OVERFLOW");
    if (status == MRL_ERR_ALLOCATION) return throw_error(env, "MRL_PREFIX_SCRATCH_ALLOCATION_FAILED");
    if (status == MRL_ERR_OVERLAP) return throw_error(env, "MRL_PREFIX_PARTIAL_BUFFER_OVERLAP");
    return throw_error(env, "MRL_PREFIX_RENORM_FAILED");
  }
  return output_array;
}

static bool tryNesLutFilterMaskViaAtlasCAbi(
    const uint8_t* lut,
    size_t lut_len,
    uint16_t domain_mask,
    uint32_t* output,
    size_t* out_matched) {
  const std::string backend_path = getAtlasNativeBackendPath();
  if (backend_path.empty()) return false;
  AtlasLoadedBackendV1 be;
  if (atlas_load_backend_by_path_v1(backend_path.c_str(), &be) != ATLAS_STATUS_OK) return false;
  if (!atlas_vtable_has_nes_lut_filter_mask_v1(&be.vtable)) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  const uint32_t abi_ver = be.vtable.abi_version;
  AtlasConfigV1 cfg = {
    static_cast<uint32_t>(sizeof(AtlasConfigV1)), abi_ver,
    ATLAS_DEVICE_CPU_HOST, 0u, 1u, 1u,
    static_cast<uint64_t>(lut_len) * (sizeof(uint8_t) + sizeof(uint32_t)) + (64ull * 1024ull * 1024ull)
  };
  AtlasContextHandle ctx = nullptr;
  AtlasStatusRecordV1 st{};
  if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  uint64_t matched64 = 0u;
  const int32_t rc = be.vtable.nes_lut_filter_mask(
      ctx, lut, static_cast<uint64_t>(lut_len), domain_mask,
      output, static_cast<uint64_t>(lut_len), &matched64, &st);
  atlas_backend_destroy_context_v1(&be, ctx);
  atlas_unload_backend_v1(&be);
  if (rc != ATLAS_STATUS_OK) return false;
  *out_matched = static_cast<size_t>(matched64);
  return true;
}

// Returns original candidate positions into the caller's frozen ordinal map;
// it does not create or reinterpret canonical identities.
static napi_value NesLutFilterMaskNative(napi_env env, napi_callback_info info, int dispatch_mode) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) return throw_type_error(env, "nesLutFilterMask(lut: Uint8Array, domainMask: integer)");

  napi_typedarray_type lut_type;
  size_t lut_len = 0;
  void* lut_data = nullptr;
  if (napi_get_typedarray_info(env, argv[0], &lut_type, &lut_len, &lut_data, nullptr, nullptr) != napi_ok ||
      lut_type != napi_uint8_array) {
    return throw_type_error(env, "lut must be a Uint8Array");
  }

  double raw_mask = 0.0;
  if (napi_get_value_double(env, argv[1], &raw_mask) != napi_ok || !std::isfinite(raw_mask) ||
      raw_mask < 0.0 || raw_mask > 65535.0 || std::floor(raw_mask) != raw_mask) {
    return throw_type_error(env, "domainMask must be a uint16 integer");
  }

  if (lut_len > static_cast<size_t>(std::numeric_limits<uint32_t>::max()) + 1 ||
      lut_len > std::numeric_limits<size_t>::max() / sizeof(uint32_t)) {
    return throw_type_error(env, "NES LUT output size overflow");
  }
  const size_t output_bytes = lut_len * sizeof(uint32_t);
  void* raw_output = nullptr;
  napi_value output_buffer = nullptr;
  napi_value result = nullptr, indices = nullptr, count_value = nullptr, backend_value = nullptr;
  if (create_pooled_ab(env, output_bytes, &raw_output, &output_buffer) != napi_ok) {
    return throw_error(env, "nesLutFilterMask output allocation failed");
  }

  size_t matched = 0;
  NesLutFilterStatus status;
  const auto* lut = static_cast<const uint8_t*>(lut_data);
  auto* output = static_cast<uint32_t*>(raw_output);
  const uint16_t domain_mask = static_cast<uint16_t>(raw_mask);
  const char* backend_label = "scalar";
  if (dispatch_mode == 2 && tryNesLutFilterMaskViaAtlasCAbi(lut, lut_len, domain_mask, output, &matched)) {
    status = NES_LUT_FILTER_OK;
    backend_label = "atlas_c_abi";
  } else {
    const bool use_avx2 = dispatch_mode == 1 || (dispatch_mode == 2 && nes_lut_cpu_supports_avx2());
    if (use_avx2) {
      status = nes_lut_filter_mask_avx2(lut, lut_len, domain_mask, output, lut_len, &matched);
      backend_label = "avx2";
    } else {
      status = nes_lut_filter_mask_scalar(lut, lut_len, domain_mask, output, lut_len, &matched);
      backend_label = "scalar";
    }
  }
  if (status != NES_LUT_FILTER_OK) {
    return throw_error(env, status == NES_LUT_FILTER_ERR_UNSUPPORTED_HARDWARE
      ? "NES_LUT_AVX2_OS_STATE_UNAVAILABLE"
      : "NES_LUT_FILTER_FAILED");
  }

  if (napi_create_typedarray(env, napi_uint32_array, matched, output_buffer, 0, &indices) != napi_ok ||
      napi_create_object(env, &result) != napi_ok ||
      napi_create_double(env, static_cast<double>(matched), &count_value) != napi_ok ||
      napi_create_string_utf8(env, backend_label, NAPI_AUTO_LENGTH, &backend_value) != napi_ok) {
    return throw_error(env, "nesLutFilterMask result allocation failed");
  }
  napi_set_named_property(env, result, "indices", indices);
  napi_set_named_property(env, result, "count", count_value);
  napi_set_named_property(env, result, "backend", backend_value);
  return result;
}

static napi_value NesLutFilterMaskScalarWrapper(napi_env env, napi_callback_info info) {
  return NesLutFilterMaskNative(env, info, 0);
}

static napi_value NesLutFilterMaskAvx2Wrapper(napi_env env, napi_callback_info info) {
  return NesLutFilterMaskNative(env, info, 1);
}

static napi_value NesLutFilterMaskDispatchWrapper(napi_env env, napi_callback_info info) {
  return NesLutFilterMaskNative(env, info, 2);
}

// ── rotate4dQuaternions(vectors4d, qL4, qR4, n, inverse?, forceScalar?, backendOverride?) ──
static bool tryRotate4dViaAtlasCAbi(
    const float* input,
    const float* ql,
    const float* qr,
    int32_t n,
    float* output) {
  const std::string backend_path = getAtlasNativeBackendPath();
  if (backend_path.empty() || n <= 0) return false;
  AtlasLoadedBackendV1 be;
  if (atlas_load_backend_by_path_v1(backend_path.c_str(), &be) != ATLAS_STATUS_OK) return false;
  if (!atlas_vtable_has_rotate4d_quaternions_v1(&be.vtable)) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  const uint32_t abi_ver = be.vtable.abi_version;
  AtlasConfigV1 cfg = {
    static_cast<uint32_t>(sizeof(AtlasConfigV1)), abi_ver,
    ATLAS_DEVICE_CPU_HOST, 0u, 1u, 1u,
    static_cast<uint64_t>(n) * 4ull * sizeof(float) * 2ull + (64ull * 1024ull * 1024ull)
  };
  AtlasContextHandle ctx = nullptr;
  AtlasStatusRecordV1 st{};
  if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  const int32_t rc = be.vtable.rotate4d_quaternions(
      ctx, input, ql, qr, static_cast<uint32_t>(n), output, &st);
  atlas_backend_destroy_context_v1(&be, ctx);
  atlas_unload_backend_v1(&be);
  return rc == ATLAS_STATUS_OK;
}

static bool tryHammingRangeFilterViaAtlasCAbi(
    const std::uint32_t* qw,
    const std::uint32_t* cw,
    int32_t n,
    int32_t wpr,
    int32_t max_dist,
    std::vector<int32_t>* hit_idx,
    std::vector<int32_t>* hit_dist) {
  const std::string backend_path = getAtlasNativeBackendPath();
  if (backend_path.empty()) return false;
  AtlasLoadedBackendV1 be;
  if (atlas_load_backend_by_path_v1(backend_path.c_str(), &be) != ATLAS_STATUS_OK) return false;
  if (!atlas_vtable_has_hamming_range_filter_v1(&be.vtable)) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  const uint32_t abi_ver = be.vtable.abi_version;
  AtlasConfigV1 cfg = {
    static_cast<uint32_t>(sizeof(AtlasConfigV1)), abi_ver,
    ATLAS_DEVICE_CPU_HOST, 0u, 1u, 1u,
    static_cast<uint64_t>(n) * static_cast<uint64_t>(wpr) * sizeof(uint32_t) + (64ull * 1024ull * 1024ull)
  };
  AtlasContextHandle ctx = nullptr;
  AtlasStatusRecordV1 st{};
  if (atlas_backend_create_context_v1(&be, &cfg, &ctx, &st) != ATLAS_STATUS_OK) {
    atlas_unload_backend_v1(&be);
    return false;
  }
  hit_idx->resize(static_cast<size_t>(n));
  hit_dist->resize(static_cast<size_t>(n));
  uint32_t matched = 0u;
  const int32_t rc = be.vtable.hamming_range_filter(
      ctx, qw, cw, static_cast<uint32_t>(n), static_cast<uint32_t>(wpr),
      static_cast<uint32_t>(max_dist),
      n > 0 ? hit_idx->data() : nullptr,
      n > 0 ? hit_dist->data() : nullptr,
      static_cast<uint32_t>(n), &matched, &st);
  atlas_backend_destroy_context_v1(&be, ctx);
  atlas_unload_backend_v1(&be);
  if (rc != ATLAS_STATUS_OK) {
    hit_idx->clear();
    hit_dist->clear();
    return false;
  }
  hit_idx->resize(static_cast<size_t>(matched));
  hit_dist->resize(static_cast<size_t>(matched));
  return true;
}

static napi_value Rotate4dQuaternionsWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value argv[7];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return throw_type_error(env, "rotate4dQuaternions(vectors4d, qL4, qR4, n, inverse?, forceScalar?, backendOverride?)");

  napi_typedarray_type vt, lt, rt;
  size_t vlen = 0, llen = 0, rlen = 0;
  void *vd = nullptr, *ld = nullptr, *rd = nullptr;
  int32_t n = 0;
  int32_t inverse_flag = 0, scalar_flag = 0, backend_override = 0;
  const bool inverse = (argc >= 5 && napi_get_value_int32(env, argv[4], &inverse_flag) == napi_ok && inverse_flag != 0);
  const bool force_scalar = (argc >= 6 && napi_get_value_int32(env, argv[5], &scalar_flag) == napi_ok && scalar_flag != 0);
  if (argc >= 7 && napi_get_value_int32(env, argv[6], &backend_override) != napi_ok) return throw_type_error(env,"rotate4dQuaternions: backendOverride must be 0, 1, 2, or 3");
  if (force_scalar) backend_override=1;
  if (backend_override<0 || backend_override>3) return throw_type_error(env,"rotate4dQuaternions: backendOverride must be 0, 1, 2, or 3");
  if (napi_get_typedarray_info(env, argv[0], &vt, &vlen, &vd, nullptr, nullptr) != napi_ok || vt != napi_float32_array ||
      napi_get_typedarray_info(env, argv[1], &lt, &llen, &ld, nullptr, nullptr) != napi_ok || lt != napi_float32_array ||
      napi_get_typedarray_info(env, argv[2], &rt, &rlen, &rd, nullptr, nullptr) != napi_ok || rt != napi_float32_array ||
      napi_get_value_int32(env, argv[3], &n) != napi_ok || n < 0 || llen < 4 || rlen < 4 ||
      vlen < static_cast<size_t>(n) * 4) {
    return throw_type_error(env, "rotate4dQuaternions: invalid Float32Array or n");
  }
  void* out_ptr = nullptr;
  napi_value out_ab, out_ta;
  const size_t out_count = static_cast<size_t>(n) * 4;
  if (create_pooled_ab(env, std::max<size_t>(1, out_count) * sizeof(float), &out_ptr, &out_ab) != napi_ok) {
    return throw_error(env, "rotate4dQuaternions: allocation failed");
  }
  if (n > 0) {
    const float* lraw = static_cast<const float*>(ld);
    const float* rraw = static_cast<const float*>(rd);
    double lnorm=0.0,rnorm=0.0;
    for(int i=0;i<4;++i) {
      if(!std::isfinite(lraw[i]) || !std::isfinite(rraw[i])) return throw_type_error(env,"rotate4dQuaternions: quaternion must be finite");
      lnorm+=static_cast<double>(lraw[i])*lraw[i]; rnorm+=static_cast<double>(rraw[i])*rraw[i];
    }
    if(std::abs(lnorm-1.0)>1e-4 || std::abs(rnorm-1.0)>1e-4) return throw_type_error(env,"rotate4dQuaternions: SO4 quaternions must be unit length");
    const float* ql=lraw; const float* qr=rraw; float ql_inv[4],qr_inv[4];
    if (inverse) {
      ql_inv[0]=lraw[0]; qr_inv[0]=rraw[0];
      for(int i=1;i<4;++i){ ql_inv[i]=-lraw[i]; qr_inv[i]=-rraw[i]; }
      ql=ql_inv; qr=qr_inv;
    }
    const float* input=static_cast<const float*>(vd); float* output=static_cast<float*>(out_ptr);
    if(backend_override==1) rotate4d_quaternions_scalar_reference(input,ql,qr,n,output);
    else if(backend_override==2) {
      if(!nes_lut_runtime_supports_avx2()) return throw_error(env,"rotate4dQuaternions: AVX2 backend unavailable");
      rotate4d_quaternions_avx2_tu(input,ql,qr,n,output);
    } else if(backend_override==3) {
      if(!nes_lut_runtime_supports_avx512f()) return throw_error(env,"rotate4dQuaternions: AVX512F backend unavailable");
      rotate4d_quaternions_avx512_tu(input,ql,qr,n,output);
    } else if(tryRotate4dViaAtlasCAbi(input,ql,qr,n,output)) {
      /* executed via AtlasNativeCAbiV1 v1.2 */
    } else if(nes_lut_runtime_supports_avx512f()) rotate4d_quaternions_avx512_tu(input,ql,qr,n,output);
    else if(nes_lut_runtime_supports_avx2()) rotate4d_quaternions_avx2_tu(input,ql,qr,n,output);
    else rotate4d_quaternions_scalar_reference(input,ql,qr,n,output);
  }
  napi_create_typedarray(env, napi_float32_array, out_count, out_ab, 0, &out_ta);
  return out_ta;
}

static napi_value Rotate4dBackendInfoWrapper(napi_env env, napi_callback_info) {
  napi_value result, backend, avx2, avx512;
  napi_create_object(env,&result);
  const char* name=nes_lut_runtime_supports_avx512f()?"AVX512F":(nes_lut_runtime_supports_avx2()?"AVX2":"SCALAR");
  napi_create_string_utf8(env,name,NAPI_AUTO_LENGTH,&backend);
  napi_create_int32(env,nes_lut_runtime_supports_avx2()?1:0,&avx2);
  napi_create_int32(env,nes_lut_runtime_supports_avx512f()?1:0,&avx512);
  napi_set_named_property(env,result,"backend",backend);
  napi_set_named_property(env,result,"avx2Capable",avx2);
  napi_set_named_property(env,result,"avx512fCapable",avx512);
  return result;
}

// ── hilbert4dEncode(coords4d, n, bitsPerDim) -> Uint32Array[n*2] ─────
static napi_value Hilbert4dEncodeWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return throw_type_error(env, "hilbert4dEncode(coords4d, n, bitsPerDim)");

  napi_typedarray_type ct;
  size_t clen = 0;
  void* cd = nullptr;
  int32_t n = 0, bits = 0;
  if (napi_get_typedarray_info(env, argv[0], &ct, &clen, &cd, nullptr, nullptr) != napi_ok || ct != napi_uint32_array ||
      napi_get_value_int32(env, argv[1], &n) != napi_ok || n < 0 ||
      napi_get_value_int32(env, argv[2], &bits) != napi_ok || bits < 1 || bits > 16 ||
      clen < static_cast<size_t>(n) * 4) {
    return throw_type_error(env, "hilbert4dEncode: invalid Uint32Array, n, or bitsPerDim (1..16)");
  }

  void* out_ptr = nullptr;
  napi_value out_ab, out_ta;
  const size_t out_count = static_cast<size_t>(n) * 2;
  if (create_pooled_ab(env, std::max<size_t>(1, out_count) * sizeof(std::uint32_t), &out_ptr, &out_ab) != napi_ok) {
    return throw_error(env, "hilbert4dEncode: allocation failed");
  }
  const auto* coords = static_cast<const std::uint32_t*>(cd);
  auto* out = static_cast<std::uint32_t*>(out_ptr);
  const std::uint32_t coord_mask = (bits == 16) ? 0xFFFFu : ((1u << bits) - 1u);

  for (int32_t idx = 0; idx < n; ++idx) {
    std::uint32_t X[4] = {
      coords[idx * 4 + 0] & coord_mask,
      coords[idx * 4 + 1] & coord_mask,
      coords[idx * 4 + 2] & coord_mask,
      coords[idx * 4 + 3] & coord_mask,
    };
    // Skilling's N=4 AxesToTranspose
    const std::uint32_t M = 1u << (bits - 1);
    for (std::uint32_t Q = M; Q > 1; Q >>= 1) {
      const std::uint32_t P = Q - 1;
      for (int i = 0; i < 4; ++i) {
        if (X[i] & Q) X[0] ^= P;
        else {
          const std::uint32_t t = (X[0] ^ X[i]) & P;
          X[0] ^= t;
          X[i] ^= t;
        }
      }
    }
    for (int i = 1; i < 4; ++i) X[i] ^= X[i - 1];
    std::uint32_t t = 0;
    for (std::uint32_t Q = M; Q > 1; Q >>= 1) {
      if (X[3] & Q) t ^= (Q - 1);
    }
    for (int i = 0; i < 4; ++i) X[i] ^= t;

    std::uint64_t h = 0;
    for (int b = bits - 1; b >= 0; --b) {
      for (int i = 0; i < 4; ++i) {
        h = (h << 1) | ((X[i] >> b) & 1u);
      }
    }
    out[idx * 2 + 0] = static_cast<std::uint32_t>(h & 0xFFFFFFFFull);
    out[idx * 2 + 1] = static_cast<std::uint32_t>(h >> 32);
  }
  napi_create_typedarray(env, napi_uint32_array, out_count, out_ab, 0, &out_ta);
  return out_ta;
}

// ── hammingRangeFilter(queryWords, corpusWords, n, wordsPerRow, maxDist) ──
static napi_value HammingRangeFilterWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 5) return throw_type_error(env, "hammingRangeFilter(queryWords, corpusWords, n, wordsPerRow, maxDist)");

  napi_typedarray_type qt, ct;
  size_t qlen = 0, clen = 0;
  void *qd = nullptr, *cd = nullptr;
  int32_t n = 0, wpr = 0, max_dist = 0;
  if (napi_get_typedarray_info(env, argv[0], &qt, &qlen, &qd, nullptr, nullptr) != napi_ok || qt != napi_uint32_array ||
      napi_get_typedarray_info(env, argv[1], &ct, &clen, &cd, nullptr, nullptr) != napi_ok || ct != napi_uint32_array ||
      napi_get_value_int32(env, argv[2], &n) != napi_ok || n < 0 ||
      napi_get_value_int32(env, argv[3], &wpr) != napi_ok || wpr <= 0 ||
      napi_get_value_int32(env, argv[4], &max_dist) != napi_ok || max_dist < 0 ||
      qlen < static_cast<size_t>(wpr) || clen < static_cast<size_t>(n) * static_cast<size_t>(wpr)) {
    return throw_type_error(env, "hammingRangeFilter: invalid Uint32Array or dimensions");
  }

  const auto* qw = static_cast<const std::uint32_t*>(qd);
  const auto* cw = static_cast<const std::uint32_t*>(cd);
  std::vector<int32_t> hit_idx;
  std::vector<int32_t> hit_dist;
  if (!tryHammingRangeFilterViaAtlasCAbi(qw, cw, n, wpr, max_dist, &hit_idx, &hit_dist)) {
    for (int32_t i = 0; i < n; ++i) {
      const std::uint32_t* row = cw + static_cast<size_t>(i) * static_cast<size_t>(wpr);
      int32_t dist = 0;
      for (int32_t w = 0; w < wpr; ++w) {
        std::uint32_t x = qw[w] ^ row[w];
#if defined(_MSC_VER)
        dist += static_cast<int32_t>(__popcnt(x));
#else
        dist += __builtin_popcount(x);
#endif
      }
      if (dist <= max_dist) {
        hit_idx.push_back(i);
        hit_dist.push_back(dist);
      }
    }
  }

  const size_t cnt = hit_idx.size();
  void *idx_p = nullptr, *dist_p = nullptr;
  napi_value idx_ab, dist_ab, idx_ta, dist_ta, res, cnt_val, avx2_val, avx512_val;
  if (create_pooled_ab(env, std::max<size_t>(1, cnt) * sizeof(int32_t), &idx_p, &idx_ab) != napi_ok ||
      create_pooled_ab(env, std::max<size_t>(1, cnt) * sizeof(int32_t), &dist_p, &dist_ab) != napi_ok) {
    return throw_error(env, "hammingRangeFilter: allocation failed");
  }
  if (cnt > 0) {
    std::memcpy(idx_p, hit_idx.data(), cnt * sizeof(int32_t));
    std::memcpy(dist_p, hit_dist.data(), cnt * sizeof(int32_t));
  }
  napi_create_typedarray(env, napi_int32_array, cnt, idx_ab, 0, &idx_ta);
  napi_create_typedarray(env, napi_int32_array, cnt, dist_ab, 0, &dist_ta);
  napi_create_object(env, &res);
  napi_create_int32(env, static_cast<int32_t>(cnt), &cnt_val);
  napi_create_int32(env, nes_lut_runtime_supports_avx2() ? 1 : 0, &avx2_val);
  napi_create_int32(env, nes_lut_runtime_supports_avx512f() ? 1 : 0, &avx512_val);
  napi_set_named_property(env, res, "indices", idx_ta);
  napi_set_named_property(env, res, "distances", dist_ta);
  napi_set_named_property(env, res, "count", cnt_val);
  napi_set_named_property(env, res, "avx2Capable", avx2_val);
  napi_set_named_property(env, res, "avx512fCapable", avx512_val);
  return res;
}

// ── Module Init ──────────────────────────────────────────────────────

static napi_value Init(napi_env env, napi_value exports) {
  registerFn(env, exports, "atlasPageRank", atlas_core_napi_page_rank_callback());
  registerFn(env, exports, "bridgeSIMD", BridgeSIMD);
  registerFn(env, exports, "checkCudaAvailable", CheckCuda);
  registerFn(env, exports, "graphSimilarity", GraphSimilarityWrapper);
  registerFn(env, exports, "clusterEmbeddings", ClusterEmbeddingsWrapper);
  registerFn(env, exports, "computeCaseEmbedding", ComputeCaseEmbeddingWrapper);
  registerFn(env, exports, "lstmAdd", LSTMAddWrapper);
  registerFn(env, exports, "somCache", SOMCacheWrapper);
  registerFn(env, exports, "dotProduct", DotProductWrapper);
  registerFn(env, exports, "scale", ScaleWrapper);
  registerFn(env, exports, "relu", ReLUWrapper);
  // GPU memory + advanced graph ops
  registerFn(env, exports, "getCudaMemory", GetCudaMemoryWrapper);
  registerFn(env, exports, "batchCosineSimilarity", BatchCosineSimilarityWrapper);
  registerFn(env, exports, "batchCosineTopK", BatchCosineTopKWrapper);
  registerFn(env, exports, "batchCosineTopKMasked", BatchCosineTopKMaskedWrapper);
  registerFn(env, exports, "rotate4dQuaternions", Rotate4dQuaternionsWrapper);
  registerFn(env, exports, "getRotate4dBackendInfo", Rotate4dBackendInfoWrapper);
  registerFn(env, exports, "hilbert4dEncode", Hilbert4dEncodeWrapper);
  registerFn(env, exports, "hammingRangeFilter", HammingRangeFilterWrapper);
  registerFn(env, exports, "graphCandidateGatherGPU", GraphCandidateGatherGPUWrapper);
  registerFn(env, exports, "graphSimilarityHalf", GraphSimilarityHalfWrapper);
  // pytorch_graph: graph analysis + ML ops
  registerFn(env, exports, "pageRankGPU", PageRankGPUWrapper);
  registerFn(env, exports, "attentionScoreGPU", AttentionScoreGPUWrapper);
  registerFn(env, exports, "rewardScoreGPU", RewardScoreGPUWrapper);
  // Phase H3: FP16 GPU ops for 1.8× throughput
  registerFn(env, exports, "attentionScoreGPU_fp16", AttentionScoreGPU_fp16Wrapper);
  registerFn(env, exports, "rewardScoreGPU_fp16", RewardScoreGPU_fp16Wrapper);
  registerFn(env, exports, "batchCosineSimilarity_fp16", BatchCosineSimilarity_fp16Wrapper);
  registerFn(env, exports, "softmaxGPU", SoftmaxGPUWrapper);
  registerFn(env, exports, "topKIndicesGPU", TopKIndicesGPUWrapper);
  registerFn(env, exports, "kmeansWithCentroids", KmeansWithCentroidsWrapper);
  registerFn(env, exports, "trainSOM", TrainSOMWrapper);
  registerFn(env, exports, "autoencoderEncode", AutoencoderEncodeWrapper);
  registerFn(env, exports, "autoencoderDecode", AutoencoderDecodeWrapper);
  registerFn(env, exports, "pcaProject", PcaProjectWrapper);
  // ArrayBuffer pool telemetry
  registerFn(env, exports, "poolStats", PoolStatsWrapper);
  // simdjson functions
  registerFn(env, exports, "simdJsonParse", RegisterSimdJsonParse);
  registerFn(env, exports, "simdJsonValidate", RegisterSimdJsonValidate);
  registerFn(env, exports, "simdJsonValidateAstSpans", RegisterSimdJsonValidateAstSpans);
  registerFn(env, exports, "simdJsonExtractNumbers", RegisterSimdJsonExtractNumbers);
  registerFn(env, exports, "simdJsonBackend", RegisterSimdJsonBackend);
  registerFn(env, exports, "simdJsonToCSR", RegisterSimdJsonToCSR);
  // CUDA Graph capture/replay (Phase H1 + Phase H2 stream support)
  registerFn(env, exports, "captureGraph", CaptureGraphWrapper);
  registerFn(env, exports, "replayGraph", ReplayGraphWrapper);
  registerFn(env, exports, "replayGraphOnStream", ReplayGraphOnStreamWrapper);
  registerFn(env, exports, "cudaGraphCount", CudaGraphCountWrapper);
  registerFn(env, exports, "cuvsCompressEmbedding", RegisterCuvsCompress);
  // Graph search & tree ensemble helpers
  registerFn(env, exports, "graphBFS", GraphBFSWrapper);
  registerFn(env, exports, "graphBFSExtended", GraphBFSExtendedWrapper);
  registerFn(env, exports, "graphAStar", GraphAStarWrapper);
  registerFn(env, exports, "graphGreedySearch", GraphGreedySearchWrapper);
  registerFn(env, exports, "traverseAstLinkedList", TraverseAstLinkedListWrapper);
  registerFn(env, exports, "forestPredict", ForestPredictWrapper);
  // Manifold interpolation helpers
  registerFn(env, exports, "slerpEmbeddings", SlerpEmbeddingsWrapper);
  registerFn(env, exports, "manifoldInterpolate4D", ManifoldInterpolate4DWrapper);
  registerFn(env, exports, "nesLutSupportsAvx2", NesLutSupportsAvx2Wrapper);
  registerFn(env, exports, "matchNesLutMask", MatchNesLutMaskWrapper);
  registerFn(env, exports, "mrlPrefixRenormF32", MrlPrefixRenormF32Wrapper);
  registerFn(env, exports, "nesLutFilterMask", NesLutFilterMaskDispatchWrapper);
  registerFn(env, exports, "nesLutFilterMaskScalar", NesLutFilterMaskScalarWrapper);
  registerFn(env, exports, "nesLutFilterMaskAvx2", NesLutFilterMaskAvx2Wrapper);
  registerFn(env, exports, "getExecutionCounters", GetExecutionCountersWrapper);
  registerFn(env, exports, "resetExecutionCounters", ResetExecutionCountersWrapper);
#if __has_include(<node_api.h>)
  atlas::psw_napi::v1::RegisterPswChr3dNapiExports(env, exports);
#endif
  // Register last so getBackendInfo can enumerate every other native export.
  registerFn(env, exports, "getBackendInfo", GetBackendInfoWrapper);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
