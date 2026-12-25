from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/build-wave48-postgres-api-kv-proposals-v1.py"
SPEC = importlib.util.spec_from_file_location("build_wave48_postgres_api_kv_proposals_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_extract_sql_kv_features_for_gin_create_index() -> None:
    sql = "CREATE INDEX CONCURRENTLY atlas_hyperedges_members_gin ON atlas_hyperedges USING GIN (member_tree_node_ids);"
    kv = mod.extract_sql_kv_features_v1(sql)
    assert kv["statement_kind"] == "CREATE_INDEX"
    assert kv["access_method"] == "gin"
    assert kv["operation_kind"] == "DDL"
    assert kv["requires_approval"] is True
    assert kv["concurrently"] is True
    assert len(kv["sha256"]) == 64


def test_build_knowledge_card_and_nary_tuple_for_gin_section() -> None:
    sql = "CREATE INDEX idx_members_gin ON docs USING GIN (tags);"
    page_text = f"GIN is a Generalized Inverted Index for arrays and JSONB.\n{sql}\n"
    page_bytes = page_text.encode("utf-8")
    start = page_bytes.index(sql.encode("utf-8"))
    end = start + len(sql.encode("utf-8"))

    chunk = {
        "candidateId": "cand_gin_1",
        "ordinal": 42,
        "page": 497,
        "startByte": 0,
        "endByte": len(page_bytes),
        "text": page_text,
        "contentSha256": mod.sha256_bytes(page_bytes),
    }
    structure = {
        "candidateId": "cand_gin_1",
        "headingPathAtPage": ["Chapter 11. Indexes", "11.2. Index Types", "11.2.4. GIN"],
        "sqlAst": [{"startByte": start, "endByte": end, "sha256": mod.sha256_bytes(sql.encode("utf-8")), "astType": "Create"}],
    }
    card, tuples = mod.build_knowledge_card_and_tuples_v1(chunk, structure, page_bytes, document_sha256="a" * 64)
    assert card["featureLabel"] == "database.postgresql.indexing.gin"
    assert card["entityKind"] == "INDEX_ACCESS_METHOD"
    assert card["recommendationStatus"] == "PROPOSAL_ONLY"
    assert card["qualification"]["ontologyAdmitted"] is False
    assert len(card["sqlKvFeatures"]) == 1
    assert len(tuples) == 1
    assert tuples[0]["arity"] == 7
    assert tuples[0]["status"] == "PROPOSAL_ONLY"
    assert tuples[0]["canonicalAuthority"] is False
    assert tuples[0]["tupleOrigin"] == "DOCUMENTATION_CONCEPT_CANDIDATE"
    assert {"role": "access_method", "value": "GIN"} in tuples[0]["members"]


def test_run_fails_closed_on_chunk_digest_mismatch(tmp_path: Path) -> None:
    (tmp_path / "chunks.ndjson").write_text('{"candidateId":"c1"}\n', encoding="utf-8")
    (tmp_path / "structure-proposals-v2.ndjson").write_text('{"candidateId":"c1"}\n', encoding="utf-8")
    (tmp_path / "pages.ndjson").write_text('{"page":1,"text":"hi"}\n', encoding="utf-8")
    (tmp_path / "receipt.json").write_text(
        json.dumps({"sourceSha256": "0" * 64, "chunkPayloadSha256": "bad", "pagePayloadSha256": "0" * 64}),
        encoding="utf-8",
    )
    (tmp_path / "structure-receipt-v2.json").write_text(json.dumps({"structureSha256": "0" * 64}), encoding="utf-8")
    with pytest.raises(ValueError, match="CHUNK_PAYLOAD_SHA256_MISMATCH"):
        mod.run(tmp_path)
