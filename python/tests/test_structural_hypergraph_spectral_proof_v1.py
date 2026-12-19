import importlib.util
from pathlib import Path


def test_structural_spectral_keeps_isolates_and_diagnostic_boundary(monkeypatch):
    path = Path(__file__).resolve().parents[2] / "scripts/atlas/prove-structural-hypergraph-spectral-v1.py"
    spec = importlib.util.spec_from_file_location("structural_spectral_proof", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    nodes = [{} for _ in range(13)]
    edges = [{"src_gpu_node_id": i, "dst_gpu_node_id": i + 1} for i in range(11)]
    manifest = {"graphRevision": "g", "workspaceRevision": "w", "nodeTableHash": "n", "edgeTableHash": "e"}
    monkeypatch.setattr(module, "_load_verified_snapshot", lambda _: (manifest, nodes, edges, {}))
    report = module.evaluate(Path("unused"))
    assert report["isolatedGraphOrdinals"] == [12]
    assert report["activeGraphOrdinals"] == list(range(12))
    assert report["residualFrobenius"] < 1e-6
    assert not report["candidateOrdinalBinding"] and not report["productionAdmission"]
