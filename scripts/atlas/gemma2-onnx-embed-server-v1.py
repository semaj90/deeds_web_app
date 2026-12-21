"""EmbeddingGemma2 ONNX embedding server (EXPERIMENT challenger, port 8094).

Ownership: EG2 ONNX inference worker. PostgreSQL remains the canonical vector
and identity owner. This worker returns vectors only; it never writes to
PostgreSQL, Qdrant, Redis or Neo4j. The batch writer supplies its registered
document recipe; /api/embed requires an explicit registered query task.

Endpoints:
  GET  /health  -> model, providers, dims, limits
  POST /tokenize -> token counts before truncation
  POST /embed   -> {"texts": [...], "dims": [768]} -> vectors per requested dim
  POST /api/embed -> bounded Ollama-shaped request, pinned to google/embeddinggemma-2
  POST /v1/embeddings -> bounded OpenAI-shaped request, pinned to google/embeddinggemma-2 (768d default)

Optional multimodal RTX mode (`GEMMA2_MULTIMODAL_TRT_RTX_ENABLED=1`) loads the
existing Q8 text, vision, and audio graphs through NVIDIA's Python-wheel EP and
exposes authenticated, loopback-only tensor RPC at `/multimodal/run/{modality}`.
It is a separate opt-in profile; it does not change the receipt-matched text
EPContext indexing worker unless that worker is explicitly launched with the
multimodal flag.

Set ORT_PROFILE_PREFIX to capture optional ONNX Runtime profiles. Profiles
are finalized on graceful shutdown. Use one worker for request attribution.

RTX concurrency: the governed launcher fixes ORT_WORKERS=1. FastAPI can accept
overlapping synchronous requests, but ONNX runs acquire that single session
from a bounded pool and queue up to SESSION_ACQUIRE_TIMEOUT_SEC. Prefer bounded
microbatches (the launcher defaults to batch size 4) over multiple RTX sessions.
The CPU :8094 service is an independent Q8 challenger, never an implicit
fallback or a second canonical writer.
"""
from __future__ import annotations

import gc
import hashlib
import importlib.metadata
import signal
import json
import math
import os
import queue
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, List, Literal

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from tokenizers import Tokenizer

try:
    from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (
        decode_rpc_packet_v1,
        encode_rpc_packet_v1,
    )
except ModuleNotFoundError:
    from duckdb_bytea_rpc_packet_v1 import decode_rpc_packet_v1, encode_rpc_packet_v1

try:
    from eg2_serving_contract_v1 import (
        ALLOWED_MRL_DIMS,
        NATIVE_EMBED_DIM,
        apply_cpu_memory_profile_v1,
        build_runtime_artifact_manifest_v1,
        normalize_and_slice_mrl_v1,
        validate_context_budget_v1,
    )
except ImportError:
    from scripts.atlas.eg2_serving_contract_v1 import (
        ALLOWED_MRL_DIMS,
        NATIVE_EMBED_DIM,
        apply_cpu_memory_profile_v1,
        build_runtime_artifact_manifest_v1,
        normalize_and_slice_mrl_v1,
        validate_context_budget_v1,
    )

MODEL_DIR = Path(os.environ.get("GEMMA2_ONNX_DIR", "/models/embeddinggemma2/onnx-q8"))
MODEL_FILE = Path(os.environ.get("GEMMA2_ONNX_FILE", str(MODEL_DIR / "onnx" / "model_quantized.onnx")))
TOKENIZER_FILE = MODEL_DIR / "tokenizer.json"
INTRA_THREADS = max(1, int(os.environ.get("ORT_INTRA_THREADS", "4")))
ORT_WORKERS = max(1, int(os.environ.get("ORT_WORKERS", "2")))
ORT_PROFILE_PREFIX = os.environ.get("ORT_PROFILE_PREFIX", "").strip()
ORT_DISABLE_GRAPH_OPTIMIZATION = os.environ.get("ORT_DISABLE_GRAPH_OPTIMIZATION", "0") == "1"
ORT_PROVIDER_MODE = os.environ.get("ORT_PROVIDER_MODE", "auto").strip().lower()
CPU_MEMORY_PROFILE = os.environ.get("GEMMA2_CPU_MEMORY_PROFILE", "default").strip().lower()
ORT_FALLBACK_TO_CPU = os.environ.get("ORT_FALLBACK_TO_CPU", "1").strip().lower() not in ("0", "false", "no")
TRT_RTX_TARGET_VERSION = "1.7"
TRT_CACHE_DIR = os.environ.get("ORT_TRT_CACHE_DIR", "/tmp/trt-rtx-cache")
MAX_BATCH = int(os.environ.get("GEMMA2_MAX_BATCH", "4"))
MAX_CHARS = int(os.environ.get("GEMMA2_MAX_CHARS", "8000"))
MAX_TOKENS = int(os.environ.get("GEMMA2_MAX_TOKENS", "512"))
REJECT_OVER_CONTEXT = os.environ.get("GEMMA2_REJECT_OVER_CONTEXT", "0") == "1"
MAX_PADDED_TOKENS = int(os.environ.get("GEMMA2_MAX_PADDED_TOKENS", "2048"))
SESSION_ACQUIRE_TIMEOUT_SEC = float(os.environ.get("GEMMA2_SESSION_ACQUIRE_TIMEOUT_SEC", "30.0"))
REPORT_ARTIFACT_HASHES = os.environ.get("GEMMA2_REPORT_ARTIFACT_HASHES", "1") == "1"
# The governed RTX launcher binds the process identity to the shared GPU lease.
INSTANCE_ID = os.environ.get("ATLAS_EG2_WORKER_INSTANCE_ID", "").strip() or uuid.uuid4().hex
SESSION_ID = uuid.uuid4().hex
GPU_LEASE_PATH = Path(os.environ.get("ATLAS_GPU_LEASE_PATH", "").strip()) if os.environ.get("ATLAS_GPU_LEASE_PATH", "").strip() else None
GPU_LEASE_ID = os.environ.get("ATLAS_GPU_LEASE_ID", "").strip()
GPU_LEASE_GENERATION = os.environ.get("ATLAS_GPU_LEASE_GENERATION", "").strip()
GPU_IDENTITY = os.environ.get("ATLAS_GPU_IDENTITY", "").strip()
if not 512 <= MAX_TOKENS <= 8192:
    raise RuntimeError("GEMMA2_MAX_TOKENS must be between 512 and the model's 8192-token context ceiling")
if not 1 <= MAX_BATCH <= 32 or not 1 <= MAX_CHARS <= 65536:
    raise RuntimeError("EG2 request limits are outside the supported bounds")
if MAX_PADDED_TOKENS > 0 and MAX_PADDED_TOKENS < MAX_TOKENS:
    raise RuntimeError("GEMMA2_MAX_PADDED_TOKENS must fit at least one maximum-length input")
ALLOWED_DIMS = ALLOWED_MRL_DIMS
NATIVE_DIM = NATIVE_EMBED_DIM
MODEL_ID = os.environ.get("GEMMA2_MODEL_ID", "onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx")
MULTIMODAL_TRT_RTX_ENABLED = os.environ.get("GEMMA2_MULTIMODAL_TRT_RTX_ENABLED", "0") == "1"
MULTIMODAL_MODEL_ID = os.environ.get("GEMMA2_MULTIMODAL_MODEL_ID", "onnx-community/embeddinggemma-2-ONNX")
MULTIMODAL_MODEL_REVISION = os.environ.get("GEMMA2_MULTIMODAL_MODEL_REVISION", "daa72c51243991dfcaf9f9137d2c573d8f7790c0")
MULTIMODAL_MODEL_DIR = Path(os.environ.get("GEMMA2_MULTIMODAL_ONNX_DIR", str(MODEL_DIR)))
MULTIMODAL_MAX_TENSOR_BYTES = 32 * 1024 * 1024
MULTIMODAL_RPC_TOKEN = os.environ.get("GEMMA2_MULTIMODAL_RPC_TOKEN", "").strip()
MULTIMODAL_PINNED_FILES = (
    "chat_template.jinja", "config.json", "config_sentence_transformers.json",
    "preprocessor_config.json", "processor_config.json", "tokenizer.json",
    "tokenizer_config.json", "onnx/model_quantized.onnx", "onnx/model_quantized.onnx_data",
    "onnx/vision_encoder_quantized.onnx", "onnx/vision_encoder_quantized.onnx_data",
    "onnx/audio_encoder_quantized.onnx", "onnx/audio_encoder_quantized.onnx_data",
)

_session_pool: queue.Queue[ort.InferenceSession] = queue.Queue(maxsize=ORT_WORKERS)
_run_options: ort.RunOptions = ort.RunOptions()


def _handle_sigint_terminate(_signum: int, _frame: object) -> None:
    try:
        _run_options.terminate = True
    except Exception:
        pass


if hasattr(signal, "SIGINT"):
    try:
        signal.signal(signal.SIGINT, _handle_sigint_terminate)
    except ValueError:
        pass
_providers: List[str] = []
_requested_providers: List[str] = []
_tokenizer: Tokenizer | None = None
_count_tokenizer: Tokenizer | None = None
_load_error: str | None = None
_artifacts: dict | None = None
_multimodal_sessions: Dict[str, queue.Queue] = {}
_multimodal_graph_hashes: dict[str, str] = {}
_multimodal_graph_providers: dict[str, str] = {}


def _parse_lease_time_v1(value: object) -> datetime:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("GPU_LEASE_TIMESTAMP_INVALID")
    parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("GPU_LEASE_TIMEZONE_REQUIRED")
    return parsed.astimezone(timezone.utc)


HARD_TOKEN_BUDGET_CAP = int(os.environ.get("GEMMA2_HARD_TOKEN_CAP", "16384"))
SHAPE_BUCKETS_V1 = (64, 128, 256, 512, 1024, 2048, 4096, 8192)


def bucket_seq_len_v1(raw_width: int, max_tokens: int) -> int:
    """Round sequence length up to a small static bucket to prevent TensorRT-RTX#48 host RAM leaks."""
    capped = max(1, min(raw_width, max_tokens))
    for b in SHAPE_BUCKETS_V1:
        if b >= capped and b <= max_tokens:
            return b
    return max_tokens


def validate_forward_token_cap_v1(batch_size: int, bucket_width: int, hard_cap: int = HARD_TOKEN_BUDGET_CAP) -> None:
    if batch_size * bucket_width > hard_cap:
        raise ValueError(f"EG2_FORWARD_TOKEN_CAP_EXCEEDED:{batch_size}*{bucket_width}>{hard_cap}")


def _warmup_trt_rtx_session_v1(sess: ort.InferenceSession) -> None:
    """Immunize against TensorRT-RTX#42 first-inference batch-1 corruption via max-batch warmup."""
    if os.environ.get("GEMMA2_STARTUP_WARMUP", "1") == "0":
        return
    warmup_batch = MAX_BATCH
    warmup_len = min(MAX_TOKENS, 128)
    if MAX_PADDED_TOKENS > 0 and warmup_batch * warmup_len > MAX_PADDED_TOKENS:
        warmup_batch = max(1, min(MAX_BATCH, MAX_PADDED_TOKENS // warmup_len))
    empty = np.zeros((0, 512), dtype=np.float32)
    sess.run(
        ["sentence_embedding"],
        {
            "input_ids": np.ones((warmup_batch, warmup_len), dtype=np.int64),
            "attention_mask": np.ones((warmup_batch, warmup_len), dtype=np.int64),
            "image_features": empty,
            "video_features": empty,
            "audio_features": empty,
        },
    )


def validate_gpu_lease_binding_v1() -> dict | None:
    if ORT_PROVIDER_MODE not in ("trt_rtx", "tensorrt_rtx", "trt-rtx"):
        return None
    if (
        GPU_LEASE_PATH is None
        or not re.fullmatch(r"[a-fA-F0-9]{32}", GPU_LEASE_ID)
        or not re.fullmatch(r"[a-fA-F0-9]{32}", INSTANCE_ID)
        or not re.fullmatch(r"[0-9]{1,10}", GPU_LEASE_GENERATION)
        or not re.fullmatch(r"GPU-[A-Za-z0-9-]{8,128}", GPU_IDENTITY)
    ):
        raise ValueError("GPU_LEASE_BINDING_ENVIRONMENT_INVALID")
    try:
        lease = json.loads(GPU_LEASE_PATH.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise ValueError("GPU_LEASE_FILE_UNREADABLE") from exc
    if not isinstance(lease, dict):
        raise ValueError("GPU_LEASE_FILE_SCHEMA_INVALID")
    if lease.get("schema") != "atlas.gpu-vram-lease.v1" or lease.get("status") != "GPU_LEASE_GRANTED":
        raise ValueError("GPU_LEASE_NOT_ACTIVE")
    generation = lease.get("generation")
    if type(generation) is not int or generation < 1:
        raise ValueError("GPU_LEASE_GENERATION_INVALID")
    if (
        lease.get("leaseId") != GPU_LEASE_ID
        or str(generation) != GPU_LEASE_GENERATION
        or lease.get("gpuIdentity") != GPU_IDENTITY
        or lease.get("workerInstanceId") != INSTANCE_ID
    ):
        raise ValueError("GPU_LEASE_BINDING_MISMATCH")
    granted_at = _parse_lease_time_v1(lease.get("grantedAt"))
    expires_at = _parse_lease_time_v1(lease.get("expiresAt"))
    now = datetime.now(timezone.utc)
    if granted_at > now + timedelta(minutes=5):
        raise ValueError("GPU_LEASE_TIMESTAMP_IN_FUTURE")
    if expires_at <= now:
        raise ValueError("GPU_LEASE_EXPIRED")
    if expires_at <= granted_at or expires_at - granted_at > timedelta(minutes=120):
        raise ValueError("GPU_LEASE_DURATION_INVALID")
    return {
        "leaseId": GPU_LEASE_ID,
        "generation": generation,
        "gpuIdentity": GPU_IDENTITY,
        "workerInstanceId": INSTANCE_ID,
        "expiresAt": expires_at.isoformat(),
    }


def _hash_artifacts() -> dict:
    """Digests of the files this process is about to load (EPContext engines sit beside the model)."""
    return build_runtime_artifact_manifest_v1(
        model_root=MODEL_DIR,
        model_file=MODEL_FILE,
        tokenizer_file=TOKENIZER_FILE,
        worker_source_file=Path(__file__),
        engine_files=MODEL_FILE.parent.glob("*.engine"),
    )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_gpu_lease_binding_v1()
    try:
        yield
    finally:
        _run_options.terminate = True
        for pool in (_session_pool, *_multimodal_sessions.values()):
            while not pool.empty():
                sess = pool.get_nowait()
                if ORT_PROFILE_PREFIX:
                    try:
                        sess.end_profiling()
                    except Exception:
                        pass
                if hasattr(sess, "release_captured_graph"):
                    try:
                        sess.release_captured_graph()
                    except Exception:
                        pass
                del sess
        gc.collect()


app = FastAPI(title="gemma2-onnx-embed", version="1.2.0", lifespan=lifespan)


def _register_trt_rtx_plugin() -> str | None:
    try:
        import onnxruntime_ep_nv_tensorrt_rtx as trt_ep  # type: ignore

        ep_name = trt_ep.get_ep_name()
        if ep_name not in ort.get_available_providers():
            ort.register_execution_provider_library(ep_name, trt_ep.get_library_path())
        return ep_name
    except Exception:
        return None


def _detect_trt_rtx_package_version() -> str | None:
    for pkg in ("onnxruntime-ep-nv-tensorrt-rtx-cu13", "tensorrt-rtx", "tensorrt_rtx", "tensorrt"):
        try:
            return importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            continue
    return None


def _detect_trt_rtx_engine_version() -> str | None:
    try:
        import onnxruntime_ep_nv_tensorrt_rtx as trt_ep  # type: ignore

        ep_dir = Path(trt_ep.get_library_path()).parent
        for dll in sorted(ep_dir.glob("tensorrt_rtx_*.dll")):
            stem = dll.stem  # e.g. tensorrt_rtx_1_7
            suffix = stem.removeprefix("tensorrt_rtx_").replace("_", ".")
            if suffix:
                return suffix
        for so in sorted(ep_dir.glob("libtensorrt_rtx.so*")):
            return so.name
    except Exception:
        return None
    return None


def _trt_rtx_ep_name(available: List[str]) -> str | None:
    for candidate in ("NvTensorRTRTXExecutionProvider", "NvTensorRtRtxExecutionProvider"):
        if candidate in available:
            return candidate
    return None


def _trt_rtx_provider_entry(ep_name: str) -> object:
    opts: dict[str, str] = {
        "nv_max_workspace_size": str(int(os.environ.get("ORT_TRT_MAX_WORKSPACE_BYTES", str(512 * 1024 * 1024)))),
        "enable_cuda_graph": "1" if os.environ.get("GEMMA2_ENABLE_CUDA_GRAPH", "0") == "1" else "0",
    }
    if TRT_CACHE_DIR:
        Path(TRT_CACHE_DIR).mkdir(parents=True, exist_ok=True)
        opts["nv_runtime_cache_path"] = TRT_CACHE_DIR
    p_min = os.environ.get("ORT_TRT_PROFILE_MIN_SHAPES", "").strip()
    p_opt = os.environ.get("ORT_TRT_PROFILE_OPT_SHAPES", "").strip()
    p_max = os.environ.get("ORT_TRT_PROFILE_MAX_SHAPES", "").strip()
    if p_min and p_opt and p_max:
        opts["nv_profile_min_shapes"] = p_min
        opts["nv_profile_opt_shapes"] = p_opt
        opts["nv_profile_max_shapes"] = p_max
    return (ep_name, opts)


def _resolve_providers(mode: str, available: List[str], fallback_to_cpu: bool = ORT_FALLBACK_TO_CPU) -> List[object]:
    trt_rtx_ep = _trt_rtx_ep_name(available)
    if mode == "cpu":
        return ["CPUExecutionProvider"]
    if mode == "cuda":
        if "CUDAExecutionProvider" not in available:
            if fallback_to_cpu:
                return ["CPUExecutionProvider"]
            raise RuntimeError(f"ORT_PROVIDER_MODE=cuda requested, available={available}")
        return ["CUDAExecutionProvider", "CPUExecutionProvider"] if fallback_to_cpu else ["CUDAExecutionProvider"]
    if mode in ("tensorrt_rtx", "trt_rtx", "trt-rtx"):
        if trt_rtx_ep:
            entry = _trt_rtx_provider_entry(trt_rtx_ep)
            return [entry, "CPUExecutionProvider"] if fallback_to_cpu else [entry]
        if "TensorrtExecutionProvider" in available:
            trt_entry = ("TensorrtExecutionProvider", {"trt_engine_cache_enable": True, "trt_engine_cache_path": TRT_CACHE_DIR})
            return [trt_entry, "CUDAExecutionProvider", "CPUExecutionProvider"] if fallback_to_cpu else [trt_entry]
        raise RuntimeError(
            f"ORT_PROVIDER_MODE={mode} requested, but NvTensorRTRTXExecutionProvider/TensorrtExecutionProvider not in {available}"
        )
    if mode in ("tensorrt_rtx_or_cpu", "auto"):
        if trt_rtx_ep:
            entry = _trt_rtx_provider_entry(trt_rtx_ep)
            return [entry, "CPUExecutionProvider"] if fallback_to_cpu else [entry]
        if "TensorrtExecutionProvider" in available:
            trt_entry = ("TensorrtExecutionProvider", {"trt_engine_cache_enable": True, "trt_engine_cache_path": TRT_CACHE_DIR})
            return [trt_entry, "CUDAExecutionProvider", "CPUExecutionProvider"] if fallback_to_cpu else [trt_entry]
        if mode == "auto" and "CUDAExecutionProvider" in available:
            return ["CUDAExecutionProvider", "CPUExecutionProvider"] if fallback_to_cpu else ["CUDAExecutionProvider"]
        if mode == "tensorrt_rtx_or_cpu" and not fallback_to_cpu:
            raise RuntimeError(f"ORT_PROVIDER_MODE=tensorrt_rtx_or_cpu with ORT_FALLBACK_TO_CPU=0, available={available}")
        return ["CPUExecutionProvider"]
    raise ValueError(f"Unsupported ORT_PROVIDER_MODE={mode!r} (expected cpu|auto|cuda|tensorrt_rtx|tensorrt_rtx_or_cpu)")


def _hash_multimodal_artifacts() -> dict[str, str]:
    hashes: dict[str, str] = {}
    for relative in MULTIMODAL_PINNED_FILES:
        path = MULTIMODAL_MODEL_DIR / relative
        if not path.is_file():
            raise FileNotFoundError(f"missing pinned multimodal artifact: {relative}")
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
        hashes[relative.replace("\\", "/")] = digest.hexdigest()
    return hashes


def _create_multimodal_trt_session(model_path: Path, profile_suffix: str) -> ort.InferenceSession:
    """Create one strict TensorRT-RTX session using NVIDIA's Python-wheel API."""
    import onnxruntime_ep_nv_tensorrt_rtx as trt_ep  # type: ignore

    ep_name = trt_ep.get_ep_name()
    if ep_name not in ort.get_available_providers():
        ort.register_execution_provider_library(ep_name, trt_ep.get_library_path())
    devices = [device for device in ort.get_ep_devices() if device.ep_name == ep_name]
    if not devices:
        raise RuntimeError("TENSORRT_RTX_DEVICE_UNAVAILABLE")
    so = ort.SessionOptions()
    so.intra_op_num_threads = INTRA_THREADS
    so.inter_op_num_threads = 1
    so.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
    so.graph_optimization_level = (
        ort.GraphOptimizationLevel.ORT_DISABLE_ALL
        if ORT_DISABLE_GRAPH_OPTIMIZATION
        else ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    )
    if ORT_PROFILE_PREFIX:
        prefix = Path(ORT_PROFILE_PREFIX)
        profile_path = prefix.with_name(f"{prefix.name}-{profile_suffix}")
        profile_path.parent.mkdir(parents=True, exist_ok=True)
        so.enable_profiling = True
        so.profile_file_prefix = str(profile_path)
    options: dict[str, str] = {}
    if TRT_CACHE_DIR:
        Path(TRT_CACHE_DIR).mkdir(parents=True, exist_ok=True)
        options["nv_runtime_cache_path"] = str(Path(TRT_CACHE_DIR) / profile_suffix)
    so.add_provider_for_devices(devices, options)
    session = ort.InferenceSession(str(model_path), sess_options=so)
    actual = session.get_providers()
    if not actual or actual[0] != ep_name:
        raise RuntimeError(f"MULTIMODAL_PROVIDER_NOT_STRICT:{profile_suffix}:{actual}")
    session.disable_fallback()
    return session


def _load() -> None:
    global _providers, _requested_providers, _tokenizer, _count_tokenizer, _load_error, _artifacts
    global _session_pool, _multimodal_sessions, _multimodal_graph_hashes, _multimodal_graph_providers
    try:
        if MULTIMODAL_TRT_RTX_ENABLED and (ORT_PROVIDER_MODE not in ("trt_rtx", "tensorrt_rtx", "trt-rtx") or ORT_FALLBACK_TO_CPU):
            raise RuntimeError("MULTIMODAL_TRT_RTX_REQUIRES_STRICT_PROVIDER_NO_CPU_FALLBACK")
        if MULTIMODAL_TRT_RTX_ENABLED and not MULTIMODAL_RPC_TOKEN:
            raise RuntimeError("MULTIMODAL_TRT_RTX_RPC_TOKEN_REQUIRED")
        if MULTIMODAL_TRT_RTX_ENABLED and os.environ.get("HOST", "127.0.0.1") not in ("127.0.0.1", "localhost", "::1"):
            raise RuntimeError("MULTIMODAL_TRT_RTX_MUST_BIND_LOOPBACK")
        if MULTIMODAL_TRT_RTX_ENABLED and ORT_WORKERS != 1:
            raise RuntimeError("MULTIMODAL_TRT_RTX_REQUIRES_ONE_WORKER")
        if MULTIMODAL_TRT_RTX_ENABLED:
            try:
                import msgpack  # noqa: F401
            except ImportError as exc:
                raise RuntimeError("MULTIMODAL_TENSOR_RPC_MSGPACK_REQUIRED") from exc
            if not (MULTIMODAL_MODEL_DIR / "onnx" / "model_quantized.onnx").is_file():
                raise FileNotFoundError(f"missing multimodal text graph under: {MULTIMODAL_MODEL_DIR}")
            _artifacts = {"multimodal_files_sha256": _hash_multimodal_artifacts()}
        elif not MODEL_FILE.is_file():
            raise FileNotFoundError(f"missing model: {MODEL_FILE}")
        if REPORT_ARTIFACT_HASHES and not MULTIMODAL_TRT_RTX_ENABLED:
            _artifacts = _hash_artifacts()
        _register_trt_rtx_plugin()
        tokenizer_file = (MULTIMODAL_MODEL_DIR if MULTIMODAL_TRT_RTX_ENABLED else MODEL_DIR) / "tokenizer.json"
        tok = Tokenizer.from_file(str(tokenizer_file))
        tok.enable_truncation(max_length=MAX_TOKENS)
        count_tok = Tokenizer.from_file(str(tokenizer_file))
        count_tok.no_truncation()
        so = ort.SessionOptions()
        so.intra_op_num_threads = INTRA_THREADS
        so.inter_op_num_threads = 1
        apply_cpu_memory_profile_v1(so, profile=CPU_MEMORY_PROFILE, provider_mode=ORT_PROVIDER_MODE)
        so.graph_optimization_level = (
            ort.GraphOptimizationLevel.ORT_DISABLE_ALL
            if ORT_DISABLE_GRAPH_OPTIMIZATION
            else ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        )
        # ORT >= 1.27 rejects disable_cpu_ep_fallback when the CPU EP is itself the requested provider
        # (INVALID_ARGUMENT "Conflicting session configuration"); explicit cpu mode has no fallback to disable.
        if not ORT_FALLBACK_TO_CPU and ORT_PROVIDER_MODE != "cpu":
            so.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
        if ORT_PROFILE_PREFIX:
            Path(ORT_PROFILE_PREFIX).parent.mkdir(parents=True, exist_ok=True)
            so.enable_profiling = True
            so.profile_file_prefix = ORT_PROFILE_PREFIX
        if MULTIMODAL_TRT_RTX_ENABLED:
            _multimodal_graph_hashes = _hash_multimodal_artifacts()
            graph_files = {
                "text": MULTIMODAL_MODEL_DIR / "onnx" / "model_quantized.onnx",
                "vision": MULTIMODAL_MODEL_DIR / "onnx" / "vision_encoder_quantized.onnx",
                "audio": MULTIMODAL_MODEL_DIR / "onnx" / "audio_encoder_quantized.onnx",
            }
            for modality, graph_path in graph_files.items():
                session = _create_multimodal_trt_session(graph_path, modality)
                pool: queue.Queue = queue.Queue(maxsize=1)
                pool.put(session)
                _multimodal_sessions[modality] = pool
                _multimodal_graph_providers[modality] = session.get_providers()[0]
                if modality == "text":
                    _providers = session.get_providers()
                    _requested_providers = ["NvTensorRTRTXExecutionProvider"]
            _session_pool = _multimodal_sessions["text"]
        else:
            requested_providers = _resolve_providers(ORT_PROVIDER_MODE, ort.get_available_providers())
            _requested_providers = [p[0] if isinstance(p, tuple) else str(p) for p in requested_providers]
            cpu_explicitly_requested = "CPUExecutionProvider" in _requested_providers
            for _ in range(ORT_WORKERS):
                sess = ort.InferenceSession(
                    str(MODEL_FILE), so, providers=requested_providers,
                    enable_fallback=True if cpu_explicitly_requested else ORT_FALLBACK_TO_CPU,
                )
                if not ORT_FALLBACK_TO_CPU and not cpu_explicitly_requested:
                    sess.disable_fallback()
                if "NvTensorRTRTXExecutionProvider" in sess.get_providers():
                    _warmup_trt_rtx_session_v1(sess)
                _session_pool.put(sess)
                if not _providers:
                    _providers = sess.get_providers()
        _tokenizer = tok
        _count_tokenizer = count_tok
    except Exception as exc:  # fail closed: health reports the error
        _load_error = f"{type(exc).__name__}: {exc}"


validate_gpu_lease_binding_v1()
_load()


class EmbedRequest(BaseModel):
    texts: List[str] = Field(min_length=1)
    dims: List[int] = Field(default_factory=lambda: [NATIVE_DIM])
    reject_over_context: bool | None = None
    expected_artifact_manifest_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    expected_worker_source_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    expected_instance_id: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("texts")
    @classmethod
    def _check_texts(cls, v: List[str]) -> List[str]:
        if len(v) > MAX_BATCH:
            raise ValueError(f"batch exceeds {MAX_BATCH}")
        for t in v:
            if not t.strip():
                raise ValueError("empty text not allowed")
            if len(t) > MAX_CHARS:
                raise ValueError(f"text exceeds {MAX_CHARS} chars")
        return v

    @field_validator("dims")
    @classmethod
    def _check_dims(cls, v: List[int]) -> List[int]:
        if not v or any(d not in ALLOWED_DIMS for d in v):
            raise ValueError(f"dims must be a non-empty subset of {ALLOWED_DIMS}")
        return v


class OllamaEmbedOptions(BaseModel):
    """Small, explicit compatibility surface; these are EG2 recipes, not Ollama aliases."""
    model_config = ConfigDict(extra="forbid")
    task: Literal["retrieval_query", "code_retrieval_query"]


class OllamaEmbedCompatRequest(BaseModel):
    """Ollama /api/embed-shaped request pinned to the canonical EG2 model family."""
    model_config = ConfigDict(extra="forbid")
    model: Literal["google/embeddinggemma-2"]
    input: str | List[str]
    dimensions: int = NATIVE_DIM
    truncate: bool = True
    options: OllamaEmbedOptions

    @field_validator("input")
    @classmethod
    def _validate_input(cls, value: str | List[str]) -> str | List[str]:
        texts = [value] if isinstance(value, str) else value
        if not texts or len(texts) > MAX_BATCH:
            raise ValueError(f"input batch must contain 1..{MAX_BATCH} texts")
        for text in texts:
            if not text.strip():
                raise ValueError("empty text not allowed")
            if len(text) > MAX_CHARS:
                raise ValueError(f"text exceeds {MAX_CHARS} chars")
        return value

    @field_validator("dimensions")
    @classmethod
    def _validate_dimensions(cls, value: int) -> int:
        if value not in ALLOWED_DIMS:
            raise ValueError(f"dimensions must be one of {ALLOWED_DIMS}")
        return value


class OpenAIEmbeddingsCompatRequest(BaseModel):
    """OpenAI /v1/embeddings-shaped request pinned to the canonical EG2 model family."""
    model_config = ConfigDict(extra="forbid")
    model: Literal["google/embeddinggemma-2"] = "google/embeddinggemma-2"
    input: str | List[str]
    dimensions: int = NATIVE_DIM
    encoding_format: Literal["float"] = "float"
    truncate: bool = True
    task: Literal["retrieval_query", "code_retrieval_query"] = "retrieval_query"
    user: str | None = None

    @field_validator("input")
    @classmethod
    def _validate_input(cls, value: str | List[str]) -> str | List[str]:
        texts = [value] if isinstance(value, str) else value
        if not texts or len(texts) > MAX_BATCH:
            raise ValueError(f"input batch must contain 1..{MAX_BATCH} texts")
        for text in texts:
            if not isinstance(text, str) or not text.strip():
                raise ValueError("empty text not allowed")
            if len(text) > MAX_CHARS:
                raise ValueError(f"text exceeds {MAX_CHARS} chars")
        return value

    @field_validator("dimensions")
    @classmethod
    def _validate_dimensions(cls, value: int) -> int:
        if value not in ALLOWED_DIMS:
            raise ValueError(f"dimensions must be one of {ALLOWED_DIMS}")
        return value

class TokenizeRequest(BaseModel):
    texts: List[str] = Field(min_length=1)

    @field_validator("texts")
    @classmethod
    def _check_tokenize_texts(cls, v: List[str]) -> List[str]:
        if len(v) > MAX_BATCH:
            raise ValueError(f"batch exceeds {MAX_BATCH}")
        for t in v:
            if not t.strip():
                raise ValueError("empty text not allowed")
            if len(t) > MAX_CHARS:
                raise ValueError(f"text exceeds {MAX_CHARS} chars")
        return v


class MultimodalTensorV1(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dtype: Literal["float32", "int64", "bool"]
    dims: List[int] = Field(max_length=8)
    data: bytes = Field(max_length=MULTIMODAL_MAX_TENSOR_BYTES)


class MultimodalRunRequestV1(BaseModel):
    model_config = ConfigDict(extra="forbid")
    feeds: Dict[str, MultimodalTensorV1]
    outputs: List[str] = Field(min_length=1, max_length=2)

    @field_validator("feeds")
    @classmethod
    def _validate_feeds(cls, value: Dict[str, MultimodalTensorV1]) -> Dict[str, MultimodalTensorV1]:
        total_bytes = 0
        for name, tensor in value.items():
            if not name or len(name) > 64:
                raise ValueError("invalid tensor name")
            if any(not isinstance(dim, int) or dim < 0 for dim in tensor.dims):
                raise ValueError("invalid tensor dimensions")
            count = math.prod(tensor.dims) if tensor.dims else 1
            expected = count * {"float32": 4, "int64": 8, "bool": 1}[tensor.dtype]
            if len(tensor.data) != expected:
                raise ValueError("tensor byte length does not match dtype and shape")
            total_bytes += len(tensor.data)
            if total_bytes > MULTIMODAL_MAX_TENSOR_BYTES:
                raise ValueError("tensor payload exceeds the configured limit")
        return value


def _run_multimodal_embedding_chain_v1(
    modality: str,
    feeds: dict[str, np.ndarray],
    session_pools: dict[str, queue.Queue] | None = None,
) -> np.ndarray:
    """Run a media tower and the shared text backbone without returning features to Node."""
    pools = _multimodal_sessions if session_pools is None else session_pools

    def run_graph(name: str, outputs: list[str], graph_feeds: dict[str, np.ndarray]) -> list[np.ndarray]:
        pool = pools[name]
        try:
            session = pool.get(timeout=SESSION_ACQUIRE_TIMEOUT_SEC)
        except queue.Empty as exc:
            raise TimeoutError("MULTIMODAL_SESSION_BUSY") from exc
        try:
            return session.run(outputs, graph_feeds)
        finally:
            pool.put(session)

    if modality == "image":
        image_features = run_graph(
            "vision", ["image_features"],
            {"pixel_values": feeds["pixel_values"], "pixel_position_ids": feeds["pixel_position_ids"]},
        )[0]
        text_feeds = {
            "input_ids": feeds["input_ids"],
            "attention_mask": feeds["attention_mask"],
            "image_features": np.ascontiguousarray(image_features),
            "video_features": np.empty((0, 512), dtype=np.float32),
            "audio_features": np.empty((0, 512), dtype=np.float32),
        }
    elif modality == "audio":
        audio_features = run_graph(
            "audio", ["audio_features"],
            {"input_features": feeds["input_features"], "input_features_mask": feeds["input_features_mask"]},
        )[0]
        text_feeds = {
            "input_ids": feeds["input_ids"],
            "attention_mask": feeds["attention_mask"],
            "image_features": np.empty((0, 512), dtype=np.float32),
            "video_features": np.empty((0, 512), dtype=np.float32),
            "audio_features": np.ascontiguousarray(audio_features),
        }
    else:
        raise ValueError(f"MULTIMODAL_CHAIN_MODALITY_UNSUPPORTED:{modality}")
    return run_graph("text", ["sentence_embedding"], text_feeds)[0]

def _mrl(vecs: np.ndarray, dim: int) -> np.ndarray:
    """Matryoshka prefix + L2 renormalize (derived lane, not a new model)."""
    if dim == NATIVE_DIM:
        return vecs
    cut = vecs[:, :dim]
    return cut / np.linalg.norm(cut, axis=1, keepdims=True)


@app.get("/health")
def health() -> dict:
    lease_binding = None
    lease_binding_error = None
    try:
        lease_binding = validate_gpu_lease_binding_v1()
    except ValueError as exc:
        lease_binding_error = str(exc)
    ep_pkg_version = _detect_trt_rtx_package_version()
    trt_engine_version = _detect_trt_rtx_engine_version()
    primary_provider = _providers[0] if _providers else None
    fallback_used = ORT_PROVIDER_MODE != "cpu" and primary_provider == "CPUExecutionProvider"
    mixed_provider_session = (
        len(_providers) > 1
        and "CPUExecutionProvider" in _providers
        and primary_provider != "CPUExecutionProvider"
    )
    return {
        "status": "ok" if _tokenizer is not None and _load_error is None and lease_binding_error is None else "unavailable",
        "model_id": MODEL_ID,
        "model_dir": str(MODEL_DIR),
        "ort_version": ort.__version__,
        "provider_mode": ORT_PROVIDER_MODE,
        "fallback_to_cpu": ORT_FALLBACK_TO_CPU,
        "fallback_used": fallback_used,
        "mixed_provider_session": mixed_provider_session,
        # Session provider lists and HTTP success do not prove node placement.
        # Only a parsed ORT Node-event profile can establish actual execution.
        "gpu_execution_proven": False,
        "execution_proof_status": "PROFILE_REQUIRED" if ORT_PROVIDER_MODE != "cpu" else "CPU_REFERENCE_MODE",
        "cpu_operator_events": None,
        "gpu_operator_events": None,
        "jit_cache_proven": False,
        "cutover_eligible": False,
        "requested_providers": _requested_providers,
        "providers": _providers,
        "available_providers": ort.get_available_providers(),
        "trt_cache_dir": TRT_CACHE_DIR,
        "ort_profile_prefix": ORT_PROFILE_PREFIX or None,
        "instance_id": INSTANCE_ID,
        "session_id": SESSION_ID,
        "gpu_lease_valid": lease_binding_error is None and (lease_binding is not None or ORT_PROVIDER_MODE == "cpu"),
        "gpu_lease_error": lease_binding_error,
        "gpu_lease_id": lease_binding.get("leaseId") if lease_binding else None,
        "gpu_lease_generation": lease_binding.get("generation") if lease_binding else None,
        "gpu_identity": lease_binding.get("gpuIdentity") if lease_binding else None,
        "gpu_worker_instance_id": lease_binding.get("workerInstanceId") if lease_binding else None,
        "artifacts": _artifacts,
        "artifact_manifest_sha256": _artifacts.get("manifest_sha256") if _artifacts else None,
        "worker_source_sha256": _artifacts.get("worker_source_sha256") if _artifacts else None,
        "trt_rtx_target": TRT_RTX_TARGET_VERSION,
        "trt_rtx_installed_version": ep_pkg_version,
        "ep_package_version": ep_pkg_version,
        "trt_rtx_engine_version": trt_engine_version,
        "workers": ORT_WORKERS,
        "intra_threads": INTRA_THREADS,
        "graph_optimization": "ORT_ENABLE_ALL",
        "native_dim": NATIVE_DIM,
        "dims": list(ALLOWED_DIMS),
        "max_batch": MAX_BATCH,
        "max_tokens": MAX_TOKENS,
        "reject_over_context_default": REJECT_OVER_CONTEXT,
        "max_padded_tokens": MAX_PADDED_TOKENS or None,
        "cpu_memory_profile": CPU_MEMORY_PROFILE,
        "text_only_execution": not MULTIMODAL_TRT_RTX_ENABLED,
        "multimodal_encoders_wired": MULTIMODAL_TRT_RTX_ENABLED and set(_multimodal_sessions) == {"text", "vision", "audio"},
        "multimodal_model_id": MULTIMODAL_MODEL_ID if MULTIMODAL_TRT_RTX_ENABLED else None,
        "multimodal_model_revision": MULTIMODAL_MODEL_REVISION if MULTIMODAL_TRT_RTX_ENABLED else None,
        "multimodal_graphs": {
            name: {
                "provider": _multimodal_graph_providers.get(name),
                "sha256": _multimodal_graph_hashes.get(f"onnx/{filename}"),
            }
            for name, filename in {
                "text": "model_quantized.onnx",
                "vision": "vision_encoder_quantized.onnx",
                "audio": "audio_encoder_quantized.onnx",
            }.items()
        } if MULTIMODAL_TRT_RTX_ENABLED else {},
        "multimodal_artifacts": _multimodal_graph_hashes if MULTIMODAL_TRT_RTX_ENABLED else {},
        "ownership": "EXPERIMENT",
        "load_error": _load_error,
    }


@app.post("/multimodal/run/{modality}")
async def run_multimodal_tensor_rpc(modality: str, request: Request) -> Response:
    """Run one pinned text/vision/audio graph; accepts tensors, never media bytes."""
    try:
        validate_gpu_lease_binding_v1()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not MULTIMODAL_TRT_RTX_ENABLED or ORT_PROVIDER_MODE not in ("trt_rtx", "tensorrt_rtx", "trt-rtx") or ORT_FALLBACK_TO_CPU:
        raise HTTPException(status_code=503, detail="MULTIMODAL_TRT_RTX_WORKER_UNAVAILABLE")
    authorization = request.headers.get("authorization", "")
    supplied_token = authorization.removeprefix("Bearer ")
    if not authorization.startswith("Bearer ") or not MULTIMODAL_RPC_TOKEN or not secrets.compare_digest(supplied_token, MULTIMODAL_RPC_TOKEN):
        raise HTTPException(status_code=401, detail="MULTIMODAL_RPC_UNAUTHORIZED")
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/vnd.atlas.arpc":
        raise HTTPException(status_code=415, detail="MULTIMODAL_ARPC_CONTENT_TYPE_REQUIRED")
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > MULTIMODAL_MAX_TENSOR_BYTES + 65_536:
                raise HTTPException(status_code=413, detail="MULTIMODAL_REQUEST_TOO_LARGE")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="MULTIMODAL_CONTENT_LENGTH_INVALID") from exc
    packet_parts: list[bytes] = []
    packet_bytes = 0
    async for part in request.stream():
        packet_bytes += len(part)
        if packet_bytes > MULTIMODAL_MAX_TENSOR_BYTES + 65_536:
            raise HTTPException(status_code=413, detail="MULTIMODAL_REQUEST_TOO_LARGE")
        packet_parts.append(part)
    packet = b"".join(packet_parts)
    try:
        envelope = decode_rpc_packet_v1(packet)
        if (
            envelope.get("schema") != "atlas.eg2-multimodal-tensor-rpc.v1"
            or envelope.get("modality") != modality
            or not isinstance(envelope.get("request_id"), str)
            or not envelope["request_id"]
        ):
            raise ValueError("request envelope identity mismatch")
        req = MultimodalRunRequestV1.model_validate({"feeds": envelope.get("feeds"), "outputs": envelope.get("outputs")})
    except Exception as exc:
        raise HTTPException(status_code=400, detail="MULTIMODAL_ARPC_PACKET_INVALID") from exc
    required_graphs = {"text": {"text"}, "image": {"text", "vision"}, "audio": {"text", "audio"}}
    if _load_error is not None or modality not in required_graphs or not required_graphs[modality].issubset(_multimodal_sessions):
        raise HTTPException(status_code=503, detail=_load_error or "MULTIMODAL_GRAPH_UNAVAILABLE")
    allowed_feeds = {
        "text": {"input_ids", "attention_mask", "image_features", "video_features", "audio_features"},
        "image": {"input_ids", "attention_mask", "pixel_values", "pixel_position_ids"},
        "audio": {"input_ids", "attention_mask", "input_features", "input_features_mask"},
    }
    expected_outputs = {
        "text": {"sentence_embedding"},
        "image": {"sentence_embedding"},
        "audio": {"sentence_embedding"},
    }
    if set(req.feeds) != allowed_feeds[modality]:
        raise HTTPException(status_code=422, detail="MULTIMODAL_FEED_SCHEMA_MISMATCH")
    if len(req.outputs) != len(set(req.outputs)) or set(req.outputs) != expected_outputs[modality]:
        raise HTTPException(status_code=422, detail="MULTIMODAL_OUTPUT_SCHEMA_MISMATCH")
    numpy_types = {"float32": np.dtype("<f4"), "int64": np.dtype("<i8"), "bool": np.dtype("?")}
    feeds: dict[str, np.ndarray] = {}
    for name, tensor in req.feeds.items():
        dtype = numpy_types[tensor.dtype]
        array = np.frombuffer(tensor.data, dtype=dtype).reshape(tuple(tensor.dims))
        if tensor.dtype == "float32" and not np.isfinite(array).all():
            raise HTTPException(status_code=422, detail=f"MULTIMODAL_NONFINITE_INPUT:{name}")
        feeds[name] = array
    try:
        if modality in ("image", "audio"):
            results = [_run_multimodal_embedding_chain_v1(modality, feeds)]
        else:
            pool = _multimodal_sessions[modality]
            try:
                session = pool.get(timeout=SESSION_ACQUIRE_TIMEOUT_SEC)
            except queue.Empty as exc:
                raise TimeoutError("MULTIMODAL_SESSION_BUSY") from exc
            try:
                results = session.run(req.outputs, feeds)
            finally:
                pool.put(session)
    except TimeoutError as exc:
        raise HTTPException(status_code=503, detail="MULTIMODAL_SESSION_BUSY") from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"MULTIMODAL_INFERENCE_FAILED:{type(exc).__name__}") from exc
    serialized: dict[str, dict] = {}
    for name, result in zip(req.outputs, results, strict=True):
        array = np.ascontiguousarray(result)
        if array.nbytes > MULTIMODAL_MAX_TENSOR_BYTES or not np.isfinite(array).all():
            raise HTTPException(status_code=422, detail=f"MULTIMODAL_OUTPUT_INVALID:{name}")
        dtype = array.dtype
        if dtype == np.dtype("float32"):
            dtype_name = "float32"
        elif dtype == np.dtype("int64"):
            dtype_name = "int64"
        elif dtype == np.dtype("bool"):
            dtype_name = "bool"
        else:
            raise HTTPException(status_code=422, detail=f"MULTIMODAL_OUTPUT_DTYPE_UNSUPPORTED:{name}")
        serialized[name] = {
            "dtype": dtype_name,
            "dims": list(array.shape),
            "data": array.tobytes(order="C"),
        }
    graph_name = "onnx/model_quantized.onnx"
    feature_graph_name = {
        "image": "onnx/vision_encoder_quantized.onnx",
        "audio": "onnx/audio_encoder_quantized.onnx",
    }.get(modality)
    feature_modality = {"image": "vision", "audio": "audio"}.get(modality)
    response_packet = encode_rpc_packet_v1({
        "schema": "atlas.eg2-multimodal-tensor-rpc.v1",
        "request_id": envelope["request_id"],
        "instance_id": INSTANCE_ID,
        "session_id": SESSION_ID,
        "modality": modality,
        "provider": _multimodal_graph_providers["text"],
        "feature_provider": _multimodal_graph_providers.get(feature_modality) if feature_modality else None,
        "model_revision": MULTIMODAL_MODEL_REVISION,
        "graph_sha256": _multimodal_graph_hashes[graph_name],
        "feature_graph_sha256": _multimodal_graph_hashes.get(feature_graph_name) if feature_graph_name else None,
        "outputs": serialized,
    })
    return Response(content=response_packet, media_type="application/vnd.atlas.arpc;version=1")


@app.post("/tokenize")
def tokenize(req: TokenizeRequest) -> dict:
    try:
        lease_binding = validate_gpu_lease_binding_v1()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if _count_tokenizer is None or _load_error is not None:
        raise HTTPException(status_code=503, detail=_load_error or "model not loaded")
    t0 = time.perf_counter()
    encs = _count_tokenizer.encode_batch(req.texts)
    token_counts = [len(e.ids) for e in encs]
    return {
        "model_id": MODEL_ID,
        "instance_id": INSTANCE_ID,
        "session_id": SESSION_ID,
        "gpu_lease_id": lease_binding.get("leaseId") if lease_binding else None,
        "gpu_lease_generation": lease_binding.get("generation") if lease_binding else None,
        "gpu_identity": lease_binding.get("gpuIdentity") if lease_binding else None,
        "artifact_manifest_sha256": _artifacts.get("manifest_sha256") if _artifacts else None,
        "worker_source_sha256": _artifacts.get("worker_source_sha256") if _artifacts else None,
        "tokenizer_sha256": _artifacts.get("tokenizer_sha256") if _artifacts else None,
        "count": len(req.texts),
        "max_tokens": MAX_TOKENS,
        "token_counts": token_counts,
        "would_truncate": [c > MAX_TOKENS for c in token_counts],
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
    }


def _embed_impl(req: EmbedRequest, request: Request, *, force_json: bool = False) -> dict | Response:
    try:
        lease_binding = validate_gpu_lease_binding_v1()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if _tokenizer is None or _load_error is not None:
        raise HTTPException(status_code=503, detail=_load_error or "model not loaded")
    artifact_digest = _artifacts.get("manifest_sha256") if _artifacts else None
    worker_source_digest = _artifacts.get("worker_source_sha256") if _artifacts else None
    if req.expected_artifact_manifest_sha256 is not None and req.expected_artifact_manifest_sha256 != artifact_digest:
        raise HTTPException(status_code=409, detail="EG2_WORKER_ARTIFACT_MANIFEST_MISMATCH")
    if req.expected_worker_source_sha256 is not None and req.expected_worker_source_sha256 != worker_source_digest:
        raise HTTPException(status_code=409, detail="EG2_WORKER_SOURCE_MISMATCH")
    if req.expected_instance_id is not None and req.expected_instance_id != INSTANCE_ID:
        raise HTTPException(status_code=409, detail="EG2_WORKER_INSTANCE_MISMATCH")
    if req.reject_over_context is True and _count_tokenizer is None:
        raise HTTPException(status_code=503, detail="EG2_TOKEN_COUNT_UNAVAILABLE")
    t0 = time.perf_counter()
    reject_over = REJECT_OVER_CONTEXT if req.reject_over_context is None else bool(req.reject_over_context)
    raw_counts = [len(e.ids) for e in _count_tokenizer.encode_batch(req.texts)] if _count_tokenizer is not None else None
    if raw_counts is not None:
        try:
            budget = validate_context_budget_v1(
                raw_counts,
                max_tokens=MAX_TOKENS,
                reject_over_context=reject_over,
                max_padded_tokens=MAX_PADDED_TOKENS or None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    else:
        budget = {"tokenCounts": [], "overContextIndices": []}

    encs = _tokenizer.encode_batch(req.texts)
    truncated_indices = [i for i, e in enumerate(encs) if getattr(e, "overflowing", None)]
    raw_width = max(len(e.ids) for e in encs)
    width = bucket_seq_len_v1(raw_width, MAX_TOKENS)
    try:
        validate_forward_token_cap_v1(len(encs), width)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    ids = np.zeros((len(encs), width), dtype=np.int64)
    mask = np.zeros((len(encs), width), dtype=np.int64)
    for i, e in enumerate(encs):
        ids[i, : len(e.ids)] = e.ids
        mask[i, : len(e.ids)] = e.attention_mask
    empty = np.zeros((0, 512), dtype=np.float32)
    feeds = {
        "input_ids": ids,
        "attention_mask": mask,
        "image_features": empty,
        "video_features": empty,
        "audio_features": empty,
    }
    try:
        sess = _session_pool.get(timeout=SESSION_ACQUIRE_TIMEOUT_SEC)
    except queue.Empty as exc:
        raise HTTPException(status_code=503, detail="ONNX_SESSION_POOL_TIMEOUT") from exc
    try:
        out = sess.run(["sentence_embedding"], feeds, run_options=_run_options)[0]
    finally:
        _session_pool.put(sess)
    try:
        sliced = normalize_and_slice_mrl_v1(out.astype(np.float32), req.dims)
    except ValueError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    response_metadata = {
        "model_id": MODEL_ID,
        "instance_id": INSTANCE_ID,
        "session_id": SESSION_ID,
        "gpu_lease_id": lease_binding.get("leaseId") if lease_binding else None,
        "gpu_lease_generation": lease_binding.get("generation") if lease_binding else None,
        "gpu_identity": lease_binding.get("gpuIdentity") if lease_binding else None,
        "artifact_manifest_sha256": artifact_digest,
        "worker_source_sha256": worker_source_digest,
        "tokenizer_sha256": _artifacts.get("tokenizer_sha256") if _artifacts else None,
        "input_sha256": [hashlib.sha256(text.encode("utf-8")).hexdigest() for text in req.texts],
        "count": len(req.texts),
        "dims": req.dims,
        "max_tokens": MAX_TOKENS,
        "token_counts": budget["tokenCounts"],
        "truncated_count": len(truncated_indices),
        "truncated_indices": truncated_indices,
        "text_only_execution": True,
        "execution_providers": list(_providers),
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
    }
    accepts_arpc = any(
        item.split(";", 1)[0].strip().lower() == "application/vnd.atlas.arpc"
        for item in request.headers.get("accept", "").split(",")
    )
    if accepts_arpc and not force_json:
        binary_embeddings: dict[str, dict[str, object]] = {}
        for dimension, values in sliced.items():
            tensor = np.ascontiguousarray(values, dtype=np.dtype("<f4"))
            tensor_bytes = tensor.tobytes(order="C")
            binary_embeddings[str(dimension)] = {
                "dtype": "float32",
                "byte_order": "little",
                "shape": list(tensor.shape),
                "row_order": "request_order",
                "byte_length": len(tensor_bytes),
                "sha256": hashlib.sha256(tensor_bytes).hexdigest(),
                "data": tensor_bytes,
            }
        try:
            packet = encode_rpc_packet_v1(
                {
                    "schema": "atlas.eg2-embed-binary-response.v1",
                    **response_metadata,
                    "embeddings": binary_embeddings,
                },
                require_msgpack=True,
            )
        except RuntimeError as exc:
            if str(exc) == "RPC_MSGPACK_CODEC_UNAVAILABLE":
                raise HTTPException(status_code=503, detail="EG2_BINARY_RESPONSE_CODEC_UNAVAILABLE") from exc
            raise
        return Response(content=packet, media_type="application/vnd.atlas.arpc;version=1")

    return {
        **response_metadata,
        "embeddings": {k: v.tolist() for k, v in sliced.items()},
    }


@app.post("/embed", response_model=None)
def embed(req: EmbedRequest, request: Request) -> dict | Response:
    return _embed_impl(req, request)


@app.post("/api/embed", response_model=None)
def ollama_compatible_embed(req: OllamaEmbedCompatRequest, request: Request) -> dict:
    """Ollama /api/embed-shaped adapter. EG2 task recipe and model are mandatory and explicit."""
    original_texts = [req.input] if isinstance(req.input, str) else req.input
    task_prefix = {
        "retrieval_query": "task: search result | query: ",
        "code_retrieval_query": "task: code retrieval | query: ",
    }[req.options.task]
    formatted_texts = [f"{task_prefix}{text.strip()}" for text in original_texts]
    started = time.perf_counter()
    result = _embed_impl(
        EmbedRequest(
            texts=formatted_texts,
            dims=[req.dimensions],
            reject_over_context=not req.truncate,
        ),
        request,
        force_json=True,
    )
    if isinstance(result, Response):
        raise HTTPException(status_code=500, detail="EG2_COMPAT_JSON_RESPONSE_REQUIRED")
    duration_ns = int((time.perf_counter() - started) * 1_000_000_000)
    return {
        "model": req.model,
        "embeddings": result["embeddings"][str(req.dimensions)],
        "total_duration": duration_ns,
        "prompt_eval_count": sum(result.get("token_counts") or []),
        "atlas": {
            "schema": "atlas.eg2-ollama-embed-compat.v1",
            "task": req.options.task,
            "prompt_revision": "embeddinggemma.task-prompts.google-v1",
            "worker_model_id": result["model_id"],
            "worker_instance_id": result["instance_id"],
            "artifact_manifest_sha256": result["artifact_manifest_sha256"],
            "tokenizer_sha256": result["tokenizer_sha256"],
            "input_sha256": [hashlib.sha256(text.encode("utf-8")).hexdigest() for text in original_texts],
            "formatted_input_sha256": result["input_sha256"],
            "dimension": req.dimensions,
            "execution_providers": result["execution_providers"],
            "gpu_lease_id": result["gpu_lease_id"],
            "gpu_lease_generation": result["gpu_lease_generation"],
            "gpu_identity": result["gpu_identity"],
        },
    }


@app.post("/v1/embeddings", response_model=None)
def openai_compatible_embeddings(req: OpenAIEmbeddingsCompatRequest, request: Request) -> dict:
    """OpenAI /v1/embeddings-shaped adapter for Auto Ontology / OpenAI SDK callers (EG2 768d default)."""
    original_texts = [req.input] if isinstance(req.input, str) else req.input
    task_prefix = {
        "retrieval_query": "task: search result | query: ",
        "code_retrieval_query": "task: code retrieval | query: ",
    }[req.task]
    formatted_texts = [f"{task_prefix}{text.strip()}" for text in original_texts]
    result = _embed_impl(
        EmbedRequest(
            texts=formatted_texts,
            dims=[req.dimensions],
            reject_over_context=not req.truncate,
        ),
        request,
        force_json=True,
    )
    if isinstance(result, Response):
        raise HTTPException(status_code=500, detail="EG2_COMPAT_JSON_RESPONSE_REQUIRED")
    vectors = result["embeddings"][str(req.dimensions)]
    prompt_tokens = sum(result.get("token_counts") or [])
    task_source = "request" if "task" in req.model_fields_set else "default"
    return {
        "object": "list",
        "model": req.model,
        "data": [
            {"object": "embedding", "index": idx, "embedding": vec}
            for idx, vec in enumerate(vectors)
        ],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "total_tokens": prompt_tokens,
        },
        "atlas": {
            "schema": "atlas.eg2-openai-embeddings-compat.v1",
            "canonical_authority": False,
            "task": req.task,
            "task_source": task_source,
            "prompt_revision": "embeddinggemma.task-prompts.google-v1",
            "worker_model_id": result["model_id"],
            "worker_instance_id": result["instance_id"],
            "artifact_manifest_sha256": result["artifact_manifest_sha256"],
            "tokenizer_sha256": result["tokenizer_sha256"],
            "input_sha256": [hashlib.sha256(text.encode("utf-8")).hexdigest() for text in original_texts],
            "formatted_input_sha256": result["input_sha256"],
            "dimension": req.dimensions,
            "execution_providers": result["execution_providers"],
            "gpu_lease_id": result["gpu_lease_id"],
            "gpu_lease_generation": result["gpu_lease_generation"],
            "gpu_identity": result["gpu_identity"],
        },
    }


_uvicorn_server = None


@app.post("/shutdown")
def shutdown(request: Request):
    """Gracefully stop a local worker so lifespan finalizes ORT profiles."""
    if os.environ.get("GEMMA2_ALLOW_LOCAL_SHUTDOWN", "0") != "1":
        raise HTTPException(status_code=403, detail="local shutdown disabled")
    client_host = request.client.host if request.client else None
    if client_host not in ("127.0.0.1", "::1", "localhost"):
        raise HTTPException(status_code=403, detail="loopback only")
    if _uvicorn_server is None:
        raise HTTPException(status_code=409, detail="server handle unavailable")
    _uvicorn_server.should_exit = True
    return {"status": "shutting_down", "instance_id": INSTANCE_ID, "session_id": SESSION_ID}


if __name__ == "__main__":
    import uvicorn

    config = uvicorn.Config(
        app,
        host=os.environ.get("HOST", "127.0.0.1" if MULTIMODAL_TRT_RTX_ENABLED else "0.0.0.0"),
        port=int(os.environ.get("PORT", "8094")),
        timeout_keep_alive=int(os.environ.get("UVICORN_TIMEOUT_KEEP_ALIVE", "120")),
    )
    _uvicorn_server = uvicorn.Server(config)
    _uvicorn_server.run()
