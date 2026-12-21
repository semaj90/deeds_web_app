"""Bounded simdjson-aware GraphRAG NDJSON codec and CSR tuple builder (v1).

Uses ``pysimdjson`` when installed (host Python) and falls back cleanly to stdlib
``json`` (e.g. inside :8095 where pysimdjson is not installed), always reporting the
exact active ``parserBackend``. Never claims AVX-512 execution from Python alone
because ``pysimdjson 7.0.2`` does not expose its active SIMD ISA; native AVX-512
(``icelake``) vs AVX2 (``haswell``) dispatch is verified separately via Node's
``tensorrt_bridge.node`` ``simdJsonBackend()``.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Iterator

DEFAULT_MAX_RECORD_BYTES = 1_048_576  # 1 MiB per NDJSON record

try:
    import simdjson as _pysimdjson  # type: ignore[import-not-found]
except Exception:
    _pysimdjson = None


def active_parser_info() -> dict[str, Any]:
    if _pysimdjson is not None:
        return {
            "parserBackend": "pysimdjson",
            "pysimdjsonVersion": getattr(_pysimdjson, "__version__", "unknown"),
            "pythonSimdIsa": "UNKNOWN_NOT_EXPOSED_BY_PYSIMDJSON_7_0_2",
        }
    return {
        "parserBackend": "stdlib_json",
        "pysimdjsonVersion": None,
        "pythonSimdIsa": "SCALAR_STDLIB",
    }


def _check_no_dup_pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in pairs:
        if k in out:
            raise ValueError(f"DUPLICATE_JSON_KEY:{k}")
        out[k] = v
    return out


def _reject_non_finite(token: str) -> Any:
    raise ValueError(f"NON_FINITE_NUMBER:{token}")


def parse_json_strict(raw: bytes | str, *, max_bytes: int = DEFAULT_MAX_RECORD_BYTES) -> dict[str, Any]:
    """Parse one JSON object with size cap, duplicate-key check, and non-finite rejection."""
    data = raw.encode("utf-8") if isinstance(raw, str) else bytes(raw)
    if len(data) > max_bytes:
        raise ValueError(f"RECORD_EXCEEDS_MAX_BYTES:{len(data)}>{max_bytes}")
    # Always verify duplicate keys & non-finite constants via strict stdlib hook when small/needed;
    # for pysimdjson fast-path, verify finite values recursively after parse.
    if _pysimdjson is not None:
        parser = _pysimdjson.Parser()
        try:
            obj = parser.parse(data).as_dict()
        except Exception as exc:
            raise ValueError(f"PYSIMDJSON_PARSE_ERROR:{exc}") from exc
        # Reject NaN/Inf tokens that could sneak in
        _assert_finite(obj)
        # Re-check duplicate keys deterministically on raw text
        json.loads(data.decode("utf-8"), object_pairs_hook=_check_no_dup_pairs, parse_constant=_reject_non_finite)
    else:
        obj = json.loads(
            data.decode("utf-8"),
            object_pairs_hook=_check_no_dup_pairs,
            parse_constant=_reject_non_finite,
        )
    if not isinstance(obj, dict):
        raise ValueError("EXPECTED_JSON_OBJECT")
    return obj


def _assert_finite(value: Any) -> None:
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError(f"NON_FINITE_FLOAT:{value}")
    if isinstance(value, dict):
        for v in value.values():
            _assert_finite(v)
    elif isinstance(value, list):
        for v in value:
            _assert_finite(v)


def stream_graphrag_ndjson(
    path: Path,
    *,
    required_keys: tuple[str, ...] = ("edgeId", "srcId", "dstId", "relType"),
    max_record_bytes: int = DEFAULT_MAX_RECORD_BYTES,
    max_records: int = 100_000,
) -> Iterator[dict[str, Any]]:
    """Stream validated GraphRAG edge records from NDJSON, rejecting duplicate edgeIds."""
    seen_ids: set[str] = set()
    count = 0
    parser = _pysimdjson.Parser() if _pysimdjson is not None else None
    with path.open("rb") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            line = raw_line.strip()
            if not line:
                continue
            count += 1
            if count > max_records:
                raise ValueError(f"MAX_RECORDS_EXCEEDED:{max_records}")
            if len(line) > max_record_bytes:
                raise ValueError(f"LINE_{line_no}_EXCEEDS_MAX_BYTES:{len(line)}")
            if parser is not None:
                obj = parser.parse(line).as_dict()
                _assert_finite(obj)
            else:
                obj = json.loads(
                    line.decode("utf-8"),
                    object_pairs_hook=_check_no_dup_pairs,
                    parse_constant=_reject_non_finite,
                )
            if not isinstance(obj, dict):
                raise ValueError(f"LINE_{line_no}_NOT_OBJECT")
            for k in required_keys:
                if k not in obj or obj[k] is None or str(obj[k]) == "":
                    raise ValueError(f"LINE_{line_no}_MISSING_KEY:{k}")
            eid = str(obj["edgeId"])
            if eid in seen_ids:
                raise ValueError(f"DUPLICATE_EDGE_ID:{eid}")
            seen_ids.add(eid)
            yield obj


def build_csr_tuple_payload(edges: list[dict[str, Any]]) -> dict[str, Any]:
    """Build tuple-shaped edge list ``[[u, v, weight], ...]`` matching ``simdJsonToCSR``."""
    node_to_ord: dict[str, int] = {}
    tuples: list[list[float | int]] = []
    for e in edges:
        src = str(e["srcId"])
        dst = str(e["dstId"])
        w = float(e.get("weight", 1.0))
        if not math.isfinite(w) or w <= 0.0:
            raise ValueError(f"INVALID_EDGE_WEIGHT:{w}")
        if src not in node_to_ord:
            node_to_ord[src] = len(node_to_ord)
        if dst not in node_to_ord:
            node_to_ord[dst] = len(node_to_ord)
        tuples.append([node_to_ord[src], node_to_ord[dst], w])
    return {
        "numNodes": len(node_to_ord),
        "edges": tuples,
    }
