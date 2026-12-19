import hashlib
import importlib.util
from pathlib import Path

import numpy as np
import pytest
import torch

spec = importlib.util.spec_from_file_location(
    "svelte_rff_diagnostic", Path(__file__).resolve().parents[2] / "scripts/atlas/evaluate-svelte-rff-readonly-v1.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fixture():
    x = np.random.default_rng(42).normal(size=(11, 768)).astype("<f4").tobytes()
    return x, {"shape": [11, 768], "ordinalIds": list(range(11)),
               "sourceRefs": [f"source:{i}" for i in range(11)],
               "payloadSha256": hashlib.sha256(x).hexdigest(),
               "planSha256": "fixture", "workspaceRevision": "fixture"}


def test_rejects_corrupt_or_duplicate_identity():
    payload, meta = fixture()
    with pytest.raises(ValueError, match="PAYLOAD"):
        module.evaluate(payload[:-1], meta)
    meta["ordinalIds"][1] = 0
    with pytest.raises(ValueError, match="IDENTITIES"):
        module.evaluate(payload, meta)


def test_bounded_cpu_diagnostic():
    torch.set_num_threads(2)
    payload, meta = fixture()
    report = module.evaluate(payload, meta)
    assert len(report["results"]) == 12
    assert not report["writesPerformed"] and not report["productionAdmission"]
    assert len({r["weightBiasSha256"] for r in report["results"]}) == 12
