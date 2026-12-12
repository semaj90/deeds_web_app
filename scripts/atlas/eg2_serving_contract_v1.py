"""Serving contract helpers for EmbeddingGemma 2 ONNX (:8094).

Pure validation and MRL normalization helpers with zero external service calls:
- Context-length budget validation (`512..8192`) with explicit over-context rejection or truncation
- Padded batch token budget check (`len(batch) * max(token_counts)`)
- Non-finite / zero-norm rejection and MRL slicing across `(768, 512, 256, 128)`
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np

ALLOWED_CONTEXT_PROFILES: tuple[int, ...] = (512, 1024, 2048, 4096, 8192)
ALLOWED_MRL_DIMS: tuple[int, ...] = (768, 512, 256, 128)
NATIVE_EMBED_DIM: int = 768


def _sha256_file_v1(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def build_runtime_artifact_manifest_v1(
    *,
    model_root: Path,
    model_file: Path,
    tokenizer_file: Path,
    worker_source_file: Path,
    engine_files: Iterable[Path] = (),
) -> dict[str, object]:
    """Fingerprint model, tokenizer, engines, and the exact worker source."""
    root = model_root.resolve()
    required = (("model_graph", model_file), ("tokenizer", tokenizer_file))
    entries: list[dict[str, object]] = []
    seen: set[str] = set()

    def add(role: str, candidate: Path, *, required_file: bool = False) -> None:
        resolved = candidate.resolve()
        try:
            relative = resolved.relative_to(root).as_posix()
        except ValueError:
            # EPContext graphs and their engines may live in a sealed review/run directory.
            # Record a stable role/name, never an absolute workstation path.
            relative = f"external/{role}/{resolved.name}"
        if relative in seen:
            return
        seen.add(relative)
        if not resolved.is_file():
            if required_file:
                raise ValueError(f"RUNTIME_ARTIFACT_REQUIRED:{relative}")
            return
        entries.append({"role": role, "path": relative, "bytes": resolved.stat().st_size, "sha256": _sha256_file_v1(resolved)})

    for role, candidate in required:
        add(role, candidate, required_file=True)
    add("worker_source", worker_source_file, required_file=True)

    # ONNX external tensor data is commonly stored beside the graph as <graph>.onnx_data.
    external_data = model_file.with_name(model_file.name + "_data")
    add("external_weights", external_data)

    for name in (
        "config.json", "config_sentence_transformers.json", "processor_config.json",
        "preprocessor_config.json", "tokenizer_config.json", "chat_template.jinja",
    ):
        add("model_config", root / name)
    for engine in sorted(engine_files, key=lambda item: item.as_posix().casefold()):
        add("execution_engine", engine)

    entries.sort(key=lambda item: (str(item["role"]), str(item["path"])))
    canonical = json.dumps(
        {"schema": "atlas.eg2-runtime-artifact-manifest.v1", "files": entries},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    manifest_sha256 = hashlib.sha256(canonical).hexdigest()
    model_sha = next(str(item["sha256"]) for item in entries if item["role"] == "model_graph")
    tokenizer_sha = next(str(item["sha256"]) for item in entries if item["role"] == "tokenizer")
    worker_source_sha = next(str(item["sha256"]) for item in entries if item["role"] == "worker_source")
    external = [item for item in entries if item["role"] == "external_weights"]
    configs = {str(item["path"]): str(item["sha256"]) for item in entries if item["role"] == "model_config"}
    engines = [
        {"name": Path(str(item["path"])).name, "sha256": str(item["sha256"])}
        for item in entries if item["role"] == "execution_engine"
    ]
    return {
        "schema": "atlas.eg2-runtime-artifact-manifest.v1",
        "manifest_sha256": manifest_sha256,
        "files": entries,
        "model_file_sha256": model_sha,
        "tokenizer_sha256": tokenizer_sha,
        "worker_source_sha256": worker_source_sha,
        "external_data_sha256": str(external[0]["sha256"]) if external else None,
        "processor_config_sha256": configs.get("processor_config.json"),
        "engines": engines,
        "canonical_authority": False,
        "writes_performed": False,
    }


CPU_MEMORY_PROFILES: tuple[str, ...] = ("default", "constrained")


def apply_cpu_memory_profile_v1(session_options: object, *, profile: str, provider_mode: str) -> str:
    """Opt-in low-memory settings for CPU ONNX Runtime sessions.

    ONNX Runtime selects its AVX2 / AVX-512 kernels itself; this only controls memory retention.
    Measured 2026-11-29 (EG2 q8 text, 64 real chunks, batch 8, one run per setting): peak committed
    memory about 2,745 -> 1,135 MiB, identical vectors, 12-20% lower throughput.
    """
    if profile not in CPU_MEMORY_PROFILES:
        raise ValueError(f"INVALID_CPU_MEMORY_PROFILE:{profile}")
    if profile == "constrained":
        if provider_mode != "cpu":
            raise ValueError("CPU_MEMORY_PROFILE_REQUIRES_CPU_PROVIDER_MODE")
        session_options.enable_cpu_mem_arena = False
        session_options.enable_mem_pattern = False
    return profile


def validate_context_budget_v1(
    token_counts: Sequence[int],
    *,
    max_tokens: int,
    reject_over_context: bool = True,
    max_padded_tokens: int | None = None,
) -> dict[str, object]:
    """Validates batch token counts against context and optional padded-token budgets."""
    if not token_counts:
        raise ValueError("TOKEN_COUNTS_REQUIRED")
    if max_tokens < 1 or max_tokens > 8192:
        raise ValueError(f"INVALID_MAX_TOKENS:{max_tokens}")

    counts = [int(c) for c in token_counts]
    if any(c < 0 for c in counts):
        raise ValueError("NEGATIVE_TOKEN_COUNT")

    over_indices = [i for i, c in enumerate(counts) if c > max_tokens]
    if reject_over_context and over_indices:
        raise ValueError(f"OVER_CONTEXT_INPUTS:indices={over_indices}:max_tokens={max_tokens}")

    effective_max = min(max(counts), max_tokens)
    padded_tokens = len(counts) * effective_max
    if max_padded_tokens is not None and max_padded_tokens > 0 and padded_tokens > max_padded_tokens:
        raise ValueError(f"PADDED_TOKEN_BUDGET_EXCEEDED:{padded_tokens}>{max_padded_tokens}")

    return {
        "tokenCounts": counts,
        "overContextIndices": over_indices,
        "truncatedCount": len(over_indices),
        "effectiveWidth": effective_max,
        "paddedTokens": padded_tokens,
    }


def normalize_and_slice_mrl_v1(
    base_vectors: np.ndarray,
    dims: Sequence[int],
) -> dict[str, np.ndarray]:
    """Validates [N, 768] finite non-zero vectors and slices/L2-normalizes requested MRL dims."""
    arr = np.asarray(base_vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != NATIVE_EMBED_DIM:
        raise ValueError(f"EXPECTED_N_BY_768_VECTORS:got={arr.shape}")
    if not np.isfinite(arr).all():
        raise ValueError("NON_FINITE_EMBEDDING_VALUES")

    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    if np.any(norms <= 0.0):
        raise ValueError("ZERO_NORM_EMBEDDING_VECTOR")
    arr_norm = arr / norms

    if not dims:
        raise ValueError("MRL_DIMS_REQUIRED")
    out: dict[str, np.ndarray] = {}
    for d in dims:
        if d not in ALLOWED_MRL_DIMS:
            raise ValueError(f"UNSUPPORTED_MRL_DIM:{d}")
        if d == NATIVE_EMBED_DIM:
            out[str(d)] = arr_norm
        else:
            sliced = arr_norm[:, :d]
            s_norms = np.linalg.norm(sliced, axis=1, keepdims=True)
            if np.any(s_norms <= 0.0) or not np.isfinite(s_norms).all():
                raise ValueError(f"ZERO_NORM_MRL_SLICE:{d}")
            out[str(d)] = sliced / s_norms
    return out
