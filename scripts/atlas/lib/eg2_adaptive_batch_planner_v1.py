"""Adaptive token-bucketed batch planner for EG2 TensorRT-RTX worker (:18094).

Reuses the Wave 79 winning defaults without modifying TensorRT inference internals:
  - max_batch_size = 8
  - max_context_tokens = 512
  - max_padded_tokens = 4096
  - reject_over_context = True (quarantines >512-token items instead of silent truncation)
  - stable chunk ordinals preserved across sorting/unsorting
  - exact SHA-256 input digests + model/representation/tokenizer binding
  - compact checkpoint bitmap for idempotent resume
  - bounded prefetch queue with cancellation event and backpressure
  - 64-byte-aligned numpy staging buffer helper
"""
from __future__ import annotations

import hashlib
import math
import queue
import threading
from dataclasses import dataclass
from typing import Any, Callable, Iterable, Sequence

import numpy as np

DEFAULT_MAX_BATCH_SIZE = 8
DEFAULT_MAX_CONTEXT_TOKENS = 512
DEFAULT_MAX_PADDED_TOKENS = 4096
DEFAULT_STAGING_ALIGNMENT_BYTES = 64


def sha256_prefixed(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class PlannedItem:
    ordinal: int
    row_id: str
    text: str
    input_sha256: str
    token_count: int


@dataclass(frozen=True)
class PlannedBatch:
    batch_index: int
    items: tuple[PlannedItem, ...]
    max_token_count: int
    padded_tokens: int
    actual_tokens: int

    @property
    def padding_ratio(self) -> float:
        return self.padded_tokens / self.actual_tokens if self.actual_tokens > 0 else 1.0


@dataclass(frozen=True)
class BindingSpec:
    model_id: str
    model_revision: str
    representation_id: str
    tokenizer_sha256: str


@dataclass(frozen=True)
class BatchPlan:
    binding: BindingSpec
    max_batch_size: int
    max_context_tokens: int
    max_padded_tokens: int
    batches: tuple[PlannedBatch, ...]
    quarantined: tuple[dict[str, Any], ...]
    total_input_items: int
    planned_items: int
    actual_tokens: int
    padded_tokens: int

    @property
    def padding_ratio(self) -> float:
        return self.padded_tokens / self.actual_tokens if self.actual_tokens > 0 else 1.0


def plan_token_bucketed_batches(
    rows: Sequence[tuple[str, str]],
    *,
    count_tokens_fn: Callable[[Sequence[str]], Sequence[int]],
    binding: BindingSpec,
    max_batch_size: int = DEFAULT_MAX_BATCH_SIZE,
    max_context_tokens: int = DEFAULT_MAX_CONTEXT_TOKENS,
    max_padded_tokens: int = DEFAULT_MAX_PADDED_TOKENS,
    max_padding_ratio: float | None = 1.25,
) -> BatchPlan:
    if max_batch_size < 1 or max_batch_size > 8:
        raise ValueError(f"EG2_MAX_BATCH_SIZE_OUT_OF_BOUNDS:{max_batch_size}")
    if max_context_tokens < 1 or max_context_tokens > 8192:
        raise ValueError(f"EG2_MAX_CONTEXT_TOKENS_OUT_OF_BOUNDS:{max_context_tokens}")
    if max_padded_tokens < max_context_tokens:
        raise ValueError("EG2_MAX_PADDED_TOKENS_LT_CONTEXT")
    if max_padding_ratio is not None and max_padding_ratio < 1.0:
        raise ValueError(f"EG2_MAX_PADDING_RATIO_INVALID:{max_padding_ratio}")
    if not all([binding.model_id, binding.model_revision, binding.representation_id, binding.tokenizer_sha256]):
        raise ValueError("EG2_BINDING_INCOMPLETE")

    seen_ids: set[str] = set()
    cleaned: list[tuple[int, str, str, str]] = []
    quarantined: list[dict[str, Any]] = []
    for ordinal, (row_id, raw_text) in enumerate(rows):
        sid = str(row_id)
        if not sid:
            raise ValueError(f"EG2_EMPTY_ROW_ID:{ordinal}")
        if sid in seen_ids:
            raise ValueError(f"EG2_DUPLICATE_ROW_ID:{sid}")
        seen_ids.add(sid)
        text = str(raw_text).strip()
        if not text:
            quarantined.append({"ordinal": ordinal, "rowId": sid, "reason": "EMPTY_TEXT", "tokenCount": 0})
            continue
        cleaned.append((ordinal, sid, text, sha256_prefixed(text)))

    if not cleaned:
        return BatchPlan(
            binding=binding,
            max_batch_size=max_batch_size,
            max_context_tokens=max_context_tokens,
            max_padded_tokens=max_padded_tokens,
            batches=(),
            quarantined=tuple(quarantined),
            total_input_items=len(rows),
            planned_items=0,
            actual_tokens=0,
            padded_tokens=0,
        )

    counts = list(count_tokens_fn([item[2] for item in cleaned]))
    if len(counts) != len(cleaned):
        raise ValueError(f"EG2_TOKEN_COUNT_LEN_MISMATCH:{len(counts)}!={len(cleaned)}")

    eligible: list[PlannedItem] = []
    for (ordinal, sid, text, digest), tok in zip(cleaned, counts):
        t = int(tok)
        if t <= 0:
            quarantined.append({"ordinal": ordinal, "rowId": sid, "reason": "ZERO_TOKENS", "tokenCount": t})
        elif t > max_context_tokens:
            quarantined.append(
                {
                    "ordinal": ordinal,
                    "rowId": sid,
                    "reason": "OVER_CONTEXT_TOKENS",
                    "tokenCount": t,
                    "maxContextTokens": max_context_tokens,
                    "inputSha256": digest,
                }
            )
        else:
            eligible.append(PlannedItem(ordinal=ordinal, row_id=sid, text=text, input_sha256=digest, token_count=t))

    # Stable token-length grouping: tie-break by original ordinal for deterministic output.
    eligible.sort(key=lambda item: (item.token_count, item.ordinal))

    batches: list[PlannedBatch] = []
    cur: list[PlannedItem] = []
    cur_max = 0
    cur_actual = 0
    for item in eligible:
        next_max = max(cur_max, item.token_count)
        next_count = len(cur) + 1
        next_actual = cur_actual + item.token_count
        next_padded = next_count * next_max
        ratio_exceeded = (
            max_padding_ratio is not None
            and next_actual > 0
            and (next_padded / next_actual) > max_padding_ratio
        )
        if cur and (next_count > max_batch_size or next_padded > max_padded_tokens or ratio_exceeded):
            batches.append(
                PlannedBatch(
                    batch_index=len(batches),
                    items=tuple(cur),
                    max_token_count=cur_max,
                    padded_tokens=cur_max * len(cur),
                    actual_tokens=cur_actual,
                )
            )
            cur = [item]
            cur_max = item.token_count
            cur_actual = item.token_count
        else:
            cur.append(item)
            cur_max = next_max
            cur_actual = next_actual

    if cur:
        act = sum(x.token_count for x in cur)
        batches.append(
            PlannedBatch(
                batch_index=len(batches),
                items=tuple(cur),
                max_token_count=cur_max,
                padded_tokens=cur_max * len(cur),
                actual_tokens=act,
            )
        )

    total_actual = sum(b.actual_tokens for b in batches)
    total_padded = sum(b.padded_tokens for b in batches)
    return BatchPlan(
        binding=binding,
        max_batch_size=max_batch_size,
        max_context_tokens=max_context_tokens,
        max_padded_tokens=max_padded_tokens,
        batches=tuple(batches),
        quarantined=tuple(quarantined),
        total_input_items=len(rows),
        planned_items=len(eligible),
        actual_tokens=total_actual,
        padded_tokens=total_padded,
    )


def validate_embed_response(
    batch: PlannedBatch,
    resp: dict[str, Any],
    *,
    expected_model_id: str,
    expected_manifest_sha256: str,
    dim: int = 768,
    reject_over_context: bool = True,
) -> list[list[float]]:
    if str(resp.get("model_id") or "") != expected_model_id:
        raise RuntimeError("EG2_MODEL_ID_DRIFT")
    if str(resp.get("artifact_manifest_sha256") or "") != expected_manifest_sha256:
        raise RuntimeError("EG2_ARTIFACT_MANIFEST_DRIFT")
    if resp.get("count") != len(batch.items):
        raise ValueError(f"EG2_COUNT_MISMATCH:{resp.get('count')}!={len(batch.items)}")
    trunc = list(resp.get("truncated_indices") or [])
    if reject_over_context and trunc:
        raise ValueError(f"EG2_OVER_CONTEXT_REJECTED:{sorted(int(i) for i in trunc)}")
    vecs = (resp.get("embeddings") or {}).get(str(dim))
    if not isinstance(vecs, list) or len(vecs) != len(batch.items):
        raise ValueError(f"EG2_VEC_{dim}_MISSING_OR_MISMATCH")
    out: list[list[float]] = []
    for item, raw in zip(batch.items, vecs):
        if not isinstance(raw, list) or len(raw) != dim:
            raise ValueError(f"EG2_DIM_MISMATCH:{item.row_id}")
        vec: list[float] = []
        sq = 0.0
        for v in raw:
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ValueError(f"EG2_NON_NUMERIC:{item.row_id}")
            fv = float(v)
            if not math.isfinite(fv):
                raise ValueError(f"EG2_NON_FINITE:{item.row_id}")
            vec.append(fv)
            sq += fv * fv
        norm = math.sqrt(sq)
        if norm == 0.0:
            raise ValueError(f"EG2_ZERO_NORM:{item.row_id}")
        if not (0.98 <= norm <= 1.02):
            raise ValueError(f"EG2_NORM_OUT_OF_RANGE:{item.row_id}:{norm:.6f}")
        out.append(vec)
    return out


class CheckpointBitmap:
    """Compact LSB0 bitset tracking completed chunk ordinals for idempotent resume."""

    def __init__(self, size: int, initial_bytes: bytes | None = None) -> None:
        if size < 0:
            raise ValueError("BITMAP_SIZE_NEGATIVE")
        self.size = size
        nbytes = (size + 7) // 8
        if initial_bytes is not None:
            if len(initial_bytes) != nbytes:
                raise ValueError(f"BITMAP_LEN_MISMATCH:{len(initial_bytes)}!={nbytes}")
            self._buf = bytearray(initial_bytes)
        else:
            self._buf = bytearray(nbytes)

    def _check(self, ordinal: int) -> None:
        if ordinal < 0 or ordinal >= self.size:
            raise IndexError(f"BITMAP_ORDINAL_OOB:{ordinal}")

    def mark_done(self, ordinal: int) -> None:
        self._check(ordinal)
        self._buf[ordinal >> 3] |= 1 << (ordinal & 7)

    def is_done(self, ordinal: int) -> bool:
        self._check(ordinal)
        return bool(self._buf[ordinal >> 3] & (1 << (ordinal & 7)))

    def done_count(self) -> int:
        return sum(int(b).bit_count() for b in self._buf)

    def pending_ordinals(self) -> list[int]:
        return [i for i in range(self.size) if not self.is_done(i)]

    def to_hex(self) -> str:
        return self._buf.hex()

    @classmethod
    def from_hex(cls, size: int, hex_str: str) -> "CheckpointBitmap":
        return cls(size, bytes.fromhex(hex_str))


def aligned_float32_buffer(rows: int, cols: int, alignment: int = DEFAULT_STAGING_ALIGNMENT_BYTES) -> np.ndarray:
    """Allocate a contiguous float32 array whose base pointer is aligned to `alignment` bytes."""
    if rows < 0 or cols < 0:
        raise ValueError("STAGING_SHAPE_NEGATIVE")
    if alignment <= 0 or (alignment & (alignment - 1)) != 0:
        raise ValueError("STAGING_ALIGNMENT_NOT_POW2")
    nbytes = rows * cols * 4
    raw = np.empty(nbytes + alignment, dtype=np.uint8)
    addr = int(raw.ctypes.data)
    offset = (alignment - (addr % alignment)) % alignment
    view = raw[offset : offset + nbytes].view(np.float32).reshape(rows, cols)
    assert int(view.ctypes.data) % alignment == 0
    return view


_SENTINEL = object()


class BoundedPrefetchPipeline:
    """Single-producer bounded queue with backpressure and cooperative cancellation."""

    def __init__(
        self,
        items: Iterable[Any],
        prepare_fn: Callable[[Any], Any],
        *,
        max_queue_depth: int = 4,
    ) -> None:
        if max_queue_depth < 1 or max_queue_depth > 32:
            raise ValueError(f"PREFETCH_DEPTH_OUT_OF_BOUNDS:{max_queue_depth}")
        self._items = items
        self._prepare_fn = prepare_fn
        self._queue: queue.Queue[Any] = queue.Queue(maxsize=max_queue_depth)
        self._cancel = threading.Event()
        self._error: BaseException | None = None
        self._thread = threading.Thread(target=self._produce, daemon=True)

    def _produce(self) -> None:
        try:
            for item in self._items:
                if self._cancel.is_set():
                    break
                prepared = self._prepare_fn(item)
                while not self._cancel.is_set():
                    try:
                        self._queue.put(prepared, timeout=0.05)
                        break
                    except queue.Full:
                        continue
        except BaseException as exc:
            self._error = exc
        finally:
            while True:
                try:
                    self._queue.put(_SENTINEL, timeout=0.05)
                    break
                except queue.Full:
                    if self._cancel.is_set():
                        try:
                            self._queue.get_nowait()
                        except queue.Empty:
                            pass

    def cancel(self) -> None:
        self._cancel.set()

    def __enter__(self) -> "BoundedPrefetchPipeline":
        self._thread.start()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.cancel()
        self._thread.join(timeout=5.0)

    def __iter__(self) -> Iterable[Any]:
        while True:
            val = self._queue.get()
            if val is _SENTINEL:
                if self._error is not None:
                    raise self._error
                break
            yield val
