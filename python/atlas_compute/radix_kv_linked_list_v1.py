"""Flat-array intrusive linked lists over deterministic radix-sorted 64-bit KV pairs (v1).

Reuses `pack_som_radix_key_py` and `MAX_SOM_RADIX_CANDIDATES_V1` from `radix_sort_cpp_helper_v1`.
Provides O(1) bucket head access and deterministic radix-ordered chain traversal with zero
per-node Python object overhead (contiguous `int32` `head`/`tail`/`next` arrays, `-1` sentinel).

Strictly read-only / non-canonical (`canonical_authority = False`).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterator, Sequence

import numpy as np

from atlas_compute.radix_sort_cpp_helper_v1 import (
    MAX_SOM_RADIX_CANDIDATES_V1,
    pack_som_radix_key_py,
)

SENTINEL_NONE = -1
SOM_CELL_COUNT_V1 = 400  # 20x20 SOM grid (0..399)
NUM_BYTE_BUCKETS = 256


@dataclass(frozen=True)
class RadixKvLinkedListIndexV1:
    """Immutable flat-array intrusive linked-list index over radix-sorted (key, value) pairs."""

    schema: str
    keys: np.ndarray          # uint64[N], sorted ascending (stable LSD radix order)
    values: np.ndarray        # int64[N], aligned payload values (e.g. row/ordinal refs)
    bucket_keys: np.ndarray   # uint64[B], sorted unique bucket ids (for SOM: (cluster<<16)|bmu)
    head: dict[int, int]      # bucket_id -> first index in sorted arrays
    tail: dict[int, int]      # bucket_id -> last index in sorted arrays
    next_idx: np.ndarray      # int32[N], next node index in same bucket or -1
    byte_head: np.ndarray     # int32[256], first node index per top byte (key >> 56)
    byte_next: np.ndarray     # int32[N], next node index within top-byte bucket or -1
    canonical_authority: bool = False

    def __len__(self) -> int:
        return int(self.keys.shape[0])

    def iter_bucket_kv(self, bucket_id: int) -> Iterator[tuple[int, int]]:
        """Yield `(key, value)` pairs in exact radix-sorted order for `bucket_id`."""
        idx = self.head.get(int(bucket_id), SENTINEL_NONE)
        keys = self.keys
        values = self.values
        next_idx = self.next_idx
        while idx != SENTINEL_NONE:
            yield int(keys[idx]), int(values[idx])
            idx = int(next_idx[idx])

    def quick_hits(self, bucket_id: int, limit: int = 16) -> list[tuple[int, int]]:
        """Return up to `limit` radix-ordered `(key, value)` hits from `bucket_id`."""
        if limit <= 0:
            return []
        out: list[tuple[int, int]] = []
        for pair in self.iter_bucket_kv(bucket_id):
            out.append(pair)
            if len(out) >= limit:
                break
        return out

    def iter_top_byte_kv(self, prefix_byte: int) -> Iterator[tuple[int, int]]:
        """Yield `(key, value)` pairs in radix-sorted order for `prefix_byte = (key >> 56)`."""
        b = int(prefix_byte)
        if not (0 <= b < NUM_BYTE_BUCKETS):
            raise ValueError("PREFIX_BYTE_OUT_OF_RANGE")
        idx = int(self.byte_head[b])
        keys = self.keys
        values = self.values
        byte_next = self.byte_next
        while idx != SENTINEL_NONE:
            yield int(keys[idx]), int(values[idx])
            idx = int(byte_next[idx])

    def memory_bytes(self) -> int:
        """Total contiguous NumPy backing-array bytes (excludes Python dict overhead)."""
        return int(
            self.keys.nbytes
            + self.values.nbytes
            + self.bucket_keys.nbytes
            + self.next_idx.nbytes
            + self.byte_head.nbytes
            + self.byte_next.nbytes
        )


def _lsd_radix_argsort_u64(keys: np.ndarray) -> np.ndarray:
    """Deterministic 8-pass 8-bit LSD stable radix argsort for uint64 keys."""
    n = int(keys.shape[0])
    order = np.arange(n, dtype=np.int32)
    if n <= 1:
        return order
    for pass_idx in range(8):
        shift = np.uint64(pass_idx * 8)
        bytes_view = ((keys[order] >> shift) & np.uint64(0xFF)).astype(np.uint8)
        # Stable counting sort by byte bucket
        counts = np.bincount(bytes_view, minlength=NUM_BYTE_BUCKETS)
        offsets = np.empty(NUM_BYTE_BUCKETS, dtype=np.int64)
        running = 0
        for b in range(NUM_BYTE_BUCKETS):
            offsets[b] = running
            running += int(counts[b])
        next_order = np.empty(n, dtype=np.int32)
        for pos in range(n):
            b = int(bytes_view[pos])
            next_order[offsets[b]] = order[pos]
            offsets[b] += 1
        order = next_order
    return order


def build_radix_kv_linked_list_v1(
    keys: Sequence[int],
    values: Sequence[int],
    *,
    bucket_shift: int = 32,
) -> RadixKvLinkedListIndexV1:
    """Sort `(key, value)` pairs with 8-pass LSD radix sort and link each bucket in O(N)."""
    if len(keys) != len(values):
        raise ValueError("KV_LENGTH_MISMATCH")
    n = len(keys)
    if n > MAX_SOM_RADIX_CANDIDATES_V1:
        raise ValueError("SOM_RADIX_CANDIDATE_LIMIT_EXCEEDED")
    if not (0 <= bucket_shift <= 63):
        raise ValueError("BUCKET_SHIFT_OUT_OF_RANGE")

    for k in keys:
        if not (0 <= int(k) <= 0xFFFFFFFFFFFFFFFF):
            raise ValueError("KEY_UINT64_OUT_OF_RANGE")

    raw_keys = np.asarray([int(k) for k in keys], dtype=np.uint64)
    raw_vals = np.asarray([int(v) for v in values], dtype=np.int64)

    order = _lsd_radix_argsort_u64(raw_keys)
    sorted_keys = raw_keys[order]
    sorted_vals = raw_vals[order]

    next_idx = np.full(n, SENTINEL_NONE, dtype=np.int32)
    head: dict[int, int] = {}
    tail: dict[int, int] = {}
    bucket_order: list[int] = []

    byte_head = np.full(NUM_BYTE_BUCKETS, SENTINEL_NONE, dtype=np.int32)
    byte_tail = np.full(NUM_BYTE_BUCKETS, SENTINEL_NONE, dtype=np.int32)
    byte_next = np.full(n, SENTINEL_NONE, dtype=np.int32)

    shift_u64 = np.uint64(bucket_shift)
    shift_56 = np.uint64(56)
    for i in range(n):
        k = sorted_keys[i]
        bid = int(k >> shift_u64)
        if bid not in head:
            head[bid] = i
            tail[bid] = i
            bucket_order.append(bid)
        else:
            prev = tail[bid]
            next_idx[prev] = i
            tail[bid] = i

        pb = int(k >> shift_56)
        if int(byte_head[pb]) == SENTINEL_NONE:
            byte_head[pb] = i
            byte_tail[pb] = i
        else:
            prev_b = int(byte_tail[pb])
            byte_next[prev_b] = i
            byte_tail[pb] = i

    return RadixKvLinkedListIndexV1(
        schema="atlas.radix-kv-linked-list.v1",
        keys=sorted_keys,
        values=sorted_vals,
        bucket_keys=np.asarray(bucket_order, dtype=np.uint64),
        head=head,
        tail=tail,
        next_idx=next_idx,
        byte_head=byte_head,
        byte_next=byte_next,
        canonical_authority=False,
    )


def build_som_kv_linked_list_v1(
    kmeans_cluster_ids: Sequence[int],
    som_bmu_ids: Sequence[int],
    candidate_ordinals: Sequence[int],
    values: Sequence[int],
) -> RadixKvLinkedListIndexV1:
    """Build a radix-ordered linked list keyed by `(cluster_id, som_bmu_id, candidate_ordinal)`."""
    n = len(candidate_ordinals)
    if not (len(kmeans_cluster_ids) == len(som_bmu_ids) == len(values) == n):
        raise ValueError("SOM_KV_LENGTH_MISMATCH")
    if len(set(int(o) for o in candidate_ordinals)) != n:
        raise ValueError("DUPLICATE_CANDIDATE_ORDINAL")

    keys = [
        pack_som_radix_key_py(int(c), int(b), int(o))
        for c, b, o in zip(kmeans_cluster_ids, som_bmu_ids, candidate_ordinals)
    ]
    return build_radix_kv_linked_list_v1(keys, values, bucket_shift=32)


def pack_som_bucket_id_v1(kmeans_cluster_id: int, som_bmu_id: int) -> int:
    """Return the 32-bit bucket id matching `bucket_shift=32` for `build_som_kv_linked_list_v1`."""
    if not (0 <= kmeans_cluster_id <= 0xFFFF):
        raise ValueError("SOM_RADIX_KEY_OUT_OF_RANGE")
    if not (0 <= som_bmu_id < SOM_CELL_COUNT_V1):
        raise ValueError("SOM_RADIX_KEY_OUT_OF_RANGE")
    return ((int(kmeans_cluster_id) & 0xFFFF) << 16) | (int(som_bmu_id) & 0xFFFF)


def to_receipt_dict_v1(index: RadixKvLinkedListIndexV1) -> dict[str, Any]:
    """Return a compact, non-canonical diagnostic summary (no hidden state)."""
    return {
        "schema": index.schema,
        "entryCount": len(index),
        "bucketCount": int(index.bucket_keys.shape[0]),
        "memoryBytes": index.memory_bytes(),
        "canonicalAuthority": index.canonical_authority,
    }
