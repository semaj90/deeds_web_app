from __future__ import annotations

import importlib.util
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/plan-okf-stage5-pg18-eg2-upsert-v1.py"
SPEC = importlib.util.spec_from_file_location("plan_okf_stage5_pg18_eg2_upsert_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_stage5_manifest_verifies_all_11_corpora_digests_without_db_writes() -> None:
    manifest = mod.build_stage5_manifest_v1(dsn=None, probe_services=False)
    assert manifest["approvalRequired"] is True
    assert manifest["canonicalAuthority"] is False
    assert manifest["databaseWritesPerformed"] is False
    assert manifest["qdrantWritesPerformed"] is False
    assert manifest["totals"]["stage4Corpora"] >= 11
    assert manifest["totals"]["apiKvCards"] >= 15551
    assert manifest["totals"]["naryTuples"] >= 14580
    assert manifest["totals"]["oboTerms"] == 126
    assert manifest["totals"]["oboTuples"] == 78
    assert len(manifest["manifestSha256"]) == 64
