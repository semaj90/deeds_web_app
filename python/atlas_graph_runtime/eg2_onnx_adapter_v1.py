from __future__ import annotations

import functools
import hashlib
import json
import math
import os
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Optional, Sequence

SCHEMA_EG2_ONNX_V1 = "atlas.eg2-onnx-embed.v1"
EG2_ONNX_ALLOWED_DIMS: tuple[int, ...] = (768, 512, 256, 128)
DEFAULT_EG2_ONNX_DIR = Path(__file__).resolve().parents[2] / "models" / "embeddinggemma2" / "onnx-q8"
DEFAULT_EG2_ONNX_URL = os.getenv("GEMMA2_ONNX_URL", "http://127.0.0.1:8094").rstrip("/")


class Eg2OnnxError(RuntimeError):
    """Raised when the EG2 ONNX server or artifact validation fails."""


@dataclass(frozen=True)
class Eg2OnnxArtifactReport:
    model_dir: str
    text_encoder_present: bool
    vision_encoder_present: bool
    audio_encoder_present: bool
    tokenizer_present: bool
    config_present: bool
    architectures: tuple[str, ...]
    prompts_count: int

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["architectures"] = list(self.architectures)
        return d


@dataclass(frozen=True)
class Eg2OnnxEmbedResult:
    schema: str
    model_id: str
    encoder_profile: str
    dimensions: int
    vectors: list[list[float]]
    l2_norms: list[float]
    all_finite: bool
    all_normalized: bool
    latency_ms: Optional[float] = None
    artifact_manifest_sha256: Optional[str] = None
    tokenizer_sha256: Optional[str] = None
    instance_id: Optional[str] = None
    input_sha256: tuple[str, ...] = ()
    execution_providers: tuple[str, ...] = ()
    truncated_count: Optional[int] = None

    def to_metadata_dict(self) -> dict[str, Any]:
        return {
            "schema": self.schema,
            "modelId": self.model_id,
            "encoderProfile": self.encoder_profile,
            "dimensions": self.dimensions,
            "count": len(self.vectors),
            "allFinite": self.all_finite,
            "allNormalized": self.all_normalized,
            "l2Norms": self.l2_norms,
            "latencyMs": self.latency_ms,
            "artifactManifestSha256": self.artifact_manifest_sha256,
            "tokenizerSha256": self.tokenizer_sha256,
            "instanceId": self.instance_id,
            "inputSha256": list(self.input_sha256),
            "executionProviders": list(self.execution_providers),
            "truncatedCount": self.truncated_count,
        }


def inspect_eg2_onnx_artifacts(model_dir: str | Path = DEFAULT_EG2_ONNX_DIR) -> Eg2OnnxArtifactReport:
    root = Path(model_dir)
    cfg_path = root / "config.json"
    st_path = root / "config_sentence_transformers.json"
    archs: tuple[str, ...] = ()
    if cfg_path.is_file():
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        archs = tuple(str(a) for a in (cfg.get("architectures") or ()))
    prompts_count = 0
    if st_path.is_file():
        st = json.loads(st_path.read_text(encoding="utf-8"))
        prompts_count = len(st.get("prompts") or {})
    return Eg2OnnxArtifactReport(
        model_dir=str(root),
        text_encoder_present=(root / "onnx" / "model_quantized.onnx").is_file(),
        vision_encoder_present=(root / "onnx" / "vision_encoder_quantized.onnx").is_file(),
        audio_encoder_present=(root / "onnx" / "audio_encoder_quantized.onnx").is_file(),
        tokenizer_present=(root / "tokenizer.json").is_file(),
        config_present=cfg_path.is_file(),
        architectures=archs,
        prompts_count=prompts_count,
    )


def load_task_prompts(model_dir: str | Path = DEFAULT_EG2_ONNX_DIR) -> dict[str, str]:
    st_path = Path(model_dir) / "config_sentence_transformers.json"
    if not st_path.is_file():
        return {}
    data = json.loads(st_path.read_text(encoding="utf-8"))
    prompts = data.get("prompts")
    return {str(k): str(v) for k, v in prompts.items()} if isinstance(prompts, dict) else {}


@functools.lru_cache(maxsize=4)
def _load_cached_tokenizer(tokenizer_path_str: str) -> Any:
    from tokenizers import Tokenizer

    return Tokenizer.from_file(tokenizer_path_str)


def chunk_text_by_tokens(
    text: str,
    *,
    tokenizer_path: str | Path = DEFAULT_EG2_ONNX_DIR / "tokenizer.json",
    max_tokens: int = 512,
    overlap_tokens: int = 64,
    max_chunks: int = 16,
) -> list[str]:
    """Token-aware chunking using cached EG2 tokenizer.json (replaces arbitrary text[:2000])."""
    cleaned = text.strip()
    if not cleaned:
        return []
    if max_tokens <= 0:
        raise ValueError("max_tokens must be positive")
    if overlap_tokens < 0 or overlap_tokens >= max_tokens:
        raise ValueError("overlap_tokens must satisfy 0 <= overlap_tokens < max_tokens")

    tok = _load_cached_tokenizer(str(Path(tokenizer_path).resolve()))
    encoded = tok.encode(cleaned, add_special_tokens=False)
    ids = encoded.ids
    if not ids:
        return [cleaned]
    if len(ids) <= max_tokens:
        return [cleaned]

    step = max_tokens - overlap_tokens
    chunks: list[str] = []
    for start in range(0, len(ids), step):
        window = ids[start : start + max_tokens]
        decoded = tok.decode(window, skip_special_tokens=True).strip()
        if decoded:
            chunks.append(decoded)
        if len(chunks) >= max_chunks or start + max_tokens >= len(ids):
            break
    return chunks


def source_token_spans_v1(text: str, tokenizer: Any, *, prefix: str = "",
                           max_tokens: int = 512, overlap_tokens: int = 64) -> list[dict]:
    """Return exact source character/UTF-8 spans within the formatted token budget."""
    if type(max_tokens) is not int or type(overlap_tokens) is not int or not 0 <= overlap_tokens < max_tokens:
        raise ValueError("TOKEN_SPAN_BUDGET_INVALID")
    if not text:
        return []
    spans = []
    start = 0
    while start < len(text):
        remainder = text[start:]
        encoding = tokenizer.encode(remainder, add_special_tokens=False)
        offsets = encoding.offsets
        end = len(text) if len(offsets) <= max_tokens else start + offsets[max_tokens - 1][1]
        if end <= start:
            raise ValueError("TOKEN_SPAN_NO_PROGRESS")
        while len(tokenizer.encode(prefix + text[start:end].strip()).ids) > max_tokens:
            local = tokenizer.encode(text[start:end], add_special_tokens=False).offsets
            if len(local) < 2:
                raise ValueError("TOKEN_SPAN_PREFIX_TOO_LARGE")
            end = start + local[-2][1]
            if end <= start:
                raise ValueError("TOKEN_SPAN_NO_PROGRESS")
        part = text[start:end]
        spans.append({"startChar": start, "endChar": end,
                      "startByte": len(text[:start].encode("utf-8")),
                      "endByte": len(text[:end].encode("utf-8")),
                      "formattedTokens": len(tokenizer.encode(prefix + part.strip()).ids)})
        if end == len(text):
            break
        local = tokenizer.encode(part, add_special_tokens=False).offsets
        next_start = start + local[max(0, len(local) - overlap_tokens)][0] if overlap_tokens and local else end
        start = next_start if start < next_start < end else end
    return spans


class Eg2OnnxClientV1:
    """Client for the local ONNX EmbeddingGemma 2 server (:8094) — no Ollama dependency."""

    def __init__(
        self,
        *,
        base_url: str = DEFAULT_EG2_ONNX_URL,
        model_dir: str | Path = DEFAULT_EG2_ONNX_DIR,
        timeout_seconds: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model_dir = Path(model_dir)
        self.timeout_seconds = timeout_seconds
        self._prompts = load_task_prompts(self.model_dir)

    def health(self) -> dict[str, Any]:
        req = urllib.request.Request(f"{self.base_url}/health", method="GET")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            raise Eg2OnnxError(f"GET {self.base_url}/health failed: {exc}") from exc

    def embed(
        self,
        texts: Sequence[str],
        *,
        dim: int = 768,
        task_prompt_name: Optional[str] = "CodeRetrieval",
        require_normalized: bool = True,
        expected_artifact_manifest_sha256: Optional[str] = None,
        expected_instance_id: Optional[str] = None,
    ) -> Eg2OnnxEmbedResult:
        if dim not in EG2_ONNX_ALLOWED_DIMS:
            raise ValueError(f"Unsupported EG2 ONNX dim={dim}; expected {EG2_ONNX_ALLOWED_DIMS}")
        if not texts:
            raise ValueError("texts must be non-empty")

        prefix = self._prompts.get(task_prompt_name, "") if task_prompt_name else ""
        formatted: list[str] = []
        for t in texts:
            s = str(t).strip()
            if not s:
                raise ValueError("empty text not allowed")
            formatted.append(f"{prefix}{s}" if prefix else s)

        payload_values: dict[str, Any] = {"texts": formatted, "dims": [dim]}
        if expected_artifact_manifest_sha256 is not None:
            payload_values["expected_artifact_manifest_sha256"] = expected_artifact_manifest_sha256
        if expected_instance_id is not None:
            payload_values["expected_instance_id"] = expected_instance_id
        payload = json.dumps(payload_values).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/embed",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace") if exc.fp else str(exc)
            raise Eg2OnnxError(f"POST {self.base_url}/embed HTTP {exc.code}: {detail}") from exc
        except Exception as exc:
            raise Eg2OnnxError(f"POST {self.base_url}/embed failed: {exc}") from exc

        raw_vectors = (body.get("embeddings") or body.get("vectors") or {}).get(str(dim))
        if not isinstance(raw_vectors, list) or len(raw_vectors) != len(formatted):
            raise Eg2OnnxError(f"Expected {len(formatted)} vectors for dim={dim}, got {type(raw_vectors).__name__}")

        expected_inputs = tuple(hashlib.sha256(text.encode("utf-8")).hexdigest() for text in formatted)
        raw_input_hashes = body.get("input_sha256")
        if not isinstance(raw_input_hashes, list) or tuple(raw_input_hashes) != expected_inputs:
            raise Eg2OnnxError(
                f"EG2_INPUT_CHECKSUM_READBACK_MISMATCH:expected={expected_inputs}:actual={raw_input_hashes}"
            )
        artifact_digest = body.get("artifact_manifest_sha256")
        tokenizer_digest = body.get("tokenizer_sha256")
        instance_id = body.get("instance_id")
        if not isinstance(artifact_digest, str) or len(artifact_digest) != 64 or any(c not in "0123456789abcdef" for c in artifact_digest):
            raise Eg2OnnxError("EG2_ARTIFACT_MANIFEST_DIGEST_MISSING")
        if not isinstance(tokenizer_digest, str) or len(tokenizer_digest) != 64 or any(c not in "0123456789abcdef" for c in tokenizer_digest):
            raise Eg2OnnxError("EG2_TOKENIZER_DIGEST_MISSING")
        if not isinstance(instance_id, str) or not instance_id.strip():
            raise Eg2OnnxError("EG2_WORKER_INSTANCE_ID_MISSING")
        if expected_artifact_manifest_sha256 is not None and artifact_digest != expected_artifact_manifest_sha256:
            raise Eg2OnnxError("EG2_ARTIFACT_MANIFEST_READBACK_MISMATCH")
        if expected_instance_id is not None and instance_id != expected_instance_id:
            raise Eg2OnnxError("EG2_WORKER_INSTANCE_READBACK_MISMATCH")
        truncated_count = body.get("truncated_count")
        if type(truncated_count) is not int or truncated_count != 0:
            raise Eg2OnnxError("EG2_INPUT_TRUNCATION_DETECTED")
        raw_providers = body.get("execution_providers")
        if not isinstance(raw_providers, list) or any(not isinstance(item, str) for item in raw_providers):
            raise Eg2OnnxError("EG2_EXECUTION_PROVIDER_READBACK_INVALID")

        vectors: list[list[float]] = []
        norms: list[float] = []
        all_finite = True
        all_normalized = True
        for idx, vec in enumerate(raw_vectors):
            if not isinstance(vec, list) or len(vec) != dim:
                raise Eg2OnnxError(f"Vector[{idx}] expected dim={dim}")
            floats = [float(x) for x in vec]
            if not all(math.isfinite(x) for x in floats):
                all_finite = False
                raise Eg2OnnxError(f"Vector[{idx}] contains non-finite value")
            norm = math.sqrt(sum(x * x for x in floats))
            norms.append(norm)
            if abs(norm - 1.0) > 1e-2:
                all_normalized = False
                if require_normalized:
                    raise Eg2OnnxError(f"Vector[{idx}] failed L2 norm check: {norm:.6f}")
            vectors.append(floats)

        return Eg2OnnxEmbedResult(
            schema=SCHEMA_EG2_ONNX_V1,
            model_id=str(body.get("model_id") or "onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx"),
            encoder_profile=f"eg2-onnx-q8-mrl-{dim}",
            dimensions=dim,
            vectors=vectors,
            l2_norms=norms,
            all_finite=all_finite,
            all_normalized=all_normalized,
            latency_ms=float(body["elapsed_ms"]) if body.get("elapsed_ms") is not None else (float(body["latency_ms"]) if body.get("latency_ms") is not None else None),
            artifact_manifest_sha256=artifact_digest,
            tokenizer_sha256=tokenizer_digest,
            instance_id=instance_id,
            input_sha256=expected_inputs,
            execution_providers=tuple(raw_providers),
            truncated_count=truncated_count,
        )
