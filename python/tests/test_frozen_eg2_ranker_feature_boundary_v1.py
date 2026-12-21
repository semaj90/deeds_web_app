import importlib.util
from pathlib import Path

import numpy as np
import pytest


def load_replay(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    path = Path(__file__).resolve().parents[2] / "scripts/atlas/run-frozen-eg2-contextual-ranker-replay-v1.py"
    spec = importlib.util.spec_from_file_location("frozen_eg2_ranker_boundary", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_replay_refuses_unreviewed_labels(monkeypatch):
    replay = load_replay(monkeypatch)
    with pytest.raises(RuntimeError, match="RANKER_REPLAY_BLOCKED_NO_AUTHENTICATED_SOURCE_ALIGNED_JUDGMENTS"):
        replay._require_reviewed_ranker_labels_v1()


def test_heuristic_features_are_masked_and_incomplete_rows_refused(monkeypatch):
    replay = load_replay(monkeypatch)
    captured = []
    assemble = replay.assemble_13d_candidate_feature_batch_v1

    def inspect(candidates):
        captured.extend(candidates)
        return assemble(candidates)

    monkeypatch.setattr(replay, "assemble_13d_candidate_feature_batch_v1", inspect)
    rows = [
        {"source_id": str(i), "content": f"query symbol {i}", "symbol": f"symbol{i}",
         "domain": "graph" if i % 2 else "cache", "relative_path": f"src/{i}.ts",
         "vec768": np.eye(1, 768, i, dtype=np.float32)[0]}
        for i in range(4)
    ]
    with pytest.raises(ValueError, match="RANKER_TRAINING_COHORT_HAS_NO_COMPLETE_FEATURE_ROWS"):
        replay._build_query_groups(rows, max_queries=1, candidates_per_query=2)
    assert captured
    for row in captured:
        for name in ("eg2_768_cos", "eg2_512_cos", "eg2_256_cos", "eg2_128_cos",
                     "bm25_csr_norm", "obo_overlap", "tree_graphsage_cos", "ppr_score",
                     "explicit_symbol_hit", "ast_depth_norm", "byte_span_log_norm"):
            assert row[name] is None
            assert row["feature_availability_mask"][replay.ATLAS_RANK_FEATURE_NAMES_V1.index(name)] is False
