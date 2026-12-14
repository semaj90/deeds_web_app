import ctypes
import os
import pathlib
import pytest
import torch

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CPU_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_cpu_topk_v1.dll"
LIBTORCH_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_libtorch_2_8_cu128.dll"
CUBLASLT_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_cublaslt_cu128.dll"
CUBLASLT_CU130_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_cublaslt_cu130.dll"
CUDA_BIN_DIR = pathlib.Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.8\bin")
CUDA_13_BIN_DIR = pathlib.Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.0\bin\x64")

ATLAS_NATIVE_ABI_V1 = (1 << 16) | 0
ATLAS_STATUS_OK = 0
ATLAS_DTYPE_F32 = 1
ATLAS_DEVICE_CPU_HOST = 1
ATLAS_DEVICE_CUDA = 3
ATLAS_LAYOUT_CONTIGUOUS = 1
ATLAS_TENSOR_FLAG_CALLER_OWNED = 1 << 0
ATLAS_TENSOR_FLAG_READ_ONLY = 1 << 1
ATLAS_CAP_CUDA_COMPUTE = 1 << 1
ATLAS_CAP_BATCH_COSINE_TOPK = 1 << 2


class AtlasConfigV1(ctypes.Structure):
    _fields_ = [
        ("struct_size", ctypes.c_uint32),
        ("abi_version", ctypes.c_uint32),
        ("preferred_device", ctypes.c_uint32),
        ("device_index", ctypes.c_uint32),
        ("max_threads", ctypes.c_uint32),
        ("deterministic_required", ctypes.c_uint32),
        ("memory_budget_bytes", ctypes.c_uint64),
    ]


class AtlasTensorViewV1(ctypes.Structure):
    _fields_ = [
        ("struct_size", ctypes.c_uint32),
        ("abi_version", ctypes.c_uint32),
        ("dtype", ctypes.c_uint32),
        ("device", ctypes.c_uint32),
        ("layout", ctypes.c_uint32),
        ("flags", ctypes.c_uint32),
        ("ndim", ctypes.c_uint32),
        ("alignment_bytes", ctypes.c_uint32),
        ("byte_length", ctypes.c_uint64),
        ("data_ptr", ctypes.c_void_p),
        ("shape", ctypes.c_int64 * 4),
        ("strides", ctypes.c_int64 * 4),
    ]


class AtlasTopKOutputV1(ctypes.Structure):
    _fields_ = [
        ("struct_size", ctypes.c_uint32),
        ("abi_version", ctypes.c_uint32),
        ("query_count", ctypes.c_uint32),
        ("k", ctypes.c_uint32),
        ("out_indices", ctypes.POINTER(ctypes.c_uint32)),
        ("out_scores", ctypes.POINTER(ctypes.c_float)),
    ]


class AtlasStatusRecordV1(ctypes.Structure):
    _fields_ = [
        ("struct_size", ctypes.c_uint32),
        ("abi_version", ctypes.c_uint32),
        ("code", ctypes.c_int32),
        ("reserved", ctypes.c_uint32),
        ("message", ctypes.c_char * 256),
    ]


CREATE_CTX_FN = ctypes.CFUNCTYPE(ctypes.c_int32, ctypes.POINTER(AtlasConfigV1), ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(AtlasStatusRecordV1))
DESTROY_CTX_FN = ctypes.CFUNCTYPE(None, ctypes.c_void_p)
TOPK_FN = ctypes.CFUNCTYPE(ctypes.c_int32, ctypes.c_void_p, ctypes.POINTER(AtlasTensorViewV1), ctypes.POINTER(AtlasTensorViewV1), ctypes.POINTER(AtlasTopKOutputV1), ctypes.POINTER(AtlasStatusRecordV1))
FREE_FN = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_void_p)


class AtlasNativeBackendVTableV1(ctypes.Structure):
    _fields_ = [
        ("struct_size", ctypes.c_uint32),
        ("abi_version", ctypes.c_uint32),
        ("capabilities", ctypes.c_uint64),
        ("backend_name", ctypes.c_char_p),
        ("backend_revision", ctypes.c_char_p),
        ("create_context", CREATE_CTX_FN),
        ("destroy_context", DESTROY_CTX_FN),
        ("batch_cosine_topk", TOPK_FN),
        ("free_backend_buffer", FREE_FN),
    ]


def _load_vtable(dll_path: pathlib.Path) -> tuple[ctypes.CDLL, AtlasNativeBackendVTableV1]:
    torch_lib = pathlib.Path(torch.__file__).resolve().parent / "lib"
    if hasattr(os, "add_dll_directory"):
        if torch_lib.exists():
            os.add_dll_directory(str(torch_lib))
        if CUDA_BIN_DIR.exists():
            os.add_dll_directory(str(CUDA_BIN_DIR))
        if CUDA_13_BIN_DIR.exists():
            os.add_dll_directory(str(CUDA_13_BIN_DIR))
    lib = ctypes.CDLL(str(dll_path))
    lib.atlas_discover_backend_v1.argtypes = [ctypes.POINTER(AtlasNativeBackendVTableV1)]
    lib.atlas_discover_backend_v1.restype = ctypes.c_int32
    vtable = AtlasNativeBackendVTableV1(struct_size=ctypes.sizeof(AtlasNativeBackendVTableV1))
    assert lib.atlas_discover_backend_v1(ctypes.byref(vtable)) == ATLAS_STATUS_OK
    return lib, vtable


def _view(tensor: torch.Tensor) -> AtlasTensorViewV1:
    t = tensor.contiguous()
    return AtlasTensorViewV1(
        struct_size=ctypes.sizeof(AtlasTensorViewV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        dtype=ATLAS_DTYPE_F32,
        device=ATLAS_DEVICE_CPU_HOST,
        layout=ATLAS_LAYOUT_CONTIGUOUS,
        flags=ATLAS_TENSOR_FLAG_CALLER_OWNED | ATLAS_TENSOR_FLAG_READ_ONLY,
        ndim=2,
        alignment_bytes=4,
        byte_length=t.numel() * 4,
        data_ptr=t.data_ptr(),
        shape=(t.shape[0], t.shape[1], 0, 0),
        strides=(t.stride(0), t.stride(1), 0, 0),
    )


def _run_topk(vtable: AtlasNativeBackendVTableV1, preferred_device: int, q: torch.Tensor, c: torch.Tensor, k: int) -> tuple[torch.Tensor, torch.Tensor, str]:
    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=preferred_device,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=64 * 1024 * 1024,
    )
    ctx = ctypes.c_void_p()
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=ATLAS_NATIVE_ABI_V1)
    assert vtable.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status)) == ATLAS_STATUS_OK

    q_view = _view(q)
    c_view = _view(c)
    out_idx = torch.full((q.shape[0], k), 999, dtype=torch.uint32)
    out_scr = torch.zeros((q.shape[0], k), dtype=torch.float32)
    topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=q.shape[0],
        k=k,
        out_indices=ctypes.cast(out_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(out_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )
    assert vtable.batch_cosine_topk(ctx, ctypes.byref(q_view), ctypes.byref(c_view), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    msg = status.message.decode("utf-8", errors="replace")
    vtable.destroy_context(ctx)
    return out_idx, out_scr, msg


@pytest.mark.skipif(not torch.cuda.is_available(), reason="CUDA required for cuBLASLt parity test")
def test_three_way_cpu_libtorch_cublaslt_parity() -> None:
    _cpu_lib, cpu = _load_vtable(CPU_DLL_PATH)
    _lt_lib, libtorch = _load_vtable(LIBTORCH_DLL_PATH)
    _cb_lib, cublaslt = _load_vtable(CUBLASLT_DLL_PATH)
    _cb13_lib, cublaslt_13 = _load_vtable(CUBLASLT_CU130_DLL_PATH)

    assert cublaslt.backend_name == b"atlas_backend_cublaslt_cu128"
    assert (cublaslt.capabilities & ATLAS_CAP_CUDA_COMPUTE) != 0
    assert (cublaslt.capabilities & ATLAS_CAP_BATCH_COSINE_TOPK) != 0

    torch.manual_seed(777)
    q = torch.randn(12, 256, dtype=torch.float32)
    c = torch.randn(128, 256, dtype=torch.float32)
    c[4] = q[0].clone()
    c[9] = q[0].clone()
    k = 8

    cpu_idx, cpu_scr, _ = _run_topk(cpu, ATLAS_DEVICE_CPU_HOST, q, c, k)
    lt_idx, lt_scr, lt_msg = _run_topk(libtorch, ATLAS_DEVICE_CUDA, q, c, k)
    cb_idx, cb_scr, cb_msg = _run_topk(cublaslt, ATLAS_DEVICE_CUDA, q, c, k)
    cb13_idx, cb13_scr, cb13_msg = _run_topk(cublaslt_13, ATLAS_DEVICE_CUDA, q, c, k)

    assert "executed=cuda" in lt_msg
    assert "executed=cublaslt" in cb_msg
    assert "executed=cublaslt" in cb13_msg

    assert float((cb_scr - cpu_scr).abs().max()) < 1e-5
    assert float((cb_scr - lt_scr).abs().max()) < 1e-5
    assert float((cb13_scr - cpu_scr).abs().max()) < 1e-5
    assert float((cb13_scr - cb_scr).abs().max()) < 1e-5
    assert cb_idx[0, 0].item() == 4
    assert cb_idx[0, 1].item() == 9
    assert torch.equal(cb_idx[0], cpu_idx[0])
    assert torch.equal(cb13_idx[0], cpu_idx[0])
    assert torch.equal(lt_idx[0], cpu_idx[0])


@pytest.mark.skipif(not torch.cuda.is_available(), reason="CUDA required for stale-pointer test")
def test_cublaslt_corpus_cache_detects_reused_pointer_mutation() -> None:
    _cb13_lib, cublaslt_13 = _load_vtable(CUBLASLT_CU130_DLL_PATH)
    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=ATLAS_DEVICE_CUDA,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=64 * 1024 * 1024,
    )
    ctx = ctypes.c_void_p()
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=ATLAS_NATIVE_ABI_V1)
    assert cublaslt_13.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status)) == ATLAS_STATUS_OK

    torch.manual_seed(55)
    q = torch.randn(1, 64, dtype=torch.float32)
    c = torch.randn(32, 64, dtype=torch.float32)
    c[2] = q[0].clone()
    c[10] = -q[0].clone()

    qv = _view(q)
    cv = _view(c)
    out_idx = torch.zeros((1, 3), dtype=torch.uint32)
    out_scr = torch.zeros((1, 3), dtype=torch.float32)
    topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=1,
        k=3,
        out_indices=ctypes.cast(out_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(out_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )

    assert cublaslt_13.batch_cosine_topk(ctx, ctypes.byref(qv), ctypes.byref(cv), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    assert "corpus_cache=MISS" in status.message.decode("utf-8", "replace")
    assert out_idx[0, 0].item() == 2

    # Second call with unchanged bytes must hit GPU-resident corpus cache
    assert cublaslt_13.batch_cosine_topk(ctx, ctypes.byref(qv), ctypes.byref(cv), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    assert "corpus_cache=HIT" in status.message.decode("utf-8", "replace")

    # Mutate corpus in-place at the SAME data_ptr: content digest must invalidate cache!
    c[2] = -q[0].clone()
    c[10] = q[0].clone()
    assert cublaslt_13.batch_cosine_topk(ctx, ctypes.byref(qv), ctypes.byref(cv), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    assert "corpus_cache=MISS" in status.message.decode("utf-8", "replace")
    assert out_idx[0, 0].item() == 10

    cublaslt_13.destroy_context(ctx)
