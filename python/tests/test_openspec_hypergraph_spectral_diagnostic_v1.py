import importlib.util
from pathlib import Path

import pytest
from scipy import sparse
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot


def test_small_query_graph_keeps_spectral_unavailable():
    path = Path(__file__).resolve().parents[2] / "scripts/atlas/evaluate-openspec-task-hypergraph-canary-v1.py"
    spec = importlib.util.spec_from_file_location("openspec_hypergraph_canary", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    incidence = sparse.csr_matrix([[1.0], [1.0]])
    result = module.spectral_diagnostic(incidence, [1.0], query_scoped=True)
    assert result["status"] == "UNAVAILABLE"
    assert result["eigenvalues"] is None
    with pytest.raises(ValueError, match="HYPERGRAPH_SPECTRAL_BUDGET_INVALID"):
        module.spectral_diagnostic(incidence, [1.0], query_scoped=False)


def test_traversal_bounds_preserve_role_constraints():
    path = Path(__file__).resolve().parents[2] / "scripts/atlas/evaluate-openspec-task-hypergraph-canary-v1.py"
    spec = importlib.util.spec_from_file_location("openspec_hypergraph_canary", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    facts = [{"fact_id": str(i), "graph_revision": "g", "checksum": str(i), "evidence_refs": ["ref"],
              "participant_ids": [task, "domain:d", "source:s"],
              "participant_node_keys": [task, "domain:d", "source:s"],
              "participant_roles": ["Task", "ProposedDomain", "Source"]}
             for i, task in enumerate(["task:a", "task:b"])]
    snapshot = build_snapshot(facts, graph_revision="g")
    bounds = module.traversal_bounds(snapshot, ["task:a"], {"task:a", "task:b"},
                                     [("Task", "ProposedDomain"), ("ProposedDomain", "Task")])
    assert len(bounds) == 9
    assert all(r["paths"] == 0 for r in bounds if r["hops"] == 0)
    assert all(r["taskTargets"] == 1 for r in bounds if r["hops"] == 2)
    assert all(r["paths"] == 1 for r in bounds if r["hops"] == 1)
