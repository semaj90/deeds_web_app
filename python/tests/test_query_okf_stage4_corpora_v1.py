from __future__ import annotations

import importlib.util
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/query-okf-stage4-corpora-v1.py"
SPEC = importlib.util.spec_from_file_location("query_okf_stage4_corpora_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_discovers_all_11_stage4_corpora() -> None:
    corpora = mod.discover_stage4_corpora_v1()
    ids = {c["id"] for c in corpora}
    assert len(corpora) >= 11
    assert {"postgresql-18", "sveltekit-2-59-svelte-5", "oaklib-0-7-4", "dspy-3-5"} <= ids


def test_queries_resolve_postgresql_gin_and_sveltekit_load_with_nary_tuples() -> None:
    pg_res = mod.query_stage4_corpora_v1("PostgreSQL 18 GIN index", top_k=3)
    assert pg_res["status"] == "EVIDENCE_FOUND_PROPOSAL_ONLY"
    assert pg_res["canonicalAuthority"] is False
    assert pg_res["databaseWrites"] is False
    assert pg_res["cardsScanned"] >= 15000
    assert pg_res["hits"][0]["corpusId"] == "postgresql-18"
    assert len(pg_res["naryTuples"]) >= 1
    assert "ATLASDOM:database.postgresql" in pg_res["dagHits"]

    sk_res = mod.query_stage4_corpora_v1("SvelteKit routing load function", top_k=3)
    assert sk_res["status"] == "EVIDENCE_FOUND_PROPOSAL_ONLY"
    assert any(h["corpusId"] == "sveltekit-2-59-svelte-5" for h in sk_res["hits"])


def test_abstains_cleanly_when_no_evidence_matches() -> None:
    res = mod.query_stage4_corpora_v1("xyzzynonexistentprotocol9999", top_k=3)
    assert res["status"] == "ABSTAIN"
    assert res["abstentionReason"] == "NO_EVIDENCE_ABOVE_THRESHOLD"
    assert res["hits"] == []
    assert res["naryTuples"] == []
