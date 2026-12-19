import hashlib
import importlib.util
from pathlib import Path

import numpy as np
import pytest

spec = importlib.util.spec_from_file_location(
    "svelte_clusters_diagnostic",
    Path(__file__).resolve().parents[2] / "scripts/atlas/evaluate-svelte-clusters-readonly-v1.py",
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def test_grouped_cpu_cluster_diagnostic_and_digest_guard():
    payload = np.random.default_rng(42).normal(size=(40, 768)).astype("<f4").tobytes()
    meta = {"shape": [40, 768], "ordinalIds": list(range(40)),
            "sourceRefs": [f"src/file{i // 2}.ts" for i in range(40)],
            "payloadSha256": hashlib.sha256(payload).hexdigest(),
            "planSha256": "fixture", "workspaceRevision": "fixture"}
    with pytest.raises(ValueError, match="PAYLOAD"):
        module.evaluate(payload[:-1], meta)
    report = module.evaluate(payload, meta)
    assert report["split"]["trainRows"] == report["split"]["testRows"] == 20
    assert [r["clusters"] for r in report["results"]] == [4, 8, 16]
    assert not report["productionAdmission"] and not report["writesPerformed"]
