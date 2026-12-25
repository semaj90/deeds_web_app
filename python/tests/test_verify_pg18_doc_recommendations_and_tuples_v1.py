from __future__ import annotations

import importlib.util
import os
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/verify-pg18-doc-recommendations-and-tuples-v1.py"
SPEC = importlib.util.spec_from_file_location("verify_pg18_doc_recommendations_and_tuples_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def _dsn() -> str:
    mod._load_env()
    return os.environ["DATABASE_URL"]


def test_live_pg18_gin_and_explain_and_mvcc_recommendations_and_tuples() -> None:
    dsn = _dsn()
    for q in (
        "CREATE INDEX CONCURRENTLY GIN",
        "EXPLAIN ANALYZE bitmap index scan",
        "MVCC transaction isolation lock",
    ):
        res = mod.query_live_pg18_recommendations_and_tuples_v1(q, dsn=dsn, top_k=3)
        assert res["status"] == "EVIDENCE_FOUND_PROPOSAL_ONLY", f"unexpected status for {q}"
        assert res["canonicalAuthority"] is False
        assert res["databaseWritesPerformed"] is False
        assert len(res["recommendations"]) == 3
        assert len(res["relationTuples"]) == 3
        assert all(t["arity"] >= 6 and t["status"] == "PROPOSAL_ONLY" for t in res["relationTuples"])
        assert "ATLASDOM:database.postgresql" in res["dagHits"]


def test_live_pg18_abstains_when_no_fts_hits() -> None:
    res = mod.query_live_pg18_recommendations_and_tuples_v1("xyzzynonexistenttoken99999", dsn=_dsn(), top_k=3)
    assert res["status"] == "ABSTAIN"
    assert res["abstentionReason"] == "NO_PG18_FTS_HITS"
    assert res["recommendations"] == []
    assert res["relationTuples"] == []
