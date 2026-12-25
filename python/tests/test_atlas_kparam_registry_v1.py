from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
import pytest

from python.atlas_kparam_registry_v1 import (
    KPARAM_POLICY_REGISTRY_V1,
    KPARAM_SIGNATURE_REGISTRY_V1,
    parse_strict_boolean_param_v1,
    resolve_signature_and_policy_v1,
    resolve_typed_kanban_params_v1,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_kparam03_python_pydantic_matches_node_sha256_exactly() -> None:
    py_res = resolve_typed_kanban_params_v1({"site": "oaklib", "maxPages": "500"})
    assert py_res["resolved"] == {"site": "oaklib", "maxPages": 500}
    assert py_res["raw"] == {"site": "oaklib", "maxPages": "500"}
    assert py_res["grantsWritePermission"] is False
    assert py_res["grantsGpuPermission"] is False

    node_out = subprocess.check_output(
        [
            "node",
            "-e",
            "import('./scripts/atlas/lib/kanban-params-v1.mjs').then(m => console.log(JSON.stringify(m.resolveTypedKanbanParamsV1({ maxPages: '500', site: 'oaklib' }))))",
        ],
        cwd=str(REPO_ROOT),
        text=True,
    )
    node_res = json.loads(node_out)
    assert py_res["resolvedSha256"] == node_res["resolvedSha256"]

    with pytest.raises(Exception):
        resolve_typed_kanban_params_v1({"site": "oaklib", "grantWrite": "true"})
    assert parse_strict_boolean_param_v1("false") is False
    assert parse_strict_boolean_param_v1("true") is True
    with pytest.raises(ValueError):
        parse_strict_boolean_param_v1("0")


def test_kparam04_signature_and_policy_registry_never_grants_write_or_gpu() -> None:
    assert len(KPARAM_SIGNATURE_REGISTRY_V1) == 13
    assert len(KPARAM_POLICY_REGISTRY_V1) == 3

    binding = resolve_signature_and_policy_v1(
        "ace_grounded_recommendation",
        raw_params={"site": "oaklib", "maxPages": "500"},
        model_revision="ornith-1.5-9b",
    )
    assert binding["signature"]["ownerModule"].endswith("dspy_predict_ace_recommender_v1.py")
    assert binding["policy"]["llama8090SlotLimit"] == 1
    assert binding["grantsWritePermission"] is False
    assert binding["grantsGpuPermission"] is False
    assert binding["canonicalAuthority"] is False
    assert binding["writesPerformed"] is False

    with pytest.raises(ValueError, match="KPARAM_UNKNOWN_SIGNATURE_ID"):
        resolve_signature_and_policy_v1("nonexistent_sig")
    with pytest.raises(ValueError, match="KPARAM_UNKNOWN_POLICY_ID"):
        resolve_signature_and_policy_v1("ace_grounded_recommendation", policy_id="nonexistent_pol")
