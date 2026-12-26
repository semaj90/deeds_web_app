from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "audit-primary-doc-coverage-check4-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("audit_primary_doc_coverage_check4_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_blueprint_check4_materializes_drizzle_primary_stage4_and_gates_nodejs_cuda(tmp_path: Path) -> None:
    mod = _load_mod()
    rep = mod.run_primary_doc_coverage_check4_v1(
        drizzle_orm_out_dir=tmp_path / "orm",
        drizzle_kit_out_dir=tmp_path / "kit",
    )
    assert rep["canonicalAuthority"] is False
    assert rep["databaseWritesPerformed"] is False

    drz = rep["namespaces"]["drizzle"]
    assert drz["posture"] == "PRIMARY_DOCS_ENRICHED_LOCAL_STAGE4"
    assert drz["combinedPrimaryTotals"]["sourceFiles"] == 8
    assert drz["combinedPrimaryTotals"]["cards"] >= 8
    assert drz["combinedPrimaryTotals"]["naryTuples"] == drz["combinedPrimaryTotals"]["cards"]

    assert rep["namespaces"]["cuda"]["keywordExpansionGate"] == "PROPOSAL_GATED_PRIMARY_CAPTURE_PENDING"
    assert rep["namespaces"]["nodejs"]["keywordExpansionGate"] == "PROPOSAL_GATED_PRIMARY_CAPTURE_PENDING"
