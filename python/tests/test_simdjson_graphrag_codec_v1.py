from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parent_atlas_ontology.simdjson_graphrag_codec_v1 import (
    active_parser_info,
    build_csr_tuple_payload,
    parse_json_strict,
    stream_graphrag_ndjson,
)


def test_active_parser_info_never_claims_avx512() -> None:
    info = active_parser_info()
    assert info["parserBackend"] in {"pysimdjson", "stdlib_json"}
    assert "AVX" not in info["pythonSimdIsa"] or info["pythonSimdIsa"].startswith("UNKNOWN_")


def test_parse_json_strict_rejects_dup_keys_nonfinite_and_oversize() -> None:
    assert parse_json_strict('{"a": 1, "b": 2.5}') == {"a": 1, "b": 2.5}
    with pytest.raises(ValueError, match="DUPLICATE_JSON_KEY"):
        parse_json_strict('{"a": 1, "a": 2}')
    # pysimdjson rejects NaN natively (TAPE_ERROR); stdlib fallback rejects via parse_constant (NON_FINITE).
    with pytest.raises(ValueError, match="NON_FINITE|PYSIMDJSON_PARSE_ERROR"):
        parse_json_strict('{"x": NaN}')
    with pytest.raises(ValueError, match="RECORD_EXCEEDS_MAX_BYTES"):
        parse_json_strict('{"x": "' + ("a" * 64) + '"}', max_bytes=32)


def test_stream_graphrag_ndjson_and_csr_tuples(tmp_path: Path) -> None:
    p = tmp_path / "edges.ndjson"
    rows = [
        {"edgeId": "e1", "srcId": "a", "dstId": "b", "relType": "CALLS", "weight": 1.0},
        {"edgeId": "e2", "srcId": "b", "dstId": "c", "relType": "IMPORTS", "weight": 2.0},
    ]
    p.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    loaded = list(stream_graphrag_ndjson(p))
    assert len(loaded) == 2

    csr = build_csr_tuple_payload(loaded)
    assert csr["numNodes"] == 3
    assert csr["edges"] == [[0, 1, 1.0], [1, 2, 2.0]]

    # Duplicate edgeId must fail closed
    p_dup = tmp_path / "dup.ndjson"
    p_dup.write_text("\n".join(json.dumps(rows[0]) for _ in range(2)) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="DUPLICATE_EDGE_ID"):
        list(stream_graphrag_ndjson(p_dup))
