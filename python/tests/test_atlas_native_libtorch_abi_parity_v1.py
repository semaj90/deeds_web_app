import ctypes
import os
import pathlib
import torch

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CPU_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_cpu_topk_v1.dll"
LIBTORCH_DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_libtorch_2_8_cu128.dll"

ATLAS_NATIVE_ABI_V1 = (1 << 16) | 0
ATLAS_STATUS_OK = 0
ATLAS_STATUS_DEVICE_MISMATCH = 5
ATLAS_DTYPE_F32 = 1
ATLAS_DEVICE_CPU_HOST = 1
ATLAS_DEVICE_CUDA = 3
ATLAS_LAYOUT_CONTIGUOUS = 1
ATLAS_TENSOR_FLAG_CALLER_OWNED = 1 << 0
ATLAS_TENSOR_FLAG_READ_ONLY = 1 << 1
ATLAS_CAP_CUDA_COMPUTE = 1 << 1
ATLAS_CAP_BATCH_COSINE_TOPK = 1 << 2
ATLAS_CAP_LIBTORCH = 1 << 5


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
    if hasattr(os, "add_dll_directory") and torch_lib.exists():
        os.add_dll_directory(str(torch_lib))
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


def test_libtorch_c_abi_context_cuda_policy_and_parity() -> None:
    assert LIBTORCH_DLL_PATH.exists(), f"Missing compiled LibTorch DLL: {LIBTORCH_DLL_PATH}"
    assert CPU_DLL_PATH.exists(), f"Missing compiled CPU reference DLL: {CPU_DLL_PATH}"

    _lt_lib, lt = _load_vtable(LIBTORCH_DLL_PATH)
    _cpu_lib, cpu = _load_vtable(CPU_DLL_PATH)

    assert lt.backend_name == b"atlas_backend_libtorch_2_8_cu128"
    assert lt.backend_revision == b"v2.8.0+cu128"
    assert (lt.capabilities & ATLAS_CAP_LIBTORCH) != 0
    assert (lt.capabilities & ATLAS_CAP_BATCH_COSINE_TOPK) != 0

    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=ATLAS_NATIVE_ABI_V1)

    # Invalid CUDA device_index must fail with typed ATLAS_STATUS_DEVICE_MISMATCH
    bad_cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=ATLAS_DEVICE_CUDA,
        device_index=99,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=1024 * 1024,
    )
    bad_ctx = ctypes.c_void_p()
    assert lt.create_context(ctypes.byref(bad_cfg), ctypes.byref(bad_ctx), ctypes.byref(status)) == ATLAS_STATUS_DEVICE_MISMATCH
    assert status.code == ATLAS_STATUS_DEVICE_MISMATCH

    # CPU reference context
    cpu_cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=ATLAS_DEVICE_CPU_HOST,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=1024 * 1024,
    )
    cpu_ctx = ctypes.c_void_p()
    assert cpu.create_context(ctypes.byref(cpu_cfg), ctypes.byref(cpu_ctx), ctypes.byref(status)) == ATLAS_STATUS_OK

    # LibTorch context (CUDA if available, else CPU)
    want_device = ATLAS_DEVICE_CUDA if torch.cuda.is_available() else ATLAS_DEVICE_CPU_HOST
    lt_cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=want_device,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=64 * 1024 * 1024,
    )
    lt_ctx = ctypes.c_void_p()
    assert lt.create_context(ctypes.byref(lt_cfg), ctypes.byref(lt_ctx), ctypes.byref(status)) == ATLAS_STATUS_OK
    msg = status.message.decode("utf-8", errors="replace")
    if torch.cuda.is_available():
        assert (lt.capabilities & ATLAS_CAP_CUDA_COMPUTE) != 0
        assert "device=cuda:0" in msg and "sm=" in msg and "stream=internal_backend_managed" in msg
    else:
        assert "device=cpu" in msg

    torch.manual_seed(123)
    q = torch.randn(8, 128, dtype=torch.float32)
    c = torch.randn(64, 128, dtype=torch.float32)
    c[3] = q[0].clone()
    c[7] = q[0].clone()

    k = 5
    q_view = _view(q)
    c_view = _view(c)

    cpu_idx = torch.full((8, k), 999, dtype=torch.uint32)
    cpu_scr = torch.zeros((8, k), dtype=torch.float32)
    cpu_topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=8,
        k=k,
        out_indices=ctypes.cast(cpu_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(cpu_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )
    assert cpu.batch_cosine_topk(cpu_ctx, ctypes.byref(q_view), ctypes.byref(c_view), ctypes.byref(cpu_topk), ctypes.byref(status)) == ATLAS_STATUS_OK

    lt_idx = torch.full((8, k), 999, dtype=torch.uint32)
    lt_scr = torch.zeros((8, k), dtype=torch.float32)
    lt_topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=8,
        k=k,
        out_indices=ctypes.cast(lt_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(lt_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )
    assert lt.batch_cosine_topk(lt_ctx, ctypes.byref(q_view), ctypes.byref(c_view), ctypes.byref(lt_topk), ctypes.byref(status)) == ATLAS_STATUS_OK

    assert float((lt_scr - cpu_scr).abs().max()) < 1e-5
    assert lt_idx[0, 0].item() == 3
    assert lt_idx[0, 1].item() == 7
    assert torch.equal(lt_idx[0], cpu_idx[0])

    lt.destroy_context(lt_ctx)
    cpu.destroy_context(cpu_ctx)

    # Lifetime safety loop: repeated create/execute/destroy
    for _ in range(10):
        loop_ctx = ctypes.c_void_p()
        assert lt.create_context(ctypes.byref(lt_cfg), ctypes.byref(loop_ctx), ctypes.byref(status)) == ATLAS_STATUS_OK
        assert lt.batch_cosine_topk(loop_ctx, ctypes.byref(q_view), ctypes.byref(c_view), ctypes.byref(lt_topk), ctypes.byref(status)) == ATLAS_STATUS_OK
        lt.destroy_context(loop_ctx)
