import hashlib
import importlib.util
from pathlib import Path

import numpy as np
import pytest

spec = importlib.util.spec_from_file_location(
    "svelte_spectral_diagnostic",
    Path(__file__).resolve().parents[2] / "scripts/atlas/evaluate-svelte-spectral-readonly-v1.py",
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fixture():
    x = np.random.default_rng(42).normal(size=(32, 768)).astype("<f4")
    payload = x.tobytes()
    return payload, {
        "shape": [32, 768],
        "ordinalIds": [str(i) for i in range(32)],
        "payloadSha256": hashlib.sha256(payload).hexdigest(),
        "planSha256": "fixture",
        "workspaceRevision": "fixture",
    }


def test_spectral_diagnostic_validates_and_compares():
    payload, meta = fixture()
    result = module.evaluate(payload, meta)
    assert result["productionAdmission"] is False
    assert 0 <= result["pca4"]["recallAt10"] <= 1
    assert 0 <= result["spectral4"]["recallAt10"] <= 1
    assert result["spectral4"]["residualFrobenius"] < 1e-10
    assert result["graph"]["edges"] > 0


def test_spectral_diagnostic_rejects_bad_payload_and_ordinals():
    payload, meta = fixture()
    with pytest.raises(ValueError, match="PAYLOAD_DIGEST"):
        module.evaluate(payload[:-1], meta)
    meta["ordinalIds"][0] = meta["ordinalIds"][1]
    with pytest.raises(ValueError, match="ORDINALS"):
        module.evaluate(payload, meta)
