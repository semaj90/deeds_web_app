"""Tests for python/parent_atlas_ontology/export_obo_to_ossie_v1.py."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
PY_ROOT = REPO_ROOT / "python"
if str(PY_ROOT) not in sys.path:
    sys.path.insert(0, str(PY_ROOT))

from parent_atlas_ontology.export_obo_to_ossie_v1 import (
    SCHEMA,
    build_ossie_proposal_from_obo_dryrun_v1,
)
from parent_atlas_ontology.obo_register_tuple_driver_v1 import run as run_obo_driver


_FORBIDDEN_KEYS = {"hiddenthoughts", "chainofthought", "kv_cache", "kvcache", "tensor"}


def _assert_no_forbidden(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            assert str(k).lower() not in _FORBIDDEN_KEYS
            _assert_no_forbidden(v)
    elif isinstance(obj, list):
        for item in obj:
            _assert_no_forbidden(item)


def test_export_obo_to_ossie_is_deterministic_and_non_canonical():
    ts = "2026-12-21T00:00:00Z"
    d1 = run_obo_driver(ts, repo_root=REPO_ROOT)
    d2 = run_obo_driver(ts, repo_root=REPO_ROOT)

    m1 = build_ossie_proposal_from_obo_dryrun_v1(d1)
    m2 = build_ossie_proposal_from_obo_dryrun_v1(d2)

    assert m1["schema"] == SCHEMA
    assert m1["canonicalAuthority"] is False
    assert m1["writesPerformed"] is False
    assert m1["status"] == "PROPOSAL_ONLY"
    assert m1["projectionSha256"] == m2["projectionSha256"]
    assert m1["projectionSha256"].startswith("sha256:")

    assert sum(len(ds["fields"]) for ds in m1["datasets"]) == len(d1["register"]) == 126
    assert len(m1["relationships"]) == len(d1["tuples"]) == 78
    assert m1["custom_extensions"]["duplicateResolutionAudit"]["entryCount"] == 17

    for rel in m1["relationships"]:
        ext = rel["custom_extensions"]
        assert ext["canonicalAuthority"] is False
        assert ext["source_revision"].startswith("sha256:")
        span = ext["evidence_span"]
        assert span["sourceRef"]
        assert isinstance(span["start"], int) and isinstance(span["end"], int) and span["start"] < span["end"]

    _assert_no_forbidden(m1)


def test_export_obo_to_ossie_rejects_unknown_schema():
    with pytest.raises(ValueError, match="Unsupported OBO dry-run schema"):
        build_ossie_proposal_from_obo_dryrun_v1({"schema": "wrong.v0"})
