import importlib.util
from pathlib import Path

import pytest
from scipy import sparse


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
