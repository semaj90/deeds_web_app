#!/usr/bin/env python3
"""Read-only local inventory and SHA-256 verifier for EmbeddingGemma 2 ONNX artifacts.

Does not download models, load ONNX Runtime sessions, or mutate datastores.
`canonicalAuthority: False`, `writesPerformed: False`.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
from typing import Any

EXPECTED_FILES: tuple[str, ...] = (
    "onnx/model_quantized.onnx",
    "onnx/model_quantized.onnx_data",
    "onnx/vision_encoder_quantized.onnx",
    "onnx/vision_encoder_quantized.onnx_data",
    "onnx/audio_encoder_quantized.onnx",
    "onnx/audio_encoder_quantized.onnx_data",
    "tokenizer.json",
    "tokenizer_config.json",
    "config.json",
    "processor_config.json",
    "preprocessor_config.json",
    "config_sentence_transformers.json",
)


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _inspect_onnx_metadata(onnx_path: Path, model_root: Path) -> dict[str, Any]:
    if importlib.util.find_spec("onnx") is None:
        return {"status": "BLOCKED_ONNX_PACKAGE_UNAVAILABLE"}
    import onnx  # type: ignore

    model = onnx.load(str(onnx_path), load_external_data=False)
    external_refs: list[str] = []
    for init in model.graph.initializer:
        for entry in init.external_data:
            if entry.key == "location" and entry.value not in external_refs:
                loc = entry.value
                resolved = (onnx_path.parent / loc).resolve()
                if not resolved.is_relative_to(model_root.resolve()):
                    raise ValueError(f"EXTERNAL_DATA_PATH_TRAVERSAL:{onnx_path.name}:{loc}")
                external_refs.append(loc)
    return {
        "status": "PROVEN",
        "opsetImports": [{"domain": op.domain or "ai.onnx", "version": int(op.version)} for op in model.opset_import],
        "inputs": [inp.name for inp in model.graph.input],
        "outputs": [out.name for out in model.graph.output],
        "externalDataLocations": external_refs,
    }


def build_eg2_model_manifest_v1(model_root: Path, *, revision: str = "UNVERIFIED") -> dict[str, Any]:
    root = model_root.resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"EG2_MODEL_ROOT_NOT_FOUND:{root}")

    artifacts: dict[str, Any] = {}
    total_onnx_bytes = 0
    for rel in EXPECTED_FILES:
        target = (root / rel).resolve()
        if not target.is_relative_to(root):
            raise ValueError(f"PATH_TRAVERSAL_REJECTED:{rel}")
        if not target.is_file():
            artifacts[rel] = {"present": False, "bytes": 0, "sha256": None}
            continue
        size = int(target.stat().st_size)
        if rel.startswith("onnx/"):
            total_onnx_bytes += size
        entry: dict[str, Any] = {
            "present": True,
            "bytes": size,
            "sha256": f"sha256:{_file_sha256(target)}",
        }
        if rel.endswith(".onnx"):
            entry["onnxMetadata"] = _inspect_onnx_metadata(target, root)
        artifacts[rel] = entry

    artifact_identity = {
        rel: {key: artifacts[rel][key] for key in ("present", "bytes", "sha256")}
        for rel in sorted(artifacts)
    }
    manifest_sha256 = hashlib.sha256(
        json.dumps(
            {"schema": "atlas.eg2-model-manifest.v1", "artifacts": artifact_identity},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    missing_files = [rel for rel, entry in artifacts.items() if not entry["present"]]
    metadata_status = (
        "PROVEN"
        if all(
            artifacts[rel].get("onnxMetadata", {}).get("status") == "PROVEN"
            for rel in EXPECTED_FILES if rel.endswith(".onnx")
        )
        else "PARTIAL"
    )

    return {
        "schema": "atlas.eg2-model-manifest.v1",
        "status": "ARTIFACT_SET_HASHED" if not missing_files else "ARTIFACT_SET_INCOMPLETE",
        "modelRoot": str(root),
        "declaredRevision": revision,
        "totalOnnxArtifactBytes": total_onnx_bytes,
        "totalOnnxArtifactMiB": round(total_onnx_bytes / (1024 * 1024), 2),
        "artifacts": artifacts,
        "artifactIdentitySha256": f"sha256:{manifest_sha256}",
        "missingFiles": missing_files,
        "onnxMetadataStatus": metadata_status,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default="models/embeddinggemma2/onnx-q8")
    ap.add_argument("--revision", default="UNVERIFIED")
    args = ap.parse_args()
    manifest = build_eg2_model_manifest_v1(Path(args.root), revision=args.revision)
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
