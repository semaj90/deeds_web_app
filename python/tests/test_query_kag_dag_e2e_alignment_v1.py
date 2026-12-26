from __future__ import annotations

import importlib.util
import os
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/query-kag-dag-e2e-alignment-v1.py"
SPEC = importlib.util.spec_from_file_location("query_kag_dag_e2e_alignment_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def _dsn() -> str:
    mod._load_env()
    return os.environ["DATABASE_URL"]


def test_kag_dag_e2e_alignment_pg18_gin_hits_all_5_lanes_and_2_dag_hops() -> None:
    res = mod.run_kag_dag_e2e_alignment_v1("PostgreSQL 18 GIN index array containment", dsn=_dsn(), enable_eg2_dense=True, top_k=3)
    assert res["status"] == "ALIGNED_PROPOSAL_ONLY"
    assert res["canonicalAuthority"] is False
    assert res["databaseWritesPerformed"] is False
    assert res["activeLaneCount"] == 5
    assert all(res["lanesPresent"].values())
    assert res["eg2DenseQdrant"]["collection"] == "codebase_chunks_eg2_768_turbo8"
    assert len(res["eg2DenseQdrant"]["hits"]) >= 1
    assert res["dagHopsMax"] >= 2
    assert "database.postgresql.indexing.gin" in res["sharedAlignedFeatureLabels"]
    assert any(
        d["from"] == "ATLASFEAT:database.postgresql.indexing.gin"
        and d["to"] == "ATLASDOM:database.postgresql"
        and d["hop"] == 1
        for d in res["dagHits"]
    )
    assert any(
        d["from"] == "ATLASDOM:database.postgresql"
        and d["to"] == "ATLASDOM:database"
        and d["hop"] == 2
        for d in res["dagHits"]
    )


def test_kag_dag_e2e_alignment_svelte5_and_clean_abstention() -> None:
    s5 = mod.run_kag_dag_e2e_alignment_v1("Svelte 5 $state $derived #snippet routing load function", dsn=None, top_k=3)
    assert s5["status"] == "ALIGNED_PROPOSAL_ONLY"
    assert s5["lanesPresent"]["keyword_pfb1"] is True
    assert s5["lanesPresent"]["obo_kag_dag"] is True
    assert s5["lanesPresent"]["okf_stage4_kv"] is True
    assert s5["dagHopsMax"] >= 2

    abstain = mod.run_kag_dag_e2e_alignment_v1("xyzzynonexistentprotocol99999", dsn=_dsn(), enable_eg2_dense=False, top_k=3)
    assert abstain["status"] == "ABSTAIN"
    assert abstain["activeLaneCount"] == 0


def test_ood_dense_corroboration_gate_quarantines_uncorroborated_low_score_dense_neighbors() -> None:
    def _fake_low_score_dense(query: str, **_: object) -> dict[str, object]:
        return {
            "schema": "atlas.eg2-dense-qdrant-turbo8-search.v1",
            "collection": "codebase_chunks_eg2_768_turbo8",
            "dim": 768,
            "devQueryQualificationOnly": True,
            "canonicalAuthority": False,
            "hits": [
                {"pointId": "9001", "score": 0.7221, "domainId": "retrieval", "sourceRef": "scripts/atlas/reindex-qdrant-encoded64.mjs"},
                {"pointId": "9002", "score": 0.7116, "domainId": "backend", "sourceRef": "src/lib/server/search-runtime.ts"},
            ],
        }

    ood = mod.run_kag_dag_e2e_alignment_v1(
        "quantum chromodynamics lattice gluon propagator",
        dsn=None,
        enable_eg2_dense=True,
        dense_query_fn=_fake_low_score_dense,
        top_k=3,
    )
    assert ood["status"] == "ABSTAIN"
    assert ood["abstentionReason"] == "NO_CORROBORATED_EVIDENCE_OOD_DENSE_QUARANTINED"
    assert ood["activeLaneCount"] == 0
    assert ood["lanesPresent"]["eg2_dense_qdrant_turbo8"] is False
    assert ood["eg2DenseQdrant"]["oodCorroborationGateApplied"] is True
    assert ood["eg2DenseQdrant"]["hits"] == []
    assert len(ood["eg2DenseQdrant"]["uncorroboratedDenseHints"]) == 2
