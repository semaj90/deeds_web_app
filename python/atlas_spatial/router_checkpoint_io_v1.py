"""Validated SafeTensors + NPZ checkpoint adapter for the 8->16->3 mesh router (211 FP32 values, 844 B).

Supports both `.safetensors` (via `safetensors.numpy`) and `.npz` (`allow_pickle=False`),
enforcing exact tensor names, shapes, float32 dtype, finiteness, positive normalization scales,
bounded file size, and SHA-256 digest verification before admitting weights.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Mapping

import numpy as np

ROUTER_CHECKPOINT_SCHEMA_V1 = "atlas.mesh-router.v1"
ROUTER_CHECKPOINT_AUTHORITY_V1 = "challenger"
ROUTER_MAX_CHECKPOINT_BYTES_V1 = 64 * 1024  # 64 KiB cap (expected payload is 844 B + header)

EXPECTED_ROUTER_TENSOR_SHAPES_V1: dict[str, tuple[int, ...]] = {
    "mean": (8,),
    "scale": (8,),
    "w1": (8, 16),
    "b1": (16,),
    "w2": (16, 3),
    "b2": (3,),
}
EXPECTED_ROUTER_TOTAL_VALUES_V1 = 211
EXPECTED_ROUTER_FP32_BYTES_V1 = 844


def sha256_file_v1(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def validate_router_tensors_v1(tensors: Mapping[str, np.ndarray]) -> dict[str, np.ndarray]:
    got_keys = set(tensors.keys())
    want_keys = set(EXPECTED_ROUTER_TENSOR_SHAPES_V1.keys())
    if got_keys != want_keys:
        raise ValueError(f"ROUTER_TENSOR_KEYS_MISMATCH:got={sorted(got_keys)}")

    validated: dict[str, np.ndarray] = {}
    total_values = 0
    for name, expected_shape in EXPECTED_ROUTER_TENSOR_SHAPES_V1.items():
        arr = np.ascontiguousarray(tensors[name], dtype=np.float32)
        if arr.shape != expected_shape:
            raise ValueError(f"ROUTER_TENSOR_SHAPE_MISMATCH:{name}:{arr.shape}!={expected_shape}")
        if not np.isfinite(arr).all():
            raise ValueError(f"ROUTER_TENSOR_NON_FINITE:{name}")
        if name == "scale" and np.any(arr <= 0.0):
            raise ValueError("ROUTER_SCALE_NON_POSITIVE")
        validated[name] = arr
        total_values += int(arr.size)

    if total_values != EXPECTED_ROUTER_TOTAL_VALUES_V1:
        raise ValueError(f"ROUTER_VALUE_COUNT_MISMATCH:{total_values}")
    return validated


def save_router_weights_v1(path: Path | str, tensors: Mapping[str, np.ndarray]) -> dict[str, object]:
    target = Path(path)
    arrays = validate_router_tensors_v1(tensors)
    target.parent.mkdir(parents=True, exist_ok=True)

    if target.suffix == ".safetensors":
        from safetensors.numpy import save_file

        save_file(
            arrays,
            str(target),
            metadata={
                "schema": ROUTER_CHECKPOINT_SCHEMA_V1,
                "authority": ROUTER_CHECKPOINT_AUTHORITY_V1,
            },
        )
    elif target.suffix == ".npz":
        np.savez_compressed(target, **arrays)
    else:
        raise ValueError(f"ROUTER_UNSUPPORTED_CHECKPOINT_FORMAT:{target.suffix}")

    size = target.stat().st_size
    if size > ROUTER_MAX_CHECKPOINT_BYTES_V1:
        raise ValueError(f"ROUTER_CHECKPOINT_TOO_LARGE:{size}")

    return {
        "schema": ROUTER_CHECKPOINT_SCHEMA_V1,
        "authority": ROUTER_CHECKPOINT_AUTHORITY_V1,
        "format": target.suffix.lstrip("."),
        "bytes": size,
        "fp32PayloadBytes": EXPECTED_ROUTER_FP32_BYTES_V1,
        "sha256": sha256_file_v1(target),
    }


def load_router_weights_v1(
    path: Path | str,
    *,
    expected_sha256: str | None = None,
) -> dict[str, np.ndarray]:
    target = Path(path)
    size = target.stat().st_size
    if size <= 0 or size > ROUTER_MAX_CHECKPOINT_BYTES_V1:
        raise ValueError(f"ROUTER_CHECKPOINT_SIZE_INVALID:{size}")

    if expected_sha256 is not None:
        actual = sha256_file_v1(target)
        if actual != expected_sha256:
            raise ValueError(f"ROUTER_CHECKPOINT_SHA256_MISMATCH:{actual}!={expected_sha256}")

    if target.suffix == ".safetensors":
        from safetensors.numpy import load_file

        raw = load_file(str(target))
    elif target.suffix == ".npz":
        with np.load(target, allow_pickle=False) as loaded:
            raw = {name: loaded[name] for name in loaded.files}
    else:
        raise ValueError(f"ROUTER_UNSUPPORTED_CHECKPOINT_FORMAT:{target.suffix}")

    return validate_router_tensors_v1(raw)
