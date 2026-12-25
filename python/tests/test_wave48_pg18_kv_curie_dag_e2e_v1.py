from __future__ import annotations

import importlib.util
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/verify-wave48-pg18-kv-curie-dag-e2e-v1.py"
SPEC = importlib.util.spec_from_file_location("verify_wave48_pg18_kv_curie_dag_e2e_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_e2e_pg18_gin_query_resolves_cards_nary_tuples_and_obo_curie_dag() -> None:
    res = mod.query_pg18_kv_curie_dag_v1(feature_label="database.postgresql.indexing.gin", access_method="GIN")
    assert res["canonicalAuthority"] is False
    assert res["databaseWrites"] is False
    assert res["counts"]["totalCards"] == 5881
    assert res["counts"]["totalNaryTuples"] >= 4500
    assert res["counts"]["matchedCards"] >= 30
    assert res["gaps"]["fallbackReferencePct"] < 25.0
    assert res["counts"]["matchedNaryTuples"] >= 1
    assert res["counts"]["resolvedCuries"] >= 1
    assert res["counts"]["dagEdgesTraversed"] >= 1
    assert res["sampleNaryTuple"]["arity"] == 7
    assert res["sampleNaryTuple"]["status"] == "PROPOSAL_ONLY"
    assert res["gaps"]["ontologyDbAdmitted"] is False
    assert res["gaps"]["unmappedSublabelCuriesCount"] > 0
