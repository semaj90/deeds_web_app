from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "audit-obo-proposal-hygiene-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("audit_obo_proposal_hygiene_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_merged_obo_passes_pronto_and_oaklib_is_a_closure_validation() -> None:
    mod = _load_mod()
    res = mod.run_obo_proposal_hygiene_audit_v1()
    assert res["deprecatedSynonymTags"] == 0
    assert res["invalidScopes"] == {}
    assert res["synonymsWithoutDbxrefBrackets"] == 0
    assert res["duplicateIds"] == 0
    assert res["allIdsAreCuries"] is True
    assert res["prefixMapComplete"] is True
    assert res["isDag"] is True
    assert res["unresolvedParentsAfterMerge"] == []
    assert res["prontoMergedValidation"]["parsed"] is True
    assert "ATLASDOM:database.postgresql" in res["prontoMergedValidation"]["ginSuperclasses"]
    assert "ATLASDOM:database" in res["prontoMergedValidation"]["ginSuperclasses"]
    assert res["oaklibMergedValidation"]["parsed"] is True
    assert "ATLASDOM:database.postgresql" in res["oaklibMergedValidation"]["ginIsAAncestors"]
    assert "ATLASDOM:database" in res["oaklibMergedValidation"]["ginIsAAncestors"]
    assert res["writesPerformed"] is False
