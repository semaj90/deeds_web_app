import ctypes
import pathlib
import torch
import torch.nn.functional as F

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
DLL_PATH = REPO_ROOT / ".tmp" / "atlas" / "atlas_backend_cpu_topk_v1.dll"

ATLAS_NATIVE_ABI_V1 = (1 << 16) | 0
ATLAS_DTYPE_F32 = 1
ATLAS_DEVICE_CPU_HOST = 1
ATLAS_LAYOUT_CONTIGUOUS = 1
ATLAS_TENSOR_FLAG_CALLER_OWNED = 1 << 0
ATLAS_TENSOR_FLAG_READ_ONLY = 1 << 1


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


def test_c_abi_cpu_cosine_topk_matches_pytorch_and_canonical_tie_order() -> None:
    lib = ctypes.CDLL(str(DLL_PATH))
    lib.atlas_discover_backend_v1.argtypes = [ctypes.POINTER(AtlasNativeBackendVTableV1)]
    lib.atlas_discover_backend_v1.restype = ctypes.c_int32

    vtable = AtlasNativeBackendVTableV1(struct_size=ctypes.sizeof(AtlasNativeBackendVTableV1))
    assert lib.atlas_discover_backend_v1(ctypes.byref(vtable)) == 0
    assert vtable.backend_name == b"atlas_backend_cpu_topk_v1"

    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=ATLAS_DEVICE_CPU_HOST,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=1024 * 1024,
    )
    ctx = ctypes.c_void_p()
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=ATLAS_NATIVE_ABI_V1)
    assert vtable.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status)) == 0

    torch.manual_seed(42)
    q = torch.randn(4, 64, dtype=torch.float32)
    c = torch.randn(32, 64, dtype=torch.float32)
    # Force an exact tie between ordinals 3 and 7 for query 0
    c[3] = q[0].clone()
    c[7] = q[0].clone()

    k = 5
    out_idx = torch.full((4, k), 999, dtype=torch.uint32)
    out_scr = torch.zeros((4, k), dtype=torch.float32)
    q_view = _view(q)
    c_view = _view(c)
    topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=4,
        k=k,
        out_indices=ctypes.cast(out_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(out_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )

    assert vtable.batch_cosine_topk(ctx, ctypes.byref(q_view), ctypes.byref(c_view), ctypes.byref(topk), ctypes.byref(status)) == 0

    # PyTorch reference with canonical tie-break (score desc, ordinal asc)
    sim = F.normalize(q, dim=1) @ F.normalize(c, dim=1).T
    ref_vals, ref_idx = torch.topk(sim, k=k, dim=1)
    assert float((out_scr - ref_vals).abs().max()) < 1e-5
    # Tie on query 0 must place ordinal 3 before ordinal 7
    assert out_idx[0, 0].item() == 3
    assert out_idx[0, 1].item() == 7

    vtable.destroy_context(ctx)


def test_c_abi_v1_1_backward_compat_and_mrl_prefix_renorm_768() -> None:
    lib = ctypes.CDLL(str(DLL_PATH))

    CREATE_FN = ctypes.CFUNCTYPE(
        ctypes.c_int32,
        ctypes.POINTER(AtlasConfigV1),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(AtlasStatusRecordV1),
    )
    DESTROY_FN = ctypes.CFUNCTYPE(None, ctypes.c_void_p)
    MRL_FN = ctypes.CFUNCTYPE(
        ctypes.c_int32,
        ctypes.c_void_p,
        ctypes.POINTER(AtlasTensorViewV1),
        ctypes.c_uint32,
        ctypes.POINTER(ctypes.c_float),
        ctypes.c_uint64,
        ctypes.POINTER(AtlasStatusRecordV1),
    )

    class OldV10VTableWithCanary(ctypes.Structure):
        _fields_ = [
            ("struct_size", ctypes.c_uint32),
            ("abi_version", ctypes.c_uint32),
            ("capabilities", ctypes.c_uint64),
            ("backend_name", ctypes.c_char_p),
            ("backend_revision", ctypes.c_char_p),
            ("create_context", ctypes.c_void_p),
            ("destroy_context", ctypes.c_void_p),
            ("batch_cosine_topk", ctypes.c_void_p),
            ("free_backend_buffer", ctypes.c_void_p),
            ("canary", ctypes.c_uint64),
        ]

    old_vt = OldV10VTableWithCanary(struct_size=64, canary=0xDEADBEEFCAFEBABE)
    assert lib.atlas_discover_backend_v1(ctypes.byref(old_vt)) == 0
    assert old_vt.canary == 0xDEADBEEFCAFEBABE
    assert old_vt.struct_size == 64
    assert (old_vt.capabilities & (1 << 6)) == 0

    class VTableV11(ctypes.Structure):
        _fields_ = [
            ("struct_size", ctypes.c_uint32),
            ("abi_version", ctypes.c_uint32),
            ("capabilities", ctypes.c_uint64),
            ("backend_name", ctypes.c_char_p),
            ("backend_revision", ctypes.c_char_p),
            ("create_context", CREATE_FN),
            ("destroy_context", DESTROY_FN),
            ("batch_cosine_topk", ctypes.c_void_p),
            ("free_backend_buffer", ctypes.c_void_p),
            ("mrl_prefix_renorm_f32", MRL_FN),
        ]

    vt = VTableV11(struct_size=ctypes.sizeof(VTableV11))
    assert vt.struct_size == 72
    assert lib.atlas_discover_backend_v1(ctypes.byref(vt)) == 0
    assert (vt.capabilities & (1 << 6)) != 0
    assert bool(vt.mrl_prefix_renorm_f32)

    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=vt.abi_version,
        preferred_device=ATLAS_DEVICE_CPU_HOST,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=64 * 1024 * 1024,
    )
    ctx = ctypes.c_void_p()
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=vt.abi_version)
    assert vt.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status)) == 0

    torch.manual_seed(7)
    x = torch.randn(16, 768, dtype=torch.float32)
    x_view = _view(x)
    for out_dim in (512, 256, 128):
        y = torch.zeros(16, out_dim, dtype=torch.float32)
        rc = vt.mrl_prefix_renorm_f32(
            ctx,
            ctypes.byref(x_view),
            out_dim,
            ctypes.cast(y.data_ptr(), ctypes.POINTER(ctypes.c_float)),
            y.numel() * 4,
            ctypes.byref(status),
        )
        assert rc == 0
        ref = F.normalize(x[:, :out_dim].double(), dim=1).float()
        assert float((y - ref).abs().max()) < 1e-6
        assert float((y.norm(dim=1) - 1.0).abs().max()) < 1e-5

    # Overlap rejection
    assert (
        vt.mrl_prefix_renorm_f32(
            ctx,
            ctypes.byref(x_view),
            512,
            ctypes.cast(x.data_ptr(), ctypes.POINTER(ctypes.c_float)),
            x.numel() * 4,
            ctypes.byref(status),
        )
        == 1
    )

    # Atomic failure on NaN in row 2 leaves output buffer untouched
    x_bad = x.clone()
    x_bad[2, 5] = float("nan")
    x_bad_view = _view(x_bad)
    y_canary = torch.full((16, 256), -99.0, dtype=torch.float32)
    assert (
        vt.mrl_prefix_renorm_f32(
            ctx,
            ctypes.byref(x_bad_view),
            256,
            ctypes.cast(y_canary.data_ptr(), ctypes.POINTER(ctypes.c_float)),
            y_canary.numel() * 4,
            ctypes.byref(status),
        )
        == 1
    )
    assert bool((y_canary == -99.0).all())
    vt.destroy_context(ctx)


def test_c_abi_v1_4_radix_sort_u64_stable_parity() -> None:
    lib = ctypes.CDLL(str(DLL_PATH))

    CREATE_FN = ctypes.CFUNCTYPE(
        ctypes.c_int32,
        ctypes.POINTER(AtlasConfigV1),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(AtlasStatusRecordV1),
    )
    DESTROY_FN = ctypes.CFUNCTYPE(None, ctypes.c_void_p)
    RADIX_FN = ctypes.CFUNCTYPE(
        ctypes.c_int32,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.POINTER(ctypes.c_uint32),
        ctypes.c_uint32,
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.POINTER(ctypes.c_uint32),
        ctypes.POINTER(AtlasStatusRecordV1),
    )

    class VTableV14(ctypes.Structure):
        _fields_ = [
            ("struct_size", ctypes.c_uint32),
            ("abi_version", ctypes.c_uint32),
            ("capabilities", ctypes.c_uint64),
            ("backend_name", ctypes.c_char_p),
            ("backend_revision", ctypes.c_char_p),
            ("create_context", CREATE_FN),
            ("destroy_context", DESTROY_FN),
            ("batch_cosine_topk", ctypes.c_void_p),
            ("free_backend_buffer", ctypes.c_void_p),
            ("mrl_prefix_renorm_f32", ctypes.c_void_p),
            ("hamming_range_filter", ctypes.c_void_p),
            ("rotate4d_quaternions", ctypes.c_void_p),
            ("nes_lut_filter_mask", ctypes.c_void_p),
            ("radix_sort_u64", RADIX_FN),
        ]

    vt = VTableV14(struct_size=ctypes.sizeof(VTableV14))
    assert vt.struct_size == 104
    assert lib.atlas_discover_backend_v1(ctypes.byref(vt)) == 0
    assert (vt.capabilities & (1 << 3)) != 0
    assert bool(vt.radix_sort_u64)

    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=vt.abi_version,
        preferred_device=ATLAS_DEVICE_CPU_HOST,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=64 * 1024 * 1024,
    )
    ctx = ctypes.c_void_p()
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=vt.abi_version)
    assert vt.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status)) == 0

    # Composite [kmeans_cluster:16][som_bmu:16][ordinal:32] with duplicate keys to verify stability
    pairs = [
        ((3 << 48) | (120 << 32) | 5, 100),
        ((1 << 48) | (399 << 32) | 2, 101),
        ((3 << 48) | (120 << 32) | 5, 102),
        ((0 << 48) | (0 << 32) | 99999, 103),
        ((1 << 48) | (10 << 32) | 1, 104),
        ((65535 << 48) | (399 << 32) | 42, 105),
    ]
    n = len(pairs)
    k_in = (ctypes.c_uint64 * n)(*[p[0] for p in pairs])
    o_in = (ctypes.c_uint32 * n)(*[p[1] for p in pairs])
    k_out = (ctypes.c_uint64 * n)()
    o_out = (ctypes.c_uint32 * n)()

    assert vt.radix_sort_u64(ctx, k_in, o_in, n, k_out, o_out, ctypes.byref(status)) == 0
    expected = sorted(pairs, key=lambda item: item[0])
    assert list(k_out) == [p[0] for p in expected]
    assert list(o_out) == [p[1] for p in expected]
    vt.destroy_context(ctx)
