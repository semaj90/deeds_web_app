import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/atlas/plan-wave19-dspy-doc-admission-v1.py"
SPEC = importlib.util.spec_from_file_location("wave19_doc_admission", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def test_api_page_coordinate_is_explicit():
    chunk = {"source_url": "https://dspy.ai/3.5.0/api/optimizers/GEPA/overview/", "ordinal": 0}
    assert MODULE.api_evidence_kind("dspy.GEPA", chunk) == "API_PAGE_NAME_PROPOSAL"
    with pytest.raises(ValueError, match="API_NAME_MISMATCH"):
        MODULE.api_evidence_kind("dspy.RLM", chunk)
    with pytest.raises(ValueError, match="API_COORDINATE_MISMATCH"):
        MODULE.api_evidence_kind("dspy.GEPA", {**chunk, "source_url": "https://example.org/api/GEPA/"})


def test_later_chunk_requires_matching_signature():
    chunk = {"source_url": "https://dspy.ai/3.5.0/api/optimizers/GEPA/", "ordinal": 1,
             "api_signatures": ["class GEPA(model):"]}
    assert MODULE.api_evidence_kind("GEPA", chunk) == "API_SIGNATURE_PROPOSAL"
    with pytest.raises(ValueError, match="API_WITNESS_MISSING"):
        MODULE.api_evidence_kind("GEPA", {**chunk, "api_signatures": ["class RLM(model):"]})
