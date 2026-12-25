from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "audit-feature-abi-and-hmm-crosswalk-v1.py"


def _load_module():
    spec = importlib.util.spec_from_file_location("audit_feature_abi_and_hmm_crosswalk_v1", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_8d_to_13d_zero_fabrication_and_separate_pfb1_mask() -> None:
    mod = _load_module()
    out = mod.project_historical_8d_to_rank_13_v1(
        {
            "semantic_score": 0.88,
            "lexical_score": 0.71,
            "graph_score": 0.42,
            "recency_score": 0.95,
        },
        representation_id="semantic_768_eg2_trt_rtx_v1",
        lexical_backend="paradedb_pg_search_bm25",
        graph_backend="ppr_networkx_oracle_v1",
        pfb1_taxonomy_mask_u64=1 << 21,
    )
    # Only bits 0 (eg2_768_cos), 4 (bm25_csr_norm), and 8 (ppr_score) are populated
    expected_mask = (1 << 0) | (1 << 4) | (1 << 8)
    assert out["presenceMask13dUint16"] == expected_mask
    assert sum(out["availability13d"]) == 3
    # Unmapped MRL, AST, OBO, and symbol slots remain 0.0 / masked 0 (zero fabrication)
    for idx in (1, 2, 3, 5, 6, 7, 9, 10, 11, 12):
        assert out["availability13d"][idx] == 0
        assert out["values13d"][idx] == 0.0
    # PFB1 taxonomy bitmask stays strictly separate (bit 21 = 0x0000000000200000)
    assert out["pfb1TaxonomyMaskHex"] == "0x0000000000200000"
    assert out["maskNamespacesDisjoint"] is True
    assert out["auxiliaryContextPreserved"]["recency_score"] == 0.95
    assert out["canonicalAuthority"] is False


def test_8d_to_13d_refuses_eg1_and_pg_fts_proxy() -> None:
    mod = _load_module()
    out = mod.project_historical_8d_to_rank_13_v1(
        {"semantic_score": 0.92, "lexical_score": 0.65, "graph_score": 0.30},
        representation_id="semantic_768_eg1_ollama_v1",
        lexical_backend="postgres_fts_ts_rank",
        graph_backend="unknown_graph",
    )
    assert out["presenceMask13dUint16"] == 0
    assert sum(out["availability13d"]) == 0
    reasons = {r["reason"] for r in out["refusedSlots"]}
    assert reasons == {
        "REPRESENTATION_NOT_EG2_QUALIFIED",
        "LEXICAL_BACKEND_NOT_PARADEDB_BM25",
        "GRAPH_BACKEND_NOT_PPR_PROVEN",
    }


def test_hmm_6_to_8_crosswalk_and_golden_qrels_guard() -> None:
    mod = _load_module()
    report = mod.build_full_crosswalk_audit_v1()
    hmm = report["hmmCrosswalk"]
    assert hmm["replayDeterministic"] is True
    assert hmm["allSixStatesMatched"] is True
    assert hmm["fsmAuthorityPreserved"] is True
    assert len(hmm["sixStateSchema"]) == 6
    assert len(hmm["eightStateSchema"]) == 8
    # All 8 states are reachable when implementation_files_found=False is supplied explicitly,
    # while omitting it preserves historical INSUFFICIENT_EVIDENCE behavior.
    assert hmm["unreachableWithExplicitSignal"] == []
    assert len(hmm["reachableEightStatesWithExplicitSignal"]) == 8
    assert hmm["legacyZeroCandidateTopState"] == "INSUFFICIENT_EVIDENCE"
    assert hmm["posteriorMissingImplementationTopState"] == "MISSING_IMPLEMENTATION"
    qrels = report["goldenQrels"]
    assert qrels["classifierReviewFloorSeparate"] is True
    assert qrels["historicalClassifierRowsAreNotQrels"] is True
    assert qrels["trainingReady"] is False
    assert report["writesPerformed"] is False
