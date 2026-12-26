from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "benchmark-kag-dag-5lane-ablations-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("benchmark_kag_dag_5lane_ablations_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_5lane_ablation_benchmark_enforces_byte_budget_and_tie_accounting() -> None:
    mod = _load_mod()
    fake_packets = {}
    for q in mod.BENCHMARK_QUERIES_V1:
        if q["shouldAbstain"]:
            fake_packets[q["id"]] = {}
        else:
            lbl = next(iter(q["expectedLabels"]))
            cur = next(iter(q["expectedCuries"]))
            fake_packets[q["id"]] = {
                "keywordRecommendations": [{"featureLabel": lbl, "proposedCurie": cur}],
                "dagHits": [{"from": cur, "to": "ATLASDOM:root"}],
                "stage4TopHits": [{"featureLabel": lbl}],
                "pg18LiveTopHits": [],
                "eg2DenseQdrant": {"hits": []},
            }

    res = mod.run_5lane_ablation_benchmark_v1(raw_packets_by_id=fake_packets, max_evidence_bytes=64)
    assert res["databaseWritesPerformed"] is False
    assert res["biasControls"]["explicitTiesEnabled"] is True
    assert res["configurations"]["full_5lane"]["oodAbstentionAccuracy"] == 1.0
    for cfg in res["configurations"].values():
        assert cfg["meanEvidenceBytesUsed"] <= 64.0
    pw = res["pairwiseFullVsAblatedOrSingle"]["single_keyword_pfb1_only"]
    assert pw["wins"] + pw["ties"] + pw["losses"] == len(mod.BENCHMARK_QUERIES_V1)
