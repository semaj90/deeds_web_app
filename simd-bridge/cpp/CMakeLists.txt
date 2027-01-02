cmake_minimum_required(VERSION 3.18)
project(tensorrt_bridge LANGUAGES C CXX)

execute_process(
  COMMAND git rev-parse --short=12 HEAD
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
  OUTPUT_VARIABLE TENSORRT_BRIDGE_BUILD_COMMIT
  OUTPUT_STRIP_TRAILING_WHITESPACE
  ERROR_QUIET
  RESULT_VARIABLE _git_commit_result
)
if(NOT _git_commit_result EQUAL 0 OR NOT TENSORRT_BRIDGE_BUILD_COMMIT)
  set(TENSORRT_BRIDGE_BUILD_COMMIT "unknown")
endif()
execute_process(
  COMMAND git status --porcelain
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
  OUTPUT_VARIABLE _git_dirty_status
  OUTPUT_STRIP_TRAILING_WHITESPACE
  ERROR_QUIET
  RESULT_VARIABLE _git_status_result
)
if(_git_status_result EQUAL 0 AND NOT _git_dirty_status)
  set(TENSORRT_BRIDGE_BUILD_DIRTY 0)
else()
  set(TENSORRT_BRIDGE_BUILD_DIRTY 1)
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# ── Architecture safety guard ─────────────────────────────────────────
# Catch accidental -A win32 / host=x86 from VS CMake Tools kit selection.
# This project requires x64 for CUDA, LibTorch, and AVX2 SIMD.
if(MSVC)
  if(CMAKE_GENERATOR_PLATFORM STREQUAL "Win32" OR CMAKE_GENERATOR_PLATFORM STREQUAL "x86")
    message(FATAL_ERROR
      "FATAL: 32-bit build detected (CMAKE_GENERATOR_PLATFORM='${CMAKE_GENERATOR_PLATFORM}').\n"
      "  CUDA, LibTorch, and AVX2 require x64.\n"
      "  Fix: set cmake.useCMakePresets=always in .vscode/settings.json\n"
      "  and use a preset with  \"architecture\": \"x64\", \"toolset\": \"host=x64\".\n"
      "  OR: cmake --preset windows-x64-fallback"
    )
  endif()
  if(CMAKE_VS_PLATFORM_TOOLSET_HOST_ARCHITECTURE STREQUAL "x86")
    message(FATAL_ERROR
      "FATAL: 32-bit host toolset detected (host=x86).\n"
      "  Use CMakePresets.json with  \"toolset\": \"host=x64\"."
    )
  endif()
endif()

# ── Feature options (all overridable via -D or preset cacheVariables) ─
# Dependency graph:
#   cuBLAS/cuBLASLt require CUDA Runtime
#   LibTorch requires CUDA Runtime (for GPU tensor backend)
#   cuDNN is optional and can be detected independently via CUDNN_ROOT or known paths
#   cuVS requires CUDA Runtime + RAPIDS install
#   CUTLASS is header-only — needs CUDA compiler but no extra libs
#   FALLBACK_STUBS compiled whenever LibTorch is absent (always safe to enable)
option(SIMD_ENABLE_CUDA          "Enable CUDA Runtime (streams, graphs, kernels)"    ON)
option(SIMD_ENABLE_CUBLAS        "Link cuBLAS for SGEMM/GEMV kernels"                ON)
option(SIMD_ENABLE_CUBLASLT      "Link cuBLASLt for FP16/BF16 matmul heuristic"      ON)
option(SIMD_ENABLE_LIBTORCH      "Enable LibTorch tensor ops (pytorch_graph*.cc)"    ON)
option(SIMD_ENABLE_CUDNN         "Link cuDNN fused ops when CUDNN_ROOT is available" OFF)
option(SIMD_ENABLE_CUVS          "Link cuVS CAGRA/IVF-RaBitQ ANN (needs RAPIDS)"    OFF)
option(SIMD_ENABLE_CUTLASS       "Enable CUTLASS header-only TensorCore GEMM"       OFF)
option(SIMD_ENABLE_FALLBACK_STUBS "Compile CPU fallback stubs when LibTorch absent"  ON)

set(SIMD_HAVE_CUDA     OFF)
set(SIMD_HAVE_LIBTORCH OFF)
set(SIMD_HAVE_CUBLAS   OFF)
set(SIMD_HAVE_CUBLASLT OFF)
set(SIMD_HAVE_CUDNN    OFF)
set(SIMD_HAVE_TENSORRT OFF)
set(SIMD_HAVE_CUVS     OFF)
set(SIMD_HAVE_CUTLASS  OFF)

# ── Dynamic path resolution ───────────────────────────────────────────
# Priority: env var > CMake cache/preset > auto-glob

# LibTorch: env LIBTORCH_ROOT > preset CMAKE_PREFIX_PATH > glob C:/libtorch*
if(DEFINED ENV{LIBTORCH_ROOT})
  list(APPEND CMAKE_PREFIX_PATH "$ENV{LIBTORCH_ROOT}")
  message(STATUS "LibTorch root (env LIBTORCH_ROOT): $ENV{LIBTORCH_ROOT}")
elseif(DEFINED CMAKE_PREFIX_PATH)
  message(STATUS "LibTorch root (preset): ${CMAKE_PREFIX_PATH}")
else()
  file(GLOB _lt_candidates "C:/libtorch*" "C:/Program Files/libtorch*")
  if(_lt_candidates)
    list(SORT _lt_candidates)
    list(GET _lt_candidates -1 _lt_best)
    list(APPEND CMAKE_PREFIX_PATH "${_lt_best}")
    message(STATUS "LibTorch root (auto): ${_lt_best}")
  endif()
endif()

# ── TensorRT runtime presence (capability metadata only) ──────────────
find_path(TENSORRT_INCLUDE_DIR NvInfer.h
  HINTS "${TENSORRT_ROOT}/include" "$ENV{TENSORRT_ROOT}/include" "$ENV{TENSORRT_ROOT}/include/x86_64-linux-gnu")
find_library(TENSORRT_NVINFER_LIBRARY nvinfer
  HINTS "${TENSORRT_ROOT}/lib" "${TENSORRT_ROOT}/lib64" "${TENSORRT_ROOT}/lib/x64"
        "$ENV{TENSORRT_ROOT}/lib" "$ENV{TENSORRT_ROOT}/lib64" "$ENV{TENSORRT_ROOT}/lib/x64")
if(TENSORRT_INCLUDE_DIR AND TENSORRT_NVINFER_LIBRARY)
  set(SIMD_HAVE_TENSORRT ON)
  message(STATUS "TensorRT runtime found (capability metadata only)")
endif()

# cuVS: env CUVS_ROOT > RAPIDS conda env > skip
set(CUVS_ROOT "")
if(SIMD_ENABLE_CUVS)
  if(DEFINED ENV{CUVS_ROOT})
    set(CUVS_ROOT "$ENV{CUVS_ROOT}")
    message(STATUS "cuVS root (env): ${CUVS_ROOT}")
  else()
    # RAPIDS conda/pip installs: check CONDA_PREFIX, WSL /usr/local, Docker paths
    foreach(_cand
        "$ENV{CONDA_PREFIX}/Library"
        "$ENV{CONDA_PREFIX}"
        "/usr/local"
        "/opt/conda"
        "C:/rapids/cuvs")
      if(EXISTS "${_cand}/include/cuvs/neighbors/ivf_pq.hpp")
        set(CUVS_ROOT "${_cand}")
        message(STATUS "cuVS root (auto): ${CUVS_ROOT}")
        break()
      endif()
    endforeach()
    if(NOT CUVS_ROOT)
      message(STATUS "cuVS: not found (set CUVS_ROOT or: conda install -c rapidsai cuvs-cu13)")
    endif()
  endif()
endif()

# CUTLASS: env CUTLASS_ROOT > standard clone location
set(CUTLASS_ROOT "")
if(SIMD_ENABLE_CUTLASS)
  if(DEFINED ENV{CUTLASS_ROOT})
    set(CUTLASS_ROOT "$ENV{CUTLASS_ROOT}")
    message(STATUS "CUTLASS root (env): ${CUTLASS_ROOT}")
  else()
    foreach(_cand
        "C:/cutlass"
        "$ENV{USERPROFILE}/cutlass"
        "/opt/cutlass"
        "$ENV{HOME}/cutlass")
      if(EXISTS "${_cand}/include/cutlass/gemm/device/gemm.h")
        set(CUTLASS_ROOT "${_cand}")
        message(STATUS "CUTLASS root (auto): ${CUTLASS_ROOT}")
        break()
      endif()
    endforeach()
    if(NOT CUTLASS_ROOT)
      message(STATUS "CUTLASS: not found (set CUTLASS_ROOT or: git clone https://github.com/NVIDIA/cutlass C:/cutlass)")
    endif()
  endif()
endif()

# ── Node.js headers + link library ───────────────────────────────────
set(NODE_GYP_CACHE "$ENV{LOCALAPPDATA}/node-gyp/Cache")
execute_process(
  COMMAND node -e "process.stdout.write(process.version.slice(1))"
  OUTPUT_VARIABLE NODE_VERSION
)
message(STATUS "Node.js version: ${NODE_VERSION}")
set(NODE_INCLUDE "${NODE_GYP_CACHE}/${NODE_VERSION}/include/node")
set(NODE_LIB     "${NODE_GYP_CACHE}/${NODE_VERSION}/x64/node.lib")
if(NOT EXISTS "${NODE_INCLUDE}/node_api.h")
  message(STATUS "Downloading node headers via node-gyp...")
  execute_process(COMMAND npx node-gyp install)
endif()
include_directories(${NODE_INCLUDE})
include_directories("${CMAKE_CURRENT_SOURCE_DIR}/../../packages/atlas-native-core/include")
message(STATUS "Node headers: ${NODE_INCLUDE}")

set(NAPI_INCLUDE "${CMAKE_CURRENT_SOURCE_DIR}/../../sveltekit-frontend/node_modules/node-addon-api")
if(EXISTS "${NAPI_INCLUDE}/napi.h")
  include_directories(${NAPI_INCLUDE})
  message(STATUS "node-addon-api: ${NAPI_INCLUDE}")
endif()

# ── CUDA Toolkit ─────────────────────────────────────────────────────
find_package(CUDAToolkit QUIET)
if(SIMD_ENABLE_CUDA)
  include(CheckLanguage)
  check_language(CUDA)
  if(CMAKE_CUDA_COMPILER)
    # Set the workstation fallback before enable_language(CUDA) lets CMake
    # cache the compiler's generic default (which may target the wrong SM).
    # Explicit toolchain/cache values remain authoritative.
    if(NOT DEFINED CMAKE_CUDA_ARCHITECTURES)
      set(CMAKE_CUDA_ARCHITECTURES "86" CACHE STRING "CUDA architectures for Parent Atlas native kernels")
    endif()
    enable_language(CUDA)
    set(SIMD_HAVE_CUDA ON)
    message(STATUS "CUDA compiler: ${CMAKE_CUDA_COMPILER}")
    if(CUDAToolkit_VERSION)
      message(STATUS "CUDA Toolkit: ${CUDAToolkit_VERSION}")
    endif()
    if(NOT DEFINED TORCH_CUDA_ARCH_LIST)
      set(TORCH_CUDA_ARCH_LIST "8.6")
    endif()
  else()
    message(WARNING "CUDA compiler unavailable — building CPU fallback stubs")
  endif()
endif()

# ── cuBLAS + cuBLASLt (direct GEMM, separate from LibTorch) ──────────
# LibTorch already dispatches mm() through cuBLASLt internally.
# These flags let custom GEMM kernels bypass LibTorch when needed.
if(SIMD_ENABLE_CUBLAS AND CUDAToolkit_FOUND)
  if(TARGET CUDA::cublas)
    set(SIMD_HAVE_CUBLAS ON)
    message(STATUS "cuBLAS: found via CUDAToolkit")
  endif()
  if(SIMD_ENABLE_CUBLASLT AND TARGET CUDA::cublasLt)
    set(SIMD_HAVE_CUBLASLT ON)
    message(STATUS "cuBLASLt: found (FP16/BF16 matmul heuristic)")
  endif()
  if(NOT SIMD_HAVE_CUBLAS)
    message(STATUS "cuBLAS: not in CUDAToolkit targets — LibTorch handles matmul")
  endif()
endif()

# ── cuDNN (fused neural op graphs) ───────────────────────────────────
# cuDNN 9.x: SDPA/FlashAttention, fused normalization, conv fusion.
# Optional. If present, link it; otherwise keep fallback stubs.
set(CUDNN_ROOT "")
if(SIMD_ENABLE_CUDNN)
  if(DEFINED ENV{CUDNN_ROOT})
    set(CUDNN_ROOT "$ENV{CUDNN_ROOT}")
    message(STATUS "cuDNN root (env): ${CUDNN_ROOT}")
  else()
    foreach(_cdnn_candidate
        "$ENV{CONDA_PREFIX}"
        "C:/Program Files/NVIDIA/CUDNN/v9.16"
        "C:/Program Files/NVIDIA/CUDNN/v9.8"
        "C:/Program Files/NVIDIA/CUDNN"
        "C:/cudnn"
        "/usr/local"
        "/usr"
        "/opt/conda")
      if(EXISTS "${_cdnn_candidate}/include/cudnn.h")
        set(CUDNN_ROOT "${_cdnn_candidate}")
        set(CUDNN_INCLUDE_DIR "${_cdnn_candidate}/include")
        set(CUDNN_LIB_SUBDIR "")
        message(STATUS "cuDNN root (auto): ${CUDNN_ROOT}")
        break()
      elseif(DEFINED CUDAToolkit_VERSION_MAJOR AND EXISTS "${_cdnn_candidate}/include/${CUDAToolkit_VERSION_MAJOR}.${CUDAToolkit_VERSION_MINOR}/cudnn.h")
        set(CUDNN_ROOT "${_cdnn_candidate}")
        set(CUDNN_INCLUDE_DIR "${_cdnn_candidate}/include/${CUDAToolkit_VERSION_MAJOR}.${CUDAToolkit_VERSION_MINOR}")
        set(CUDNN_LIB_SUBDIR "${CUDAToolkit_VERSION_MAJOR}.${CUDAToolkit_VERSION_MINOR}")
        message(STATUS "cuDNN root (auto CUDA ${CUDNN_LIB_SUBDIR}): ${CUDNN_ROOT}")
        break()
      elseif(EXISTS "${_cdnn_candidate}/include/13.0/cudnn.h")
        set(CUDNN_ROOT "${_cdnn_candidate}")
        set(CUDNN_INCLUDE_DIR "${_cdnn_candidate}/include/13.0")
        set(CUDNN_LIB_SUBDIR "13.0")
        message(STATUS "cuDNN root (auto CUDA 13.0): ${CUDNN_ROOT}")
        break()
      endif()
    endforeach()
  endif()

  if(CUDNN_ROOT AND NOT DEFINED CUDNN_INCLUDE_DIR)
    if(EXISTS "${CUDNN_ROOT}/include/cudnn.h")
      set(CUDNN_INCLUDE_DIR "${CUDNN_ROOT}/include")
      set(CUDNN_LIB_SUBDIR "")
    elseif(EXISTS "${CUDNN_ROOT}/include/13.0/cudnn.h")
      set(CUDNN_INCLUDE_DIR "${CUDNN_ROOT}/include/13.0")
      set(CUDNN_LIB_SUBDIR "13.0")
    endif()
  endif()

  if(CUDNN_ROOT AND DEFINED CUDNN_INCLUDE_DIR AND EXISTS "${CUDNN_INCLUDE_DIR}/cudnn.h")
    include_directories("${CUDNN_INCLUDE_DIR}")
    find_library(CUDNN_LIB cudnn
      PATHS
        "${CUDNN_ROOT}/lib/${CUDNN_LIB_SUBDIR}/x64"
        "${CUDNN_ROOT}/lib/${CUDNN_LIB_SUBDIR}"
        "${CUDNN_ROOT}/lib"
        "${CUDNN_ROOT}/lib64"
        "${CUDNN_ROOT}/lib/x64"
      NO_DEFAULT_PATH
    )
    if(CUDNN_LIB)
      set(SIMD_HAVE_CUDNN ON)
      message(STATUS "cuDNN: found at ${CUDNN_ROOT}")
    else()
      message(STATUS "cuDNN: headers found at ${CUDNN_ROOT} but cudnn library is missing")
    endif()
  else()
    message(STATUS "cuDNN: not found (set CUDNN_ROOT to enable if installed)")
  endif()
endif()

# ── cuVS (CAGRA graph ANN + IVF-PQ + IVF-RaBitQ) ────────────────────
# CAGRA: GPU-resident graph index, fastest ANN for 768-dim embeddings
# IVF-RaBitQ (2026): 2.7x faster than IVF-PQ, no raw-vector reranking
# Windows native: needs RAPIDS conda (limited support, use WSL/Docker)
# WSL2/Docker: conda install -c rapidsai cuvs-cu13
if(SIMD_ENABLE_CUVS AND CUVS_ROOT AND EXISTS "${CUVS_ROOT}/include/cuvs/neighbors/ivf_pq.hpp")
  set(SIMD_HAVE_CUVS ON)
  include_directories("${CUVS_ROOT}/include")
  find_library(CUVS_LIB cuvs PATHS "${CUVS_ROOT}/lib" "${CUVS_ROOT}/lib64" NO_DEFAULT_PATH)
  find_library(RAFT_LIB raft PATHS "${CUVS_ROOT}/lib" "${CUVS_ROOT}/lib64" NO_DEFAULT_PATH)
  # Check for CAGRA (graph-based ANN, fastest for recall >0.95)
  if(EXISTS "${CUVS_ROOT}/include/cuvs/neighbors/cagra.hpp")
    target_compile_definitions(tensorrt_bridge PRIVATE SIMD_HAVE_CAGRA=1)
    message(STATUS "cuVS CAGRA: found (graph ANN, best recall/throughput tradeoff)")
  endif()
  # Check for IVF-RaBitQ (2026, fastest throughput, no reranking needed)
  if(EXISTS "${CUVS_ROOT}/include/cuvs/neighbors/ivf_rabitq.hpp")
    target_compile_definitions(tensorrt_bridge PRIVATE SIMD_HAVE_IVF_RABITQ=1)
    message(STATUS "cuVS IVF-RaBitQ: found (2.7x faster than IVF-PQ)")
  endif()
  message(STATUS "cuVS: enabled at ${CUVS_ROOT}")
endif()

# ── CUTLASS (header-only TensorCore GEMM) ─────────────────────────────
# No linking — headers only. Ampere (SM80+): TensorCore MMA kernels.
# Use when custom GEMM tile configs beat cuBLAS heuristic (rare).
if(SIMD_ENABLE_CUTLASS AND CUTLASS_ROOT AND EXISTS "${CUTLASS_ROOT}/include/cutlass/gemm/device/gemm.h")
  set(SIMD_HAVE_CUTLASS ON)
  include_directories("${CUTLASS_ROOT}/include" "${CUTLASS_ROOT}/tools/util/include")
  message(STATUS "CUTLASS headers: found at ${CUTLASS_ROOT} (SM86 TensorCore MMA)")
endif()

# ── LibTorch ─────────────────────────────────────────────────────────
if(SIMD_ENABLE_LIBTORCH)
  set(_SAVED_CUDA_ARCHS "${CMAKE_CUDA_ARCHITECTURES}")
  unset(CMAKE_CUDA_ARCHITECTURES CACHE)
  unset(CMAKE_CUDA_ARCHITECTURES)

  find_package(Torch QUIET)

  set(CMAKE_CUDA_ARCHITECTURES "${_SAVED_CUDA_ARCHS}")

  if(Torch_FOUND)
    set(SIMD_HAVE_LIBTORCH ON)
    if(TORCH_VERSION)
      set(TENSORRT_BRIDGE_LIBTORCH_VERSION "${TORCH_VERSION}")
    else()
      set(TENSORRT_BRIDGE_LIBTORCH_VERSION "linked-version-unknown")
    endif()
    message(STATUS "LibTorch: found — cuBLASLt FP16/BF16 dispatched via torch::mm()")
  else()
    set(TENSORRT_BRIDGE_LIBTORCH_VERSION "not-linked")
    message(WARNING "LibTorch: not found — building CPU fallback stubs")
  endif()
else()
  set(TENSORRT_BRIDGE_LIBTORCH_VERSION "not-linked")
endif()

# ── Capability summary ────────────────────────────────────────────────
message(STATUS "")
message(STATUS "═══ SIMD-Bridge capability summary ═══════════════════════")
message(STATUS "  CUDA Runtime    : ${SIMD_HAVE_CUDA}  (arch=${CMAKE_CUDA_ARCHITECTURES})")
message(STATUS "  cuBLAS direct   : ${SIMD_HAVE_CUBLAS}")
message(STATUS "  cuBLASLt direct : ${SIMD_HAVE_CUBLASLT}")
message(STATUS "  LibTorch+cuBLASLt: ${SIMD_HAVE_LIBTORCH}")
message(STATUS "  cuDNN fused ops : ${SIMD_HAVE_CUDNN}")
message(STATUS "  cuVS (CAGRA/ANN): ${SIMD_HAVE_CUVS}")
message(STATUS "  CUTLASS headers : ${SIMD_HAVE_CUTLASS}")
message(STATUS "  Fallback stubs  : ${SIMD_ENABLE_FALLBACK_STUBS}")
message(STATUS "═══════════════════════════════════════════════════════════")
message(STATUS "")

# ── CUDA source files ─────────────────────────────────────────────────
if(SIMD_HAVE_CUDA)
  add_library(cuda_kernels STATIC som_cache.cu lstm_gpu.cu cuda_graph_bridge.cu native_runtime_info.cu)
  target_compile_definitions(cuda_kernels PRIVATE SOM_HAVE_CUDA=1)
  set_target_properties(cuda_kernels PROPERTIES CUDA_ARCHITECTURES "${CMAKE_CUDA_ARCHITECTURES}")
else()
  add_library(cuda_kernels STATIC som_cache.cu lstm_gpu.cu cuda_graph_bridge.cu native_runtime_info.cu)
  set_source_files_properties(som_cache.cu lstm_gpu.cu cuda_graph_bridge.cu native_runtime_info.cu PROPERTIES LANGUAGE CXX)
  target_compile_definitions(cuda_kernels PRIVATE NO_CUDA=1 SOM_HAVE_CUDA=0)
endif()

# ── simdjson ─────────────────────────────────────────────────────────
set(SIMDJSON_SRC "${CMAKE_CURRENT_SOURCE_DIR}/vendor/simdjson.cpp")
if(EXISTS "${SIMDJSON_SRC}")
  message(STATUS "simdjson: found vendor/simdjson.cpp")
else()
  message(WARNING "simdjson: not found — simdJson* functions will be stubs")
endif()

# ── Main addon sources ────────────────────────────────────────────────
add_subdirectory("${CMAKE_CURRENT_SOURCE_DIR}/../../native/atlas_core" "${CMAKE_CURRENT_BINARY_DIR}/atlas_core")

set(ADDON_SOURCES
  binding.cc
  ../../native/atlas_core/napi/atlas_core_napi.cpp
  native_execution_counters.cpp
  tensor_bridge.cc
  simdjson_bridge.cc
  spatial_packet_synthesizer.cpp
  atlas_byte_synth_core.cpp
  lstm_bridge.cc
  cuvs_bridge.cc
  graph_search.cc
  tree_ensemble.cc
  manifold_interpolate.cc
  nes_lut_avx2.cc
  nes_lut_filter_avx2.cpp
  mrl_prefix_renorm_avx2.cpp
  rotate4d_avx512.cc
)

if(MSVC)
  set_source_files_properties(nes_lut_avx2.cc PROPERTIES COMPILE_OPTIONS "/arch:AVX2")
  set_source_files_properties(nes_lut_filter_avx2.cpp PROPERTIES COMPILE_OPTIONS "/arch:AVX2")
  set_source_files_properties(mrl_prefix_renorm_avx2.cpp PROPERTIES COMPILE_OPTIONS "/arch:AVX2")
  set_source_files_properties(rotate4d_avx512.cc PROPERTIES COMPILE_OPTIONS "/arch:AVX512")
else()
  set_source_files_properties(nes_lut_avx2.cc PROPERTIES COMPILE_OPTIONS "-mavx2")
  set_source_files_properties(nes_lut_filter_avx2.cpp PROPERTIES COMPILE_OPTIONS "-mavx2")
  set_source_files_properties(mrl_prefix_renorm_avx2.cpp PROPERTIES COMPILE_OPTIONS "-mavx2;-mfma")
  set_source_files_properties(rotate4d_avx512.cc PROPERTIES COMPILE_OPTIONS "-mavx512f")
endif()

if(EXISTS "${SIMDJSON_SRC}")
  list(APPEND ADDON_SOURCES vendor/simdjson.cpp)
endif()

if(SIMD_HAVE_LIBTORCH)
  list(APPEND ADDON_SOURCES libtorch_graph_impl.cpp pytorch_graph.cc pytorch_graph_fp16.cc)
else()
  if(SIMD_ENABLE_FALLBACK_STUBS)
    list(APPEND ADDON_SOURCES graph_fallback_stubs.cpp)
  else()
    message(FATAL_ERROR "LibTorch not found and SIMD_ENABLE_FALLBACK_STUBS is OFF.")
  endif()
endif()

add_library(tensorrt_bridge SHARED ${ADDON_SOURCES})
set_target_properties(tensorrt_bridge PROPERTIES PREFIX "" SUFFIX ".node")

# Standalone Zero-Dependency C-ABI Shared Library
add_library(atlas_byte_synth SHARED atlas_byte_synth_core.cpp)
set_target_properties(atlas_byte_synth PROPERTIES
  CXX_STANDARD 20
  CXX_STANDARD_REQUIRED ON
)
target_include_directories(atlas_byte_synth PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")

# Versioned, zero-dependency C ABI for CHR3D scalar wire codecs. SIMD and runtime
# adapters can link this contract without sharing host structs or GPU pointers.
add_library(atlas_chr3d_codec_v1 SHARED chr3d_codec_c_api_v1.cpp)
set_target_properties(atlas_chr3d_codec_v1 PROPERTIES
  CXX_STANDARD 20
  CXX_STANDARD_REQUIRED ON
  OUTPUT_NAME "atlas_chr3d_codec_v1"
)
target_include_directories(atlas_chr3d_codec_v1 PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")

# ── Compile definitions ───────────────────────────────────────────────
target_compile_definitions(tensorrt_bridge PRIVATE
  NAPI_DISABLE_CPP_EXCEPTIONS
  ATLAS_CORE_NAPI_EMBEDDED=1
  BUILDING_NODE_EXTENSION
  NODE_GYP_MODULE_NAME=tensorrt_bridge
  SIMD_HAVE_CUDA=$<BOOL:${SIMD_HAVE_CUDA}>
  SIMD_HAVE_LIBTORCH=$<BOOL:${SIMD_HAVE_LIBTORCH}>
  SIMD_HAVE_CUBLAS=$<BOOL:${SIMD_HAVE_CUBLAS}>
  SIMD_HAVE_CUBLASLT=$<BOOL:${SIMD_HAVE_CUBLASLT}>
  SIMD_HAVE_CUDNN=$<BOOL:${SIMD_HAVE_CUDNN}>
  SIMD_HAVE_TENSORRT=$<BOOL:${SIMD_HAVE_TENSORRT}>
  SIMD_HAVE_CUVS=$<BOOL:${SIMD_HAVE_CUVS}>
  SIMD_HAVE_CUTLASS=$<BOOL:${SIMD_HAVE_CUTLASS}>
  TENSORRT_BRIDGE_BUILD_COMMIT="${TENSORRT_BRIDGE_BUILD_COMMIT}"
  TENSORRT_BRIDGE_BUILD_DIRTY=${TENSORRT_BRIDGE_BUILD_DIRTY}
  TENSORRT_BRIDGE_LIBTORCH_VERSION="${TENSORRT_BRIDGE_LIBTORCH_VERSION}"
)

if(SIMD_HAVE_CUTLASS)
  # SM86 Ampere TensorCore MMA: enable FP16 TensorOp kernels
  target_compile_definitions(tensorrt_bridge PRIVATE
    CUTLASS_ARCH_MMA_SM80_ENABLED=1
    CUTLASS_ENABLE_TENSOR_CORE_MMA=1
  )
endif()

# ── Link libraries ────────────────────────────────────────────────────
target_link_libraries(tensorrt_bridge PRIVATE cuda_kernels atlas_core)

if(WIN32 AND EXISTS "${NODE_LIB}")
  target_link_libraries(tensorrt_bridge PRIVATE "${NODE_LIB}")
endif()

if(SIMD_HAVE_LIBTORCH)
  # TORCH_LIBRARIES includes cuBLAS, cuBLASLt, cudnn (Linux), cudart
  target_link_libraries(tensorrt_bridge PRIVATE ${TORCH_LIBRARIES})
  target_compile_options(tensorrt_bridge PRIVATE ${TORCH_CXX_FLAGS})
else()
  target_compile_definitions(tensorrt_bridge PRIVATE NO_LIBTORCH=1)
endif()

# Direct cuBLAS/cuBLASLt (for custom GEMM bypassing LibTorch dispatch)
if(SIMD_HAVE_CUBLAS)
  target_link_libraries(tensorrt_bridge PRIVATE CUDA::cublas)
endif()
if(SIMD_HAVE_CUBLASLT AND TARGET CUDA::cublasLt)
  target_link_libraries(tensorrt_bridge PRIVATE CUDA::cublasLt)
endif()

if(SIMD_HAVE_CUDNN)
  if(CUDNN_LIB)
    target_link_libraries(tensorrt_bridge PRIVATE "${CUDNN_LIB}")
  elseif(TARGET CUDA::cudnn)
    target_link_libraries(tensorrt_bridge PRIVATE CUDA::cudnn)
  endif()
endif()

if(SIMD_HAVE_TENSORRT)
  target_include_directories(tensorrt_bridge PRIVATE "${TENSORRT_INCLUDE_DIR}")
  target_link_libraries(tensorrt_bridge PRIVATE "${TENSORRT_NVINFER_LIBRARY}")
endif()

# cuVS
if(SIMD_HAVE_CUVS)
  if(CUVS_LIB)
    target_link_libraries(tensorrt_bridge PRIVATE "${CUVS_LIB}")
  endif()
  if(RAFT_LIB)
    target_link_libraries(tensorrt_bridge PRIVATE "${RAFT_LIB}")
  endif()
endif()

# CUDA runtime
if(CUDAToolkit_FOUND)
  target_link_libraries(tensorrt_bridge PRIVATE CUDA::cudart)
endif()

# ── Native GEMM library (CPU-first, optional SM86 cuBLAS/cuBLASLt/CUTLASS) ──
# Integrated from simd-bridge/cpp/gemm/CMakeLists.addendum.cmake.
set(ATLAS_GEMM_SOURCES
  gemm/gemm_dispatch.cpp
  gemm/gemm_cpu_fallback.cpp
)
if(SIMD_HAVE_CUDA)
  list(APPEND ATLAS_GEMM_SOURCES gemm/cutlass_gemm.cu)
endif()
if(SIMD_HAVE_CUDA AND SIMD_HAVE_CUBLAS)
  list(APPEND ATLAS_GEMM_SOURCES gemm/cublas_gemm.cu)
endif()
if(SIMD_HAVE_CUDA AND SIMD_HAVE_CUBLASLT)
  list(APPEND ATLAS_GEMM_SOURCES gemm/cublaslt_gemm.cu)
endif()

add_library(atlas_gemm STATIC ${ATLAS_GEMM_SOURCES})
set_target_properties(atlas_gemm PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(atlas_gemm PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/gemm")
target_compile_definitions(atlas_gemm PRIVATE
  ATLAS_GEMM_BUILD=1
  SIMD_HAVE_CUBLAS=$<BOOL:${SIMD_HAVE_CUBLAS}>
  SIMD_HAVE_CUBLASLT=$<BOOL:${SIMD_HAVE_CUBLASLT}>
  SIMD_HAVE_CUTLASS=$<BOOL:${SIMD_HAVE_CUTLASS}>
)
if(SIMD_HAVE_CUDA)
  set_target_properties(atlas_gemm PROPERTIES CUDA_ARCHITECTURES "86")
  target_link_libraries(atlas_gemm PRIVATE CUDA::cudart)
endif()
if(SIMD_HAVE_CUBLAS AND TARGET CUDA::cublas)
  target_link_libraries(atlas_gemm PRIVATE CUDA::cublas)
endif()
if(SIMD_HAVE_CUBLASLT AND TARGET CUDA::cublasLt)
  target_link_libraries(atlas_gemm PRIVATE CUDA::cublasLt)
endif()
target_link_libraries(tensorrt_bridge PRIVATE atlas_gemm)

option(SIMD_BUILD_GEMM_PARITY_TEST "Build standalone atlas_gemm_parity smoke executable" ON)
if(SIMD_BUILD_GEMM_PARITY_TEST)
  add_executable(atlas_gemm_parity gemm/gemm_parity_test.cpp)
  target_link_libraries(atlas_gemm_parity PRIVATE atlas_gemm)
endif()

# ── Install ───────────────────────────────────────────────────────────
install(TARGETS tensorrt_bridge LIBRARY DESTINATION lib RUNTIME DESTINATION lib)
