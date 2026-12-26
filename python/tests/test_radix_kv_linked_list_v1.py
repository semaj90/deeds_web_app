from __future__ import annotations

import random
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from atlas_compute.radix_kv_linked_list_v1 import (  # noqa: E402
    build_radix_kv_linked_list_v1,
    build_som_kv_linked_list_v1,
    pack_som_bucket_id_v1,
    to_receipt_dict_v1,
)


def test_som_kv_linked_list_matches_oracle_order_and_quick_hits() -> None:
    rng = random.Random(20261226)
    clusters = [rng.randint(0, 5) for _ in range(120)]
    bmus = [rng.randint(0, 399) for _ in range(120)]
    ordinals = rng.sample(range(10_000, 99_999), 120)
    vals = [i * 10 + 3 for i in range(120)]

    # Force a multi-entry collision bucket for quick-hit chain check
    for i in range(5):
        clusters[i] = 2
        bmus[i] = 17

    idx = build_som_kv_linked_list_v1(clusters, bmus, ordinals, vals)
    assert len(idx) == 120
    assert idx.canonical_authority is False

    bucket = pack_som_bucket_id_v1(2, 17)
    chain = list(idx.iter_bucket_kv(bucket))
    expected = sorted(
        ((k, v) for c, b, o, v in zip(clusters, bmus, ordinals, vals) if (c, b) == (2, 17) for k in [(c << 48) | (b << 32) | o]),
        key=lambda p: p[0],
    )
    assert chain == expected
    assert idx.quick_hits(bucket, limit=3) == expected[:3]
    assert idx.quick_hits(pack_som_bucket_id_v1(99, 0)) == []

    # Verify global top-byte linked list concatenation matches exact sorted keys
    rebuilt: list[tuple[int, int]] = []
    for byte_val in range(256):
        rebuilt.extend(idx.iter_top_byte_kv(byte_val))
    assert len(rebuilt) == 120
    assert [k for k, _ in rebuilt] == sorted(k for k, _ in rebuilt)

    receipt = to_receipt_dict_v1(idx)
    assert receipt["canonicalAuthority"] is False
    assert receipt["entryCount"] == 120
    assert receipt["memoryBytes"] > 0


def test_radix_kv_linked_list_stability_and_fail_closed_guards() -> None:
    keys = [0x0100_0000_0000_0005, 0x0100_0000_0000_0002, 0x0100_0000_0000_0005]
    vals = [10, 20, 30]
    idx = build_radix_kv_linked_list_v1(keys, vals, bucket_shift=56)
    assert list(idx.iter_top_byte_kv(0x01)) == [
        (0x0100_0000_0000_0002, 20),
        (0x0100_0000_0000_0005, 10),
        (0x0100_0000_0000_0005, 30),
    ]

    with pytest.raises(ValueError, match="KV_LENGTH_MISMATCH"):
        build_radix_kv_linked_list_v1([1, 2], [10])
    with pytest.raises(ValueError, match="DUPLICATE_CANDIDATE_ORDINAL"):
        build_som_kv_linked_list_v1([0, 0], [1, 2], [42, 42], [10, 20])
    with pytest.raises(ValueError, match="SOM_RADIX_KEY_OUT_OF_RANGE"):
        build_som_kv_linked_list_v1([0], [400], [1], [10])
    with pytest.raises(ValueError, match="PREFIX_BYTE_OUT_OF_RANGE"):
        list(idx.iter_top_byte_kv(256))


def test_empty_and_single_entry() -> None:
    empty = build_radix_kv_linked_list_v1([], [])
    assert len(empty) == 0
    assert empty.quick_hits(0) == []

    single = build_som_kv_linked_list_v1([3], [42], [7], [99])
    assert single.quick_hits(pack_som_bucket_id_v1(3, 42)) == [((3 << 48) | (42 << 32) | 7, 99)]
