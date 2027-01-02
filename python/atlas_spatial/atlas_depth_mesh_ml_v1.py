"""Reference challenger for masked depth-to-2.5D mesh generation.

The existing masked_relief_glb_v1 module remains the geometry and GLB owner. This
module adds a deterministic NumPy geometry-quality router and exports source-pixel
indices alongside the compiler's derived GLB variants. Depth Anything output is
treated as relative proxy depth unless an independently calibrated camera is supplied
by a future, separately versioned adapter.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

try:
    from .masked_relief_glb_v1 import build_masked_relief_geometry, build_relief_variants, load_depth
except ImportError:  # direct CLI execution from this file's directory
    from masked_relief_glb_v1 import build_masked_relief_geometry, build_relief_variants, load_depth

FEATURE_SCHEMA = "atlas.depth-mesh-router-features.v1"
MODEL_SCHEMA = "atlas.depth-mesh-router-mlp.v1"
CLASSES = ("planar", "relief", "discontinuous")
FEATURE_NAMES = (
    "mask_coverage",
    "bbox_aspect",
    "depth_std",
    "depth_interdecile_range",
    "depth_median",
    "gradient_x_mean",
    "gradient_y_mean",
    "jump_fraction",
)


def sha256(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def array_sha256(array: np.ndarray) -> str:
    contiguous = np.ascontiguousarray(array)
    return sha256(contiguous.tobytes())


def extract_features(mask: np.ndarray, depth: np.ndarray, jump_threshold: float = 0.08) -> np.ndarray:
    """Extract eight bounded features from one aligned mask and relative depth map."""
    mask = np.asarray(mask, dtype=bool)
    depth = np.asarray(depth, dtype=np.float32)
    if mask.ndim != 2 or depth.ndim != 2 or mask.shape != depth.shape:
        raise ValueError("MASK_DEPTH_SHAPE_MISMATCH")
    if not mask.any():
        raise ValueError("MASK_EMPTY")
    if not np.isfinite(depth[mask]).all():
        raise ValueError("DEPTH_NONFINITE_INSIDE_MASK")
    height, width = mask.shape
    ys, xs = np.nonzero(mask)
    values = depth[mask].astype(np.float64)
    lo, hi = np.percentile(values, [1, 99])
    normalized = np.clip((depth.astype(np.float64) - lo) / max(float(hi - lo), 1e-6), 0.0, 1.0)
    dx_mask = mask[:, 1:] & mask[:, :-1]
    dy_mask = mask[1:, :] & mask[:-1, :]
    dx = np.abs(normalized[:, 1:] - normalized[:, :-1])[dx_mask]
    dy = np.abs(normalized[1:, :] - normalized[:-1, :])[dy_mask]
    gradients = np.concatenate((dx, dy)) if len(dx) + len(dy) else np.zeros(1, dtype=np.float64)
    bbox_width = max(1, int(xs.max() - xs.min() + 1))
    bbox_height = max(1, int(ys.max() - ys.min() + 1))
    features = np.asarray([
        float(mask.mean()),
        float(bbox_width / bbox_height),
        float(np.std(values)),
        float(np.percentile(values, 90) - np.percentile(values, 10)),
        float(np.median(values)),
        float(dx.mean()) if len(dx) else 0.0,
        float(dy.mean()) if len(dy) else 0.0,
        float(np.mean(gradients > jump_threshold)),
    ], dtype=np.float32)
    if features.shape != (len(FEATURE_NAMES),) or not np.isfinite(features).all():
        raise ValueError("FEATURE_ROW_INVALID")
    return features


def synthetic_examples(seed: int = 20261231, per_class: int = 150) -> tuple[np.ndarray, np.ndarray]:
    """Create synthetic geometry-feature examples; these are not real-scene labels."""
    rng = np.random.default_rng(seed)
    prototypes = np.asarray([
        [0.38, 1.0, 0.012, 0.035, 0.50, 0.012, 0.012, 0.01],
        [0.42, 0.9, 0.110, 0.330, 0.48, 0.040, 0.045, 0.06],
        [0.36, 1.2, 0.210, 0.680, 0.50, 0.160, 0.150, 0.28],
    ], dtype=np.float32)
    scales = np.asarray([0.07, 0.25, 0.06, 0.16, 0.08, 0.07, 0.07, 0.10], dtype=np.float32)
    rows: list[np.ndarray] = []
    labels: list[np.ndarray] = []
    for class_index, prototype in enumerate(prototypes):
        examples = prototype + rng.normal(0, scales, size=(per_class, len(FEATURE_NAMES))).astype(np.float32)
        examples[:, 0] = np.clip(examples[:, 0], 0.02, 0.95)
        examples[:, 1] = np.clip(examples[:, 1], 0.2, 4.0)
        examples[:, 2:4] = np.clip(examples[:, 2:4], 0.0, 1.5)
        examples[:, 4:] = np.clip(examples[:, 4:], 0.0, 1.0)
        rows.append(examples)
        labels.append(np.full(per_class, class_index, dtype=np.int64))
    return np.concatenate(rows), np.concatenate(labels)


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exp = np.exp(np.clip(shifted, -60.0, 60.0))
    return exp / np.maximum(exp.sum(axis=1, keepdims=True), 1e-12)


def train_router(seed: int = 20261231, epochs: int = 240) -> dict[str, Any]:
    """Train a small one-hidden-layer MLP with explicit NumPy backpropagation."""
    features, labels = synthetic_examples(seed=seed)
    rng = np.random.default_rng(seed + 1)
    train_indices: list[int] = []
    holdout_indices: list[int] = []
    for class_index in range(len(CLASSES)):
        indices = rng.permutation(np.flatnonzero(labels == class_index))
        holdout_indices.extend(indices[:50].tolist())
        train_indices.extend(indices[50:].tolist())
    train_indices = np.asarray(train_indices, dtype=np.int64)
    holdout_indices = np.asarray(holdout_indices, dtype=np.int64)
    mean = features[train_indices].mean(axis=0)
    scale = np.maximum(features[train_indices].std(axis=0), 1e-4)
    x = (features[train_indices] - mean) / scale
    y = labels[train_indices]
    hidden = 16
    w1 = rng.normal(0, math.sqrt(2 / len(FEATURE_NAMES)), size=(len(FEATURE_NAMES), hidden)).astype(np.float32)
    b1 = np.zeros(hidden, dtype=np.float32)
    w2 = rng.normal(0, math.sqrt(1 / hidden), size=(hidden, len(CLASSES))).astype(np.float32)
    b2 = np.zeros(len(CLASSES), dtype=np.float32)
    lr = 0.035
    one_hot = np.eye(len(CLASSES), dtype=np.float32)[y]
    for _ in range(epochs):
        z1 = x @ w1 + b1
        h = np.maximum(z1, 0)
        probs = _softmax(h @ w2 + b2)
        dz2 = (probs - one_hot) / len(x)
        dw2 = h.T @ dz2
        db2 = dz2.sum(axis=0)
        dh = dz2 @ w2.T
        dz1 = dh * (z1 > 0)
        dw1 = x.T @ dz1
        db1 = dz1.sum(axis=0)
        w1 -= lr * dw1.astype(np.float32)
        b1 -= lr * db1.astype(np.float32)
        w2 -= lr * dw2.astype(np.float32)
        b2 -= lr * db2.astype(np.float32)
    heldout = (features[holdout_indices] - mean) / scale
    pred = _softmax(np.maximum(heldout @ w1 + b1, 0) @ w2 + b2).argmax(axis=1)
    accuracy = float(np.mean(pred == labels[holdout_indices]))
    return {
        "schema": MODEL_SCHEMA,
        "featureSchema": FEATURE_SCHEMA,
        "featureNames": list(FEATURE_NAMES),
        "classes": list(CLASSES),
        "seed": seed,
        "trainingExamples": int(len(train_indices)),
        "holdoutExamples": int(len(holdout_indices)),
        "holdoutAccuracy": accuracy,
        "trainingDatasetRevision": sha256(features.tobytes() + labels.tobytes()),
        "calibrated": False,
        "weights": {name: value for name, value in {"mean": mean, "scale": scale, "w1": w1, "b1": b1, "w2": w2, "b2": b2}.items()},
    }


def predict_router(model: dict[str, Any], features: np.ndarray) -> dict[str, Any]:
    if model.get("schema") != MODEL_SCHEMA or model.get("featureSchema") != FEATURE_SCHEMA:
        raise ValueError("ROUTER_MODEL_SCHEMA_UNSUPPORTED")
    if list(model.get("featureNames", [])) != list(FEATURE_NAMES):
        raise ValueError("ROUTER_FEATURE_ABI_MISMATCH")
    w = model["weights"]
    x = ((np.asarray(features, dtype=np.float32) - w["mean"]) / w["scale"])[None, :]
    probs = _softmax(np.maximum(x @ w["w1"] + w["b1"], 0) @ w["w2"] + w["b2"])[0]
    return {"class": CLASSES[int(probs.argmax())], "probabilities": {CLASSES[i]: float(probs[i]) for i in range(len(CLASSES))}, "calibrated": False}


def save_router(model: dict[str, Any], path: Path) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, **model["weights"])
    sidecar = {key: value for key, value in model.items() if key != "weights"}
    sidecar["weightsSha256"] = sha256(path.read_bytes())
    sidecar["weightsPath"] = path.name
    sidecar_path = path.with_suffix(path.suffix + ".json")
    sidecar_path.write_text(json.dumps(sidecar, indent=2), encoding="utf-8")
    return sidecar


def load_router(path: Path) -> dict[str, Any]:
    sidecar = json.loads(path.with_suffix(path.suffix + ".json").read_text(encoding="utf-8"))
    if sha256(path.read_bytes()) != sidecar.get("weightsSha256"):
        raise ValueError("ROUTER_WEIGHTS_CHECKSUM_MISMATCH")
    with np.load(path, allow_pickle=False) as arrays:
        sidecar["weights"] = {name: arrays[name].astype(np.float32) for name in ("mean", "scale", "w1", "b1", "w2", "b2")}
    return sidecar


def build_depth_mesh(rgb_path: Path, mask_path: Path, depth_path: Path, out_dir: Path, *,
                     router_path: Path | None = None, stride: int = 2,
                     jump_threshold: float = 0.08, depth_scale: float = 0.25,
                     invert_depth: bool = False,
                     camera: tuple[float, float, float, float] | None = None,
                     depth_unit: float = 1.0) -> dict[str, Any]:
    if stride < 1 or stride > 16:
        raise ValueError("STRIDE_OUT_OF_RANGE")
    rgb = np.asarray(Image.open(rgb_path).convert("RGB"))
    mask = np.asarray(Image.open(mask_path).convert("L")) > 127
    if rgb.shape[:2] != mask.shape:
        raise ValueError("RGB_MASK_SHAPE_MISMATCH")
    if camera is None:
        depth = load_depth(depth_path, size=(mask.shape[1], mask.shape[0]), invert=invert_depth)
        feature_depth = depth
    else:
        if len(camera) != 4 or not np.isfinite(camera).all():
            raise ValueError("CAMERA_INTRINSICS_INVALID")
        fx, fy, cx, cy = camera
        height, width = mask.shape
        if fx <= 0 or fy <= 0 or not (0 <= cx <= width and 0 <= cy <= height):
            raise ValueError("CAMERA_INTRINSICS_INVALID")
        if not np.isfinite(depth_unit) or depth_unit <= 0:
            raise ValueError("DEPTH_UNIT_INVALID")
        if invert_depth:
            raise ValueError("INVERT_DEPTH_NOT_VALID_FOR_CAMERA_Z")
        depth = load_depth(depth_path)
        if depth.shape != mask.shape:
            raise ValueError("CAMERA_DEPTH_MASK_SHAPE_MISMATCH")
        depth = depth * depth_unit
        # The router was trained on normalized synthetic geometry features. Keep its input
        # comparable while preserving the original camera-Z values for geometry compilation.
        lo, hi = np.percentile(depth[mask], [1, 99])
        feature_depth = np.clip((depth - lo) / max(float(hi - lo), 1e-6), 0.0, 1.0)
    features = extract_features(mask, feature_depth, jump_threshold)
    router_result = predict_router(load_router(router_path), features) if router_path else None
    positions, uvs, indices = build_masked_relief_geometry(
        mask, depth, step=stride, depth_scale=depth_scale,
        jump_threshold=jump_threshold, camera=camera
    )
    if not len(indices):
        raise ValueError("RELIEF_HAS_NO_VALID_TRIANGLES")
    # UVs are emitted by the canonical relief compiler from source pixel coordinates. Recover
    # the exact source pixels after the compiler compacts vertices unused by valid triangles.
    source_ij = np.rint(uvs[:, [1, 0]] * np.asarray([mask.shape[0] - 1, mask.shape[1] - 1])).astype(np.int32)
    if len(source_ij) != len(positions):
        raise ValueError("SOURCE_PIXEL_MAPPING_MISMATCH")
    if not np.all(mask[source_ij[:, 0], source_ij[:, 1]]):
        raise ValueError("SOURCE_PIXEL_MAPPING_OUTSIDE_MASK")
    out_dir.mkdir(parents=True, exist_ok=True)
    geometry_path = out_dir / "geometry.npz"
    np.savez_compressed(geometry_path, positions=positions, uvs=uvs, indices=indices, source_ij=source_ij)
    variants = build_relief_variants(rgb_path, mask_path, depth_path, out_dir,
                                     depth_scale=depth_scale, jump_threshold=jump_threshold,
                                     invert_depth=invert_depth, camera=camera, depth_unit=depth_unit)
    manifest = {
        "schema": "atlas.depth-mesh-ml-reference.v1",
        "authority": "ILLUSTRATIVE_DERIVED_GEOMETRY",
        "depthType": "relative_proxy" if camera is None else "camera_z_input_unverified",
        "calibrated": False,
        "cameraProjection": None if camera is None else {
            "intrinsicsFxFyCxCy": [float(value) for value in camera],
            "depthUnit": float(depth_unit),
            "coordinateFrame": "camera_rub",
            "calibrationStatus": "unverified_input",
        },
        "featureSchema": FEATURE_SCHEMA,
        "features": {name: float(features[i]) for i, name in enumerate(FEATURE_NAMES)},
        "router": router_result,
        "inputSha256": {
            "rgb": sha256(rgb_path.read_bytes()),
            "mask": sha256(mask_path.read_bytes()),
            "depth": sha256(depth_path.read_bytes()),
        },
        "geometry": {
            "path": geometry_path.name,
            "sha256": sha256(geometry_path.read_bytes()),
            "vertices": int(len(positions)),
            "triangles": int(len(indices) // 3),
            "sourcePixelMapping": "source_ij row,column for each vertex",
            "sourcePixelMappingSha256": array_sha256(source_ij),
        },
        "variants": variants["variants"],
        "canonicalAuthority": False,
        "productionAdmission": False,
    }
    encoded = json.dumps(manifest, indent=2).encode("utf-8")
    manifest["manifestSha256"] = sha256(encoded)
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def synthetic_selftest() -> dict[str, Any]:
    height, width = 48, 64
    yy, xx = np.mgrid[:height, :width]
    mask = (((xx - 31.5) / 20) ** 2 + ((yy - 24) / 18) ** 2) < 1
    depth = (0.4 + 0.4 * np.exp(-(((xx - 28) ** 2 + (yy - 20) ** 2) / 170))).astype(np.float32)
    rgb = np.zeros((height, width, 3), dtype=np.uint8)
    rgb[..., 0] = np.clip(90 + xx * 2, 0, 255)
    rgb[..., 1] = np.clip(130 + yy, 0, 255)
    rgb[..., 2] = 170
    features = extract_features(mask, depth)
    model = train_router()
    prediction = predict_router(model, features)
    positions, uvs, indices = build_masked_relief_geometry(mask, depth, step=2)
    source_ij = np.stack(np.nonzero(mask[::2, ::2]), axis=1).astype(np.int32) * 2
    assert len(positions) == len(uvs) == len(source_ij)
    assert len(indices) > 0 and int(indices.max()) < len(positions)
    assert np.isfinite(positions).all() and np.isfinite(uvs).all()
    assert np.all(mask[source_ij[:, 0], source_ij[:, 1]])
    with tempfile.TemporaryDirectory(prefix="atlas-depth-mesh-selftest-") as temp:
        base = Path(temp)
        rgb_path, mask_path, depth_path = base / "rgb.png", base / "mask.png", base / "depth.npy"
        Image.fromarray(rgb).save(rgb_path)
        Image.fromarray(mask.astype(np.uint8) * 255).save(mask_path)
        np.save(depth_path, depth)
        output = build_depth_mesh(rgb_path, mask_path, depth_path, base / "out", stride=2)
        glb_path = base / "out" / "relief-source.glb"
        glb = glb_path.read_bytes()
        assert glb[:4] == b"glTF"
        assert output["geometry"]["vertices"] == len(positions)
        assert sha256(glb) == output["variants"][0]["glbSha256"]
    return {
        "schema": "atlas.depth-mesh-ml-selftest.v1",
        "status": "PASS",
        "syntheticOnly": True,
        "vertices": int(len(positions)),
        "triangles": int(len(indices) // 3),
        "trainingExamples": model["trainingExamples"],
        "holdoutExamples": model["holdoutExamples"],
        "holdoutAccuracy": model["holdoutAccuracy"],
        "routerClass": prediction["class"],
        "routerCalibrated": prediction["calibrated"],
        "sourcePixelMapping": "verified inside mask",
        "glbMagic": "glTF",
        "canonicalAuthority": False,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="atlas_depth_mesh_ml_v1")
    sub = parser.add_subparsers(dest="command", required=True)
    train = sub.add_parser("train", help="train the synthetic geometry router")
    train.add_argument("--out", type=Path, required=True)
    build = sub.add_parser("build", help="build a masked relative-depth or camera-Z 2.5D GLB bundle")
    build.add_argument("--rgb", type=Path, required=True)
    build.add_argument("--mask", type=Path, required=True)
    build.add_argument("--depth", type=Path, required=True)
    build.add_argument("--out", type=Path, required=True)
    build.add_argument("--model", type=Path)
    build.add_argument("--stride", type=int, default=2)
    build.add_argument("--jump-threshold", type=float, default=0.08)
    build.add_argument("--depth-scale", type=float, default=0.25)
    build.add_argument("--invert-depth", action="store_true")
    build.add_argument("--camera", type=float, nargs=4, metavar=("FX", "FY", "CX", "CY"),
                       help="optional pinhole intrinsics in mask pixels; requires aligned camera-Z depth")
    build.add_argument("--depth-unit", type=float, default=1.0,
                       help="metres per depth value when --camera is supplied")
    sub.add_parser("selftest", help="run deterministic synthetic geometry and ML checks")
    args = parser.parse_args(argv)
    try:
        if args.command == "train":
            model = train_router()
            receipt = save_router(model, args.out)
        elif args.command == "build":
            receipt = build_depth_mesh(args.rgb, args.mask, args.depth, args.out,
                                       router_path=args.model, stride=args.stride,
                                       jump_threshold=args.jump_threshold,
                                       depth_scale=args.depth_scale, invert_depth=args.invert_depth,
                                       camera=None if args.camera is None else tuple(args.camera),
                                       depth_unit=args.depth_unit)
        else:
            receipt = synthetic_selftest()
        print(json.dumps(receipt, indent=2))
        return 0
    except (OSError, ValueError, AssertionError) as error:
        parser.exit(2, f"error: {error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
