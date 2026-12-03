from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import numpy as np

_SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "recommend-task-proposals-v1.py"
_SPEC = importlib.util.spec_from_file_location("recommend_task_proposals_v1", _SCRIPT_PATH)
assert _SPEC and _SPEC.loader
_MOD = importlib.util.module_from_spec(_SPEC)
sys.modules[_SPEC.name] = _MOD
_SPEC.loader.exec_module(_MOD)


def test_deterministic_rank_percentages_zeroes_unadmitted_and_sums_to_100() -> None:
    cands = [
        {"title": "A", "source_ref": "a.ts", "sha256_short": "sha256:1", "r_bm25": 0.9, "r_bm42": 0.1, "r_eg2": 0.8, "r_ast_vec": 0.7, "o_obo": 1.0, "c_kmeans": 1.0, "obo_label": "obo:1", "ast_hits": 2},
        {"title": "B", "source_ref": "b.ts", "sha256_short": "sha256:2", "r_bm25": 0.5, "r_bm42": 0.95, "r_eg2": 0.9, "r_ast_vec": 0.9, "o_obo": 0.5, "c_kmeans": 1.0, "obo_label": "obo:2", "ast_hits": 1},
    ]
    ranked, degraded = _MOD.compute_deterministic_rank_percentages(
        cands, bm42_admitted=False, eg2_admitted=False, ast_vec_admitted=True, graph_admitted=False
    )
    assert degraded == ["bm42", "eg2", "graph_snapshot"]
    assert len(ranked) == 2
    assert ranked[0]["source_ref"] == "a.ts"
    assert abs(sum(r["rank_pct"] for r in ranked) - 100.0) <= 0.2

    # When bm42 is admitted, B's high r_bm42 boosts its score relative to unadmitted
    ranked_bm42, degraded_bm42 = _MOD.compute_deterministic_rank_percentages(
        cands, bm42_admitted=True, eg2_admitted=False, ast_vec_admitted=True, graph_admitted=False
    )
    assert degraded_bm42 == ["eg2", "graph_snapshot"]
    b_unadmitted = next(r for r in ranked if r["source_ref"] == "b.ts")["score"]
    b_admitted = next(r for r in ranked_bm42 if r["source_ref"] == "b.ts")["score"]
    assert b_admitted > b_unadmitted


def test_obo_and_kmeans_metadata_do_not_change_retrieval_score() -> None:
    base = [{"source_ref": "a.ts", "r_bm25": 0.5, "r_bm42": 0.0, "r_eg2": 0.0, "r_ast_vec": 0.0, "o_obo": 0.0, "c_kmeans": 0.0}]
    changed_metadata = [{**base[0], "o_obo": 1.0, "c_kmeans": 999.0}]
    admission = {"bm42_admitted": False, "eg2_admitted": False, "ast_vec_admitted": False, "graph_admitted": False}
    scored_base, _ = _MOD.compute_deterministic_rank_percentages(base, **admission)
    scored_metadata, _ = _MOD.compute_deterministic_rank_percentages(changed_metadata, **admission)
    assert scored_base[0]["score"] == scored_metadata[0]["score"]
    assert scored_base[0]["rank_pct"] == scored_metadata[0]["rank_pct"] == 100.0


def test_zero_scores_do_not_get_manufactured_percentages() -> None:
    cands = [{"source_ref": "a.ts", "r_bm25": 0.0}, {"source_ref": "b.ts", "r_bm25": 0.0}]
    ranked, _ = _MOD.compute_deterministic_rank_percentages(
        cands, bm42_admitted=False, eg2_admitted=False, ast_vec_admitted=False, graph_admitted=False
    )
    assert [row["rank_pct"] for row in ranked] == [0.0, 0.0]


def test_ingest_openspec_tasks_routes_ambiguous_lines_to_review_queue(tmp_path: Path) -> None:
    change_dir = tmp_path / "sample-change"
    change_dir.mkdir(parents=True)
    tasks_md = change_dir / "tasks.md"
    tasks_md.write_text(
        "- [ ] OS-0412 — Wire pgvector HNSW retrieval lineage\n"
        "- [ ] missing task id without prefix\n"
        "- [ ] BLOCKED: This is a status label, not a task ID\n"
        "- [ ] FI: This is a section label, not a task ID\n"
        "- [x] OS-0001 — Already completed\n",
        encoding="utf-8",
    )
    rows, queue = _MOD.ingest_openspec_tasks([tasks_md], repo_root=tmp_path)
    assert len(rows) == 1
    assert rows[0].task_id == "OS-0412"
    assert rows[0].domain == "database.postgresql"
    assert rows[0].domain_uint8 == 6
    assert len(queue) == 3
    assert queue[0]["reason"] == "MISSING_OR_AMBIGUOUS_TASK_ID"
    assert queue[1]["reason"] == "MISSING_OR_AMBIGUOUS_TASK_ID"
    assert queue[2]["reason"] == "MISSING_OR_AMBIGUOUS_TASK_ID"


def test_cpu_kmeans_assign_is_deterministic() -> None:
    feats = np.array([[0.1, 0.1, 0.1], [0.12, 0.11, 0.1], [0.9, 0.9, 0.9]], dtype=np.float32)
    c1 = _MOD.cpu_kmeans_assign(feats, k=2, seed=17)
    c2 = _MOD.cpu_kmeans_assign(feats, k=2, seed=17)
    assert c1 == c2
    assert c1[0] == c1[1]
    assert c1[0] != c1[2]
